import {
  HIGHLIGHT_CHUNK_BYTES,
  HIGHLIGHT_POSTER_MAX_BYTES,
} from '../shared/highlightsRules';
import type {
  CommentImageRecord,
  HighlightCommentRecord,
  HighlightMediaKind,
  HighlightMediaRecord,
  HighlightPostDetailResponse,
  HighlightPostRecord,
  HighlightPostsFeedResponse,
  HighlightReplyRecord,
  HighlightSortMode,
  HighlightStorageCleanupResult,
  HighlightStorageStats,
  HighlightUploadInitResponse,
} from '../shared/types';
import { getAuthToken } from './api';
import { getTrackingHeaders } from './track';

const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

export function getHighlightsBasePath(): string {
  return BASE_PATH;
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...getTrackingHeaders(),
    ...(extra ?? {}),
  };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function hlRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const fullUrl = path.startsWith('/') ? `${BASE_PATH}${path}` : path;
  const headers = buildAuthHeaders({
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  });

  const res = await fetch(fullUrl, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (res.ok) {
        throw new Error('服务响应格式异常，请稍后重试');
      }
    }
  }

  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `请求失败 (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export interface ChunkUploadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBps: number;
}

export interface UploadHighlightMediaMeta {
  kind: HighlightMediaKind;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  posterBlob?: Blob | null;
}

export interface UploadHighlightMediaOptions {
  onProgress?: (progress: ChunkUploadProgress) => void;
  signal?: AbortSignal;
}

function putChunkWithXhr(params: {
  url: string;
  chunk: Blob;
  onChunkProgress: (loaded: number) => void;
  signal?: AbortSignal;
}): Promise<{ status: number; bodyText: string }> {
  const { url, chunk, onChunkProgress, signal } = params;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('上传已取消', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.withCredentials = true;

    const headers = buildAuthHeaders({
      'Content-Type': 'application/octet-stream',
    });
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('上传已取消', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onChunkProgress(Math.min(chunk.size, ev.loaded));
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve({ status: xhr.status, bodyText: xhr.responseText || '' });
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('网络连接中断，分片上传失败'));
    };

    xhr.ontimeout = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('分片上传超时，请重试'));
    };

    xhr.send(chunk);
  });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('上传已取消', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('上传已取消', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function cancelServerUploadQuietly(uploadId: string): void {
  const url = `${BASE_PATH}/api/highlights/uploads/${encodeURIComponent(uploadId)}`;
  void fetch(url, {
    method: 'DELETE',
    headers: buildAuthHeaders(),
    credentials: 'same-origin',
  }).catch(() => {
    // ignore cleanup failure
  });
}

export async function uploadHighlightMediaChunked(
  blob: Blob,
  meta: UploadHighlightMediaMeta,
  options: UploadHighlightMediaOptions = {},
): Promise<HighlightMediaRecord> {
  const { onProgress, signal } = options;
  if (signal?.aborted) {
    throw new DOMException('上传已取消', 'AbortError');
  }

  const totalBytes = blob.size;
  const initData = await hlRequest<HighlightUploadInitResponse>('/api/highlights/uploads/init', {
    method: 'POST',
    body: JSON.stringify({
      kind: meta.kind,
      totalBytes,
      width: meta.width ?? null,
      height: meta.height ?? null,
      durationSec: meta.durationSec ?? null,
    }),
    signal,
  });

  const uploadId = initData.uploadId;
  const chunkSize = initData.chunkSize || HIGHLIGHT_CHUNK_BYTES;
  const totalChunks = initData.totalChunks || Math.max(1, Math.ceil(totalBytes / chunkSize));

  const chunkLoaded = new Float64Array(totalChunks);
  const startTime = performance.now();
  let lastReportTs = 0;

  const emitProgress = (force = false) => {
    if (!onProgress) return;
    const now = performance.now();
    if (!force && now - lastReportTs < 80) return;
    lastReportTs = now;
    let loaded = 0;
    for (let i = 0; i < totalChunks; i += 1) {
      loaded += chunkLoaded[i];
    }
    const clampedLoaded = Math.min(totalBytes, Math.round(loaded));
    const elapsedSec = Math.max(0.15, (now - startTime) / 1000);
    const speedBps = clampedLoaded / elapsedSec;
    const percent = totalBytes > 0 ? Math.min(99, Math.round((clampedLoaded / totalBytes) * 100)) : 99;
    onProgress({
      loadedBytes: clampedLoaded,
      totalBytes,
      percent,
      speedBps,
    });
  };

  let nextChunkIndex = 0;
  let fatalError: unknown = null;
  const workerConcurrency = Math.min(2, totalChunks);

  const uploadSingleChunkWithRetry = async (index: number) => {
    const start = index * chunkSize;
    const end = Math.min(totalBytes, start + chunkSize);
    const slice = blob.slice(start, end);
    const url = `${BASE_PATH}/api/highlights/uploads/${encodeURIComponent(uploadId)}/chunks/${index}`;

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) {
        throw new DOMException('上传已取消', 'AbortError');
      }
      chunkLoaded[index] = 0;
      try {
        const res = await putChunkWithXhr({
          url,
          chunk: slice,
          signal,
          onChunkProgress: (loaded) => {
            chunkLoaded[index] = loaded;
            emitProgress();
          },
        });

        if (res.status >= 200 && res.status < 300) {
          chunkLoaded[index] = slice.size;
          emitProgress(true);
          return;
        }

        let errMsg = `分片 ${index + 1} 上传失败 (${res.status})`;
        try {
          const parsed = JSON.parse(res.bodyText) as { error?: string };
          if (parsed?.error) errMsg = parsed.error;
        } catch {
          // ignore
        }

        // Do not retry non-transient 4xx errors (except 408 / 429)
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          throw new Error(errMsg);
        }
        if (attempt >= maxAttempts) {
          throw new Error(errMsg);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        if (attempt >= maxAttempts) throw err;
        // Backoff before retry
        await sleep(attempt === 1 ? 450 : 1100, signal);
      }
    }
  };

  try {
    const workers = Array.from({ length: workerConcurrency }, async () => {
      while (!fatalError) {
        if (signal?.aborted) {
          throw new DOMException('上传已取消', 'AbortError');
        }
        const idx = nextChunkIndex;
        if (idx >= totalChunks) break;
        nextChunkIndex += 1;
        await uploadSingleChunkWithRetry(idx);
      }
    });
    await Promise.all(workers);
  } catch (err) {
    fatalError = err;
    cancelServerUploadQuietly(uploadId);
    throw err;
  }

  // Complete upload
  const completed = await hlRequest<{ media: HighlightMediaRecord }>(
    `/api/highlights/uploads/${encodeURIComponent(uploadId)}/complete`,
    {
      method: 'POST',
      signal,
    },
  );

  let media = completed.media;

  // Upload optional video poster (best-effort, <= 1MB)
  if (
    meta.kind === 'video' &&
    meta.posterBlob &&
    meta.posterBlob.size > 0 &&
    meta.posterBlob.size <= HIGHLIGHT_POSTER_MAX_BYTES &&
    !signal?.aborted
  ) {
    try {
      const posterUrl = `${BASE_PATH}/api/highlights/media/${encodeURIComponent(media.id)}/poster`;
      const res = await fetch(posterUrl, {
        method: 'POST',
        headers: buildAuthHeaders({
          'Content-Type': meta.posterBlob.type || 'image/jpeg',
        }),
        body: meta.posterBlob,
        credentials: 'same-origin',
        signal,
      });
      if (res.ok) {
        const posterJson = (await res.json()) as { media?: HighlightMediaRecord };
        if (posterJson.media) {
          media = posterJson.media;
        }
      }
    } catch {
      // Non-fatal: video remains usable without custom poster
    }
  }

  onProgress?.({
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    speedBps: 0,
  });

  return media;
}

export const highlightsApi = {
  listPosts(params?: {
    sort?: HighlightSortMode;
    limit?: number;
    offset?: number;
  }): Promise<HighlightPostsFeedResponse> {
    const query = new URLSearchParams();
    if (params?.sort) query.set('sort', params.sort);
    if (typeof params?.limit === 'number') query.set('limit', String(params.limit));
    if (typeof params?.offset === 'number') query.set('offset', String(params.offset));
    const qs = query.toString();
    return hlRequest<HighlightPostsFeedResponse>(`/api/highlights/posts${qs ? `?${qs}` : ''}`);
  },

  getPostDetail(postId: string): Promise<HighlightPostDetailResponse> {
    return hlRequest<HighlightPostDetailResponse>(
      `/api/highlights/posts/${encodeURIComponent(postId)}`,
    );
  },

  createPost(payload: {
    title?: string;
    content?: string;
    linkedPlayerIds?: string[];
    mediaIds?: string[];
    anonymous?: boolean;
  }): Promise<{ post: HighlightPostRecord }> {
    return hlRequest<{ post: HighlightPostRecord }>('/api/highlights/posts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updatePost(
    postId: string,
    payload: {
      title?: string;
      content?: string;
      linkedPlayerIds?: string[];
      mediaIds?: string[];
      anonymous?: boolean;
    },
  ): Promise<{ post: HighlightPostRecord }> {
    return hlRequest<{ post: HighlightPostRecord }>(
      `/api/highlights/posts/${encodeURIComponent(postId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
  },

  deletePost(postId: string): Promise<{ ok: true }> {
    return hlRequest<{ ok: true }>(`/api/highlights/posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
    });
  },

  togglePinPost(postId: string): Promise<{ ok: true; pinned: boolean; pinnedAt: string | null }> {
    return hlRequest<{ ok: true; pinned: boolean; pinnedAt: string | null }>(
      `/api/highlights/posts/${encodeURIComponent(postId)}/pin`,
      { method: 'POST' },
    );
  },

  togglePostLike(postId: string): Promise<{ ok: true; liked: boolean; likeCount: number }> {
    return hlRequest<{ ok: true; liked: boolean; likeCount: number }>(
      `/api/highlights/posts/${encodeURIComponent(postId)}/like`,
      { method: 'POST' },
    );
  },

  incrementShareCount(postId: string): Promise<{ ok: true; shareCount: number }> {
    return hlRequest<{ ok: true; shareCount: number }>(
      `/api/highlights/posts/${encodeURIComponent(postId)}/share`,
      { method: 'POST' },
    );
  },

  addComment(
    postId: string,
    payload: { content: string; anonymous?: boolean; images?: CommentImageRecord[] },
  ): Promise<{ comment: HighlightCommentRecord; commentCount: number }> {
    return hlRequest<{ comment: HighlightCommentRecord; commentCount: number }>(
      `/api/highlights/posts/${encodeURIComponent(postId)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  deleteComment(
    commentId: string,
  ): Promise<{ ok: true; postId: string; commentCount: number }> {
    return hlRequest<{ ok: true; postId: string; commentCount: number }>(
      `/api/highlights/comments/${encodeURIComponent(commentId)}`,
      { method: 'DELETE' },
    );
  },

  toggleCommentLike(commentId: string): Promise<{ ok: true; liked: boolean; likeCount: number }> {
    return hlRequest<{ ok: true; liked: boolean; likeCount: number }>(
      `/api/highlights/comments/${encodeURIComponent(commentId)}/like`,
      { method: 'POST' },
    );
  },

  addReply(
    commentId: string,
    payload: {
      content: string;
      anonymous?: boolean;
      replyToUserId?: string;
      replyToNickname?: string;
      images?: CommentImageRecord[];
    },
  ): Promise<{ reply: HighlightReplyRecord; commentCount: number }> {
    return hlRequest<{ reply: HighlightReplyRecord; commentCount: number }>(
      `/api/highlights/comments/${encodeURIComponent(commentId)}/replies`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  deleteReply(
    replyId: string,
  ): Promise<{ ok: true; postId: string; commentId: string; commentCount: number }> {
    return hlRequest<{ ok: true; postId: string; commentId: string; commentCount: number }>(
      `/api/highlights/replies/${encodeURIComponent(replyId)}`,
      { method: 'DELETE' },
    );
  },

  toggleReplyLike(replyId: string): Promise<{ ok: true; liked: boolean; likeCount: number }> {
    return hlRequest<{ ok: true; liked: boolean; likeCount: number }>(
      `/api/highlights/replies/${encodeURIComponent(replyId)}/like`,
      { method: 'POST' },
    );
  },

  markSeen(seenAt?: string | null): Promise<{ ok: true; lastSeenAt: string }> {
    return hlRequest<{ ok: true; lastSeenAt: string }>('/api/highlights/seen', {
      method: 'POST',
      body: JSON.stringify(seenAt ? { seenAt } : {}),
    });
  },

  getAdminStorageStats(): Promise<HighlightStorageStats> {
    return hlRequest<HighlightStorageStats>('/api/admin/highlights/storage');
  },

  runAdminStorageCleanup(forceAllPending = true): Promise<HighlightStorageCleanupResult> {
    return hlRequest<HighlightStorageCleanupResult>('/api/admin/highlights/storage/cleanup', {
      method: 'POST',
      body: JSON.stringify({ forceAllPending }),
    });
  },
};
