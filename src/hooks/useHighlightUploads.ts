import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HIGHLIGHT_MAX_MEDIA_COUNT,
  HIGHLIGHT_MAX_VIDEO_COUNT,
  buildHighlightMediaUrl,
} from '../shared/highlightsRules';
import type { HighlightMediaKind, HighlightMediaRecord } from '../shared/types';
import {
  detectHighlightFileKind,
  prepareHighlightFile,
  type PreparedHighlightMedia,
} from '../lib/highlightMediaPrep';
import { getHighlightsBasePath, uploadHighlightMediaChunked } from '../lib/highlightsApi';

export type HighlightUploadItemStatus = 'preparing' | 'queued' | 'uploading' | 'done' | 'error';

export interface HighlightUploadItem {
  id: string;
  file?: File;
  kind: HighlightMediaKind;
  previewUrl: string;
  posterPreviewUrl: string | null;
  status: HighlightUploadItemStatus;
  progress: number;
  loadedBytes: number;
  totalBytes: number;
  speedBps: number;
  durationSec: number | null;
  error?: string;
  media?: HighlightMediaRecord;
}

interface InternalTask {
  id: string;
  file: File;
  prepared?: PreparedHighlightMedia;
  controller: AbortController;
}

const MAX_UPLOAD_CONCURRENCY = 2;

export function useHighlightUploads(onNotice?: (msg: string) => void) {
  const [items, setItems] = useState<HighlightUploadItem[]>([]);
  const tasksRef = useRef<Map<string, InternalTask>>(new Map());
  const queueRef = useRef<string[]>([]);
  const activeCountRef = useRef(0);
  const itemsRef = useRef<HighlightUploadItem[]>([]);
  itemsRef.current = items;

  const revokeItemUrls = (item?: HighlightUploadItem) => {
    if (!item) return;
    if (item.previewUrl && item.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(item.previewUrl);
    }
    if (
      item.posterPreviewUrl &&
      item.posterPreviewUrl !== item.previewUrl &&
      item.posterPreviewUrl.startsWith('blob:')
    ) {
      URL.revokeObjectURL(item.posterPreviewUrl);
    }
  };

  useEffect(() => {
    return () => {
      for (const task of tasksRef.current.values()) {
        task.controller.abort();
      }
      tasksRef.current.clear();
      queueRef.current = [];
      for (const item of itemsRef.current) {
        revokeItemUrls(item);
      }
    };
  }, []);

  const pumpQueue = useCallback(() => {
    while (activeCountRef.current < MAX_UPLOAD_CONCURRENCY && queueRef.current.length > 0) {
      const nextId = queueRef.current.shift()!;
      const task = tasksRef.current.get(nextId);
      if (!task || task.controller.signal.aborted) continue;

      activeCountRef.current += 1;
      void (async () => {
        try {
          let prepared = task.prepared;
          if (!prepared) {
            setItems((prev) =>
              prev.map((it) =>
                it.id === nextId
                  ? { ...it, status: 'preparing', error: undefined, progress: 0 }
                  : it,
              ),
            );
            prepared = await prepareHighlightFile(task.file);
            if (task.controller.signal.aborted) {
              if (prepared.previewUrl.startsWith('blob:')) URL.revokeObjectURL(prepared.previewUrl);
              if (prepared.posterPreviewUrl?.startsWith('blob:')) {
                URL.revokeObjectURL(prepared.posterPreviewUrl);
              }
              return;
            }
            task.prepared = prepared;
            setItems((prev) =>
              prev.map((it) => {
                if (it.id !== nextId) return it;
                revokeItemUrls(it);
                return {
                  ...it,
                  kind: prepared!.kind,
                  previewUrl: prepared!.previewUrl,
                  posterPreviewUrl: prepared!.posterPreviewUrl,
                  totalBytes: prepared!.blob.size,
                  durationSec: prepared!.durationSec,
                  status: 'uploading',
                  progress: 1,
                };
              }),
            );
          } else {
            setItems((prev) =>
              prev.map((it) =>
                it.id === nextId
                  ? { ...it, status: 'uploading', error: undefined, progress: 1 }
                  : it,
              ),
            );
          }

          const media = await uploadHighlightMediaChunked(
            prepared.blob,
            {
              kind: prepared.kind,
              width: prepared.width,
              height: prepared.height,
              durationSec: prepared.durationSec,
              posterBlob: prepared.posterBlob,
            },
            {
              signal: task.controller.signal,
              onProgress: (p) => {
                setItems((prev) =>
                  prev.map((it) =>
                    it.id === nextId
                      ? {
                          ...it,
                          status: 'uploading',
                          progress: p.percent,
                          loadedBytes: p.loadedBytes,
                          totalBytes: p.totalBytes,
                          speedBps: p.speedBps,
                        }
                      : it,
                  ),
                );
              },
            },
          );

          if (task.controller.signal.aborted) return;

          setItems((prev) =>
            prev.map((it) =>
              it.id === nextId
                ? {
                    ...it,
                    status: 'done',
                    progress: 100,
                    loadedBytes: it.totalBytes,
                    speedBps: 0,
                    error: undefined,
                    media,
                  }
                : it,
            ),
          );
        } catch (err) {
          if (task.controller.signal.aborted || (err as Error)?.name === 'AbortError') {
            return;
          }
          const msg = err instanceof Error ? err.message : '上传失败，请点击重试';
          setItems((prev) =>
            prev.map((it) =>
              it.id === nextId
                ? { ...it, status: 'error', speedBps: 0, error: msg }
                : it,
            ),
          );
        } finally {
          activeCountRef.current = Math.max(0, activeCountRef.current - 1);
          pumpQueue();
        }
      })();
    }
  }, []);

  const addFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const current = itemsRef.current;
      let existingVideos = current.filter((it) => it.kind === 'video').length;
      let existingImages = current.filter((it) => it.kind !== 'video').length;
      let remainingSlots = HIGHLIGHT_MAX_MEDIA_COUNT - current.length;

      if (existingVideos >= HIGHLIGHT_MAX_VIDEO_COUNT) {
        onNotice?.('视频贴仅支持上传 1 个视频，不可与图片/GIF 混发');
        return;
      }
      if (remainingSlots <= 0) {
        onNotice?.(`最多只能上传 ${HIGHLIGHT_MAX_MEDIA_COUNT} 张图片/GIF`);
        return;
      }

      const newItems: HighlightUploadItem[] = [];
      let skippedTooMany = false;
      let skippedVideoLimit = false;
      let skippedMixedMedia = false;
      let skippedUnsupported = false;

      for (const file of files) {
        const kind = detectHighlightFileKind(file);
        if (!kind) {
          skippedUnsupported = true;
          continue;
        }
        if (kind === 'video') {
          if (existingImages > 0) {
            skippedMixedMedia = true;
            continue;
          }
          if (existingVideos >= HIGHLIGHT_MAX_VIDEO_COUNT) {
            skippedVideoLimit = true;
            continue;
          }
          existingVideos += 1;
          remainingSlots = 0;
        } else {
          if (existingVideos > 0) {
            skippedMixedMedia = true;
            continue;
          }
          if (remainingSlots <= 0) {
            skippedTooMany = true;
            break;
          }
          existingImages += 1;
          remainingSlots -= 1;
        }

        const id = `upl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const quickPreview = kind === 'video' ? '' : URL.createObjectURL(file);
        newItems.push({
          id,
          file,
          kind,
          previewUrl: quickPreview,
          posterPreviewUrl: null,
          status: 'queued',
          progress: 0,
          loadedBytes: 0,
          totalBytes: file.size,
          speedBps: 0,
          durationSec: null,
        });
        tasksRef.current.set(id, {
          id,
          file,
          controller: new AbortController(),
        });
        queueRef.current.push(id);
      }

      if (skippedMixedMedia) {
        onNotice?.('视频与图片/GIF 不可混发，已按当前类型自动过滤');
      } else if (skippedVideoLimit) {
        onNotice?.(`视频贴仅支持上传 ${HIGHLIGHT_MAX_VIDEO_COUNT} 个视频`);
      } else if (skippedTooMany) {
        onNotice?.(`图文贴最多 ${HIGHLIGHT_MAX_MEDIA_COUNT} 张图片/GIF，已忽略多余文件`);
      } else if (skippedUnsupported) {
        onNotice?.('部分文件格式不支持，已跳过（支持图片、GIF、MP4/MOV/WebM）');
      }

      if (newItems.length > 0) {
        setItems((prev) => [...prev, ...newItems]);
        pumpQueue();
      }
    },
    [onNotice, pumpQueue],
  );

  const removeItem = useCallback((id: string) => {
    const task = tasksRef.current.get(id);
    if (task) {
      task.controller.abort();
      tasksRef.current.delete(id);
    }
    queueRef.current = queueRef.current.filter((qid) => qid !== id);
    setItems((prev) => {
      const target = prev.find((it) => it.id === id);
      revokeItemUrls(target);
      return prev.filter((it) => it.id !== id);
    });
  }, []);

  const retryItem = useCallback(
    (id: string) => {
      const existing = itemsRef.current.find((it) => it.id === id);
      if (!existing || !existing.file) return;
      const prevTask = tasksRef.current.get(id);
      if (prevTask) {
        prevTask.controller.abort();
      }
      tasksRef.current.set(id, {
        id,
        file: existing.file,
        prepared: prevTask?.prepared,
        controller: new AbortController(),
      });
      queueRef.current = queueRef.current.filter((qid) => qid !== id);
      queueRef.current.push(id);
      setItems((prev) =>
        prev.map((it) =>
          it.id === id
            ? { ...it, status: 'queued', progress: 0, loadedBytes: 0, speedBps: 0, error: undefined }
            : it,
        ),
      );
      pumpQueue();
    },
    [pumpQueue],
  );

  const moveItem = useCallback((fromIndex: number, toIndex: number) => {
    setItems((prev) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const clearAll = useCallback(() => {
    for (const task of tasksRef.current.values()) {
      task.controller.abort();
    }
    tasksRef.current.clear();
    queueRef.current = [];
    for (const it of itemsRef.current) {
      revokeItemUrls(it);
    }
    setItems([]);
  }, []);

  const seedExistingMedia = useCallback((mediaList: HighlightMediaRecord[]) => {
    for (const task of tasksRef.current.values()) {
      task.controller.abort();
    }
    tasksRef.current.clear();
    queueRef.current = [];
    for (const it of itemsRef.current) {
      revokeItemUrls(it);
    }
    const basePath = getHighlightsBasePath();
    const seeded: HighlightUploadItem[] = mediaList.map((m) => {
      const imgFilename = m.kind === 'video' ? m.posterFilename : m.filename;
      const previewUrl = imgFilename ? buildHighlightMediaUrl(imgFilename, basePath) : '';
      return {
        id: `existing_${m.id}`,
        kind: m.kind,
        previewUrl,
        posterPreviewUrl: m.kind === 'video' ? previewUrl || null : null,
        status: 'done',
        progress: 100,
        loadedBytes: m.bytes,
        totalBytes: m.bytes,
        speedBps: 0,
        durationSec: m.durationSec ?? null,
        media: m,
      };
    });
    setItems(seeded);
  }, []);

  const isUploading = useMemo(
    () =>
      items.some(
        (it) => it.status === 'preparing' || it.status === 'queued' || it.status === 'uploading',
      ),
    [items],
  );

  const hasErrors = useMemo(() => items.some((it) => it.status === 'error'), [items]);

  const readyMediaIds = useMemo(
    () => items.filter((it) => it.status === 'done' && it.media?.id).map((it) => it.media!.id),
    [items],
  );

  const aggregateProgress = useMemo(() => {
    const totalCount = items.length;
    const completedCount = items.filter((it) => it.status === 'done').length;
    let totalBytes = 0;
    let loadedBytes = 0;
    let speedBps = 0;
    for (const it of items) {
      totalBytes += it.totalBytes;
      loadedBytes += it.status === 'done' ? it.totalBytes : it.loadedBytes;
      if (it.status === 'uploading') speedBps += it.speedBps;
    }
    const percent =
      totalBytes > 0
        ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100))
        : completedCount === totalCount
          ? 100
          : 0;
    return { totalCount, completedCount, totalBytes, loadedBytes, percent, speedBps };
  }, [items]);

  return {
    items,
    addFiles,
    removeItem,
    retryItem,
    moveItem,
    clearAll,
    seedExistingMedia,
    isUploading,
    hasErrors,
    readyMediaIds,
    aggregateProgress,
  };
}
