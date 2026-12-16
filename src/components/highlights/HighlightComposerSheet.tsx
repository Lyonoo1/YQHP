import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AtSign,
  Loader2,
  Search,
} from 'lucide-react';
import { useHighlightUploads } from '../../hooks/useHighlightUploads';
import { highlightsApi } from '../../lib/highlightsApi';
import { usePageView } from '../../lib/track';
import {
  HIGHLIGHT_CONTENT_MAX_LEN,
  HIGHLIGHT_MAX_LINKED_PLAYERS,
  HIGHLIGHT_TITLE_MAX_LEN,
  formatHighlightBytes,
  formatUploadSpeed,
} from '../../shared/highlightsRules';
import type {
  HighlightPostRecord,
  PlayerSummary,
} from '../../shared/types';
import { BottomSheetModal } from '../BottomSheetModal';
import { HighlightUploadGrid } from './HighlightUploadGrid';

interface HighlightComposerSheetProps {
  open: boolean;
  players: PlayerSummary[];
  editingPost?: HighlightPostRecord | null;
  onClose: () => void;
  onCreated: (post: HighlightPostRecord) => void;
  onUpdated?: (post: HighlightPostRecord) => void;
  onToast: (msg: string) => void;
}

export const HighlightComposerSheet: React.FC<HighlightComposerSheetProps> = ({
  open,
  players,
  editingPost = null,
  onClose,
  onCreated,
  onUpdated,
  onToast,
}) => {
  const isEditing = Boolean(editingPost);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [linkedIds, setLinkedIds] = useState<string[]>([]);
  const [playerPickerOpen, setPlayerPickerOpen] = useState(false);
  const [playerQuery, setPlayerQuery] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [publishProgress, setPublishProgress] = useState(0);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploads = useHighlightUploads(onToast);

  const isDirty = isEditing
    ? title.trim() !== (editingPost?.title ?? '').trim() ||
      content.trim() !== (editingPost?.content ?? '').trim() ||
      anonymous !== Boolean(editingPost?.anonymous) ||
      linkedIds.join(',') !== (editingPost?.linkedPlayers.map((p) => p.id).join(',') ?? '') ||
      uploads.readyMediaIds.join(',') !== (editingPost?.media.map((m) => m.id).join(',') ?? '') ||
      uploads.isUploading
    : title.trim().length > 0 ||
      content.trim().length > 0 ||
      uploads.items.length > 0 ||
      linkedIds.length > 0;

  useEffect(() => {
    if (!open) {
      setConfirmDiscardOpen(false);
      setPlayerPickerOpen(false);
      setPlayerQuery('');
      return;
    }
    if (editingPost) {
      setTitle(editingPost.title ?? '');
      setContent(editingPost.content ?? '');
      setLinkedIds(editingPost.linkedPlayers.map((p) => p.id));
      setAnonymous(Boolean(editingPost.anonymous));
      uploads.seedExistingMedia(editingPost.media);
    } else {
      setTitle('');
      setContent('');
      setLinkedIds([]);
      setAnonymous(false);
      uploads.clearAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingPost?.id]);

  const filteredPlayers = useMemo(() => {
    const q = playerQuery.trim().toLowerCase();
    const list = players.filter((p) => !p.hiddenFromRoster);
    if (!q) return list.slice(0, 18);
    return list
      .filter(
        (p) =>
          p.nickname.toLowerCase().includes(q) ||
          (p.jerseyNumber || '').toLowerCase().includes(q),
      )
      .slice(0, 18);
  }, [players, playerQuery]);

  const linkedPlayers = useMemo(() => {
    const map = new Map(players.map((p) => [p.id, p]));
    return linkedIds.map((id) => map.get(id)).filter((p): p is PlayerSummary => Boolean(p));
  }, [linkedIds, players]);

  useEffect(() => {
    if (!submitting) {
      setPublishProgress(0);
      return;
    }
    setPublishProgress(18);
    const timer = window.setInterval(() => {
      setPublishProgress((prev) => {
        if (prev >= 92) return prev;
        const step = prev < 55 ? 14 : prev < 80 ? 7 : 3;
        return Math.min(92, prev + step);
      });
    }, 120);
    return () => window.clearInterval(timer);
  }, [submitting]);

  usePageView('sheet_highlight_composer', {
    pageType: 'sheet',
    active: open,
  });

  if (!open) return null;

  const resetAndClose = () => {
    uploads.clearAll();
    setTitle('');
    setContent('');
    setLinkedIds([]);
    setAnonymous(false);
    setConfirmDiscardOpen(false);
    setPlayerPickerOpen(false);
    onClose();
  };

  const handleRequestClose = () => {
    if (submitting) return;
    if (isDirty || uploads.isUploading) {
      setConfirmDiscardOpen(true);
      return;
    }
    resetAndClose();
  };

  const toggleLinkedPlayer = (playerId: string) => {
    setLinkedIds((prev) => {
      if (prev.includes(playerId)) {
        return prev.filter((id) => id !== playerId);
      }
      if (prev.length >= HIGHLIGHT_MAX_LINKED_PLAYERS) {
        onToast(`最多关联 ${HIGHLIGHT_MAX_LINKED_PLAYERS} 位球手`);
        return prev;
      }
      return [...prev, playerId];
    });
  };

  const canSubmit =
    !submitting &&
    !uploads.isUploading &&
    !uploads.hasErrors &&
    (content.trim().length > 0 || uploads.readyMediaIds.length > 0);

  const handleSubmit = async () => {
    if (!canSubmit) {
      if (uploads.isUploading) {
        onToast('媒体正在分片上传中，完成后即可发布');
      } else if (uploads.hasErrors) {
        onToast('有媒体上传失败，请先重试或移除');
      } else {
        onToast('请填写正文或上传至少一张图片/视频');
      }
      return;
    }

    setSubmitting(true);
    try {
      if (editingPost) {
        const res = await highlightsApi.updatePost(editingPost.id, {
          title: title.trim(),
          content: content.trim(),
          linkedPlayerIds: linkedIds,
          mediaIds: uploads.readyMediaIds,
          anonymous,
        });
        setPublishProgress(100);
        onUpdated?.(res.post);
        resetAndClose();
        onToast('集锦已更新');
      } else {
        const res = await highlightsApi.createPost({
          title: title.trim() || undefined,
          content: content.trim(),
          linkedPlayerIds: linkedIds,
          mediaIds: uploads.readyMediaIds,
          anonymous,
        });
        setPublishProgress(100);
        onCreated(res.post);
        resetAndClose();
        onToast('集锦发布成功');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : isEditing ? '保存修改失败，请稍后重试' : '发布失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const { totalCount, completedCount, loadedBytes, totalBytes, percent, speedBps } =
    uploads.aggregateProgress;
  const speedLabel = formatUploadSpeed(speedBps);
  const showStickyProgress = uploads.isUploading || submitting;
  const activeBarPercent = submitting ? publishProgress : Math.max(4, percent);

  return (
    <BottomSheetModal
      ariaLabel={isEditing ? '修改集锦锐评' : '发布集锦锐评'}
      onClose={resetAndClose}
      dismissDisabled={isDirty || uploads.isUploading || submitting}
      onDismissAttempt={handleRequestClose}
      zIndexClass="z-[80]"
      panelClassName="w-full max-w-[480px] max-h-[92dvh] bg-[#F5F6F8] rounded-t-3xl sm:rounded-2xl px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-1 pb-2.5 shrink-0">
        <div>
          <h2 className="text-[16px] font-bold text-[#141518]">
            {isEditing ? '修改集锦锐评' : '发一条集锦锐评'}
          </h2>
          <p className="text-[11.5px] text-[#6B7280] mt-0.5">
            支持图文、GIF 动图与 ≤200MB 视频混发（最多 9 项，视频 ≤2 个）
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAnonymous((v) => !v)}
          className={`h-8 px-2.5 rounded-full text-[11.5px] font-semibold transition-colors shrink-0 ${
            anonymous
              ? 'bg-[#141518] text-white'
              : 'bg-white text-[#6B7280] ring-1 ring-black/[0.08]'
          }`}
        >
          {anonymous ? '已开启匿名' : '匿名发帖'}
        </button>
      </div>

      {/* Discard Confirmation Banner (inline, clean, no nested X) */}
      {confirmDiscardOpen && (
        <div className="mb-2.5 rounded-2xl bg-[#FEF2F2] ring-1 ring-[#C60100]/20 px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0">
          <p className="text-[12.5px] font-medium text-[#991B1B]">
            {uploads.isUploading ? '媒体仍在上传中，确定放弃并取消上传？' : '草稿尚未发布，确定放弃？'}
          </p>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmDiscardOpen(false)}
              className="h-7 px-2.5 rounded-lg bg-white text-[12px] font-medium text-[#374151] ring-1 ring-black/[0.08]"
            >
              继续编辑
            </button>
            <button
              type="button"
              onClick={resetAndClose}
              className="h-7 px-2.5 rounded-lg bg-[#C60100] text-[12px] font-semibold text-white"
            >
              放弃
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Editor Body (non-blocking while uploading!) */}
      <div className="flex-1 min-h-0 overflow-y-auto app-scroll space-y-3 pb-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.gif"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              uploads.addFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />

        {/* Title + Content Card */}
        <div className="rounded-2xl bg-white ring-1 ring-black/[0.05] px-3.5 py-3 space-y-2.5">
          <input
            type="text"
            value={title}
            maxLength={HIGHLIGHT_TITLE_MAX_LEN}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="加个吸睛短标题（选填，最多 60 字）"
            className="w-full text-[15px] font-semibold text-[#141518] placeholder:text-[#9CA3AF] placeholder:font-normal bg-transparent outline-none"
          />
          <div className="h-px bg-black/[0.05]" />
          <textarea
            value={content}
            maxLength={HIGHLIGHT_CONTENT_MAX_LEN}
            onChange={(e) => setContent(e.target.value)}
            rows={4}
            placeholder="记录刚才那个神仙球、绝杀瞬间，或者来一段园区名场面锐评…"
            className="w-full text-[14px] text-[#141518] placeholder:text-[#9CA3AF] leading-relaxed bg-transparent outline-none resize-none"
          />
          <div className="flex items-center justify-between text-[11px] text-[#9CA3AF] tabular-nums">
            <span>上传期间可同时输入文案或关联球手</span>
            <span>
              {content.length}/{HIGHLIGHT_CONTENT_MAX_LEN}
            </span>
          </div>
        </div>

        {/* Media Picker, Aggregate Progress & Thumbnail Grid */}
        <HighlightUploadGrid
          items={uploads.items}
          isUploading={uploads.isUploading}
          hasErrors={uploads.hasErrors}
          aggregateProgress={uploads.aggregateProgress}
          onTriggerAdd={() => fileInputRef.current?.click()}
          onRemove={uploads.removeItem}
          onRetry={uploads.retryItem}
        />

        {/* Linked Players Picker */}
        <div className="rounded-2xl bg-white ring-1 ring-black/[0.05] px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#141518]">
              <AtSign className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
              <span>关联球手</span>
              <span className="text-[11px] font-normal text-[#8E8E93] tabular-nums">
                ({linkedIds.length}/{HIGHLIGHT_MAX_LINKED_PLAYERS})
              </span>
            </span>
            <button
              type="button"
              onClick={() => setPlayerPickerOpen((v) => !v)}
              className="text-[12px] font-semibold text-[#C60100]"
            >
              {playerPickerOpen ? '收起列表' : '+ 选择球手'}
            </button>
          </div>

          {linkedPlayers.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {linkedPlayers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggleLinkedPlayer(p.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[#C60100] text-[12px] font-medium"
                >
                  <span>@{p.nickname}</span>
                  <span className="text-[10px] opacity-70">移除</span>
                </button>
              ))}
            </div>
          )}

          {playerPickerOpen && (
            <div className="mt-2.5 pt-2.5 border-t border-black/[0.05] space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={playerQuery}
                  onChange={(e) => setPlayerQuery(e.target.value)}
                  placeholder="搜昵称或球衣号…"
                  className="w-full h-8 pl-8 pr-3 rounded-xl bg-[#F3F4F6] text-[12.5px] text-[#141518] placeholder:text-[#9CA3AF] outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-[120px] overflow-y-auto app-scroll">
                {filteredPlayers.map((p) => {
                  const selected = linkedIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleLinkedPlayer(p.id)}
                      className={`px-2.5 py-1 rounded-full text-[12px] font-medium transition-colors ${
                        selected
                          ? 'bg-[#C60100] text-white'
                          : 'bg-[#F5F6F8] text-[#374151] hover:bg-[#E5E7EB]'
                      }`}
                    >
                      {p.nickname}
                      {p.jerseyNumber ? ` #${p.jerseyNumber}` : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sticky Upload / Publish Progress Strip + Bottom Action Bar */}
      <div className="pt-2.5 border-t border-black/[0.05] space-y-2 shrink-0">
        {showStickyProgress && (
          <div
            data-testid="highlight-sticky-progress"
            className="px-0.5 space-y-1"
          >
            <div className="flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
              <span className="font-semibold text-[#141518] inline-flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 text-[#C60100] animate-spin" />
                <span>
                  {submitting
                    ? isEditing
                      ? `正在保存修改… ${publishProgress}%`
                      : `正在发布集锦… ${publishProgress}%`
                    : `正在上传媒体 ${completedCount}/${totalCount} · ${percent}%`}
                </span>
              </span>
              {!submitting && totalBytes > 0 && (
                <span className="text-[#6B7280]">
                  {formatHighlightBytes(loadedBytes)} / {formatHighlightBytes(totalBytes)}
                  {speedLabel ? ` · ${speedLabel}` : ''}
                </span>
              )}
            </div>
            <div className="h-1.5 w-full rounded-full bg-black/[0.07] overflow-hidden">
              <div
                style={{ width: `${activeBarPercent}%` }}
                className="h-full rounded-full bg-[#C60100] transition-all duration-150 ease-out"
              />
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRequestClose}
            disabled={submitting}
            className="h-11 px-4 rounded-xl bg-white ring-1 ring-black/[0.08] text-[14px] font-medium text-[#4B5563] active:scale-[0.98]"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="highlight-publish-btn"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
            className={`relative overflow-hidden flex-1 h-11 rounded-xl text-white text-[14.5px] font-semibold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all ${
              showStickyProgress
                ? 'bg-[#C60100]/45'
                : 'bg-[#C60100] disabled:opacity-45'
            }`}
          >
            {showStickyProgress && (
              <span
                aria-hidden="true"
                style={{ width: `${activeBarPercent}%` }}
                className="pointer-events-none absolute inset-y-0 left-0 bg-[#C60100] transition-all duration-150 ease-out"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5 tabular-nums">
              {showStickyProgress && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {submitting
                  ? isEditing
                    ? `保存中 ${publishProgress}%`
                    : `发布中 ${publishProgress}%`
                  : uploads.isUploading
                    ? `上传中 ${percent}%`
                    : isEditing
                      ? '保存修改'
                      : '发布集锦'}
              </span>
            </span>
          </button>
        </div>
      </div>
    </BottomSheetModal>
  );
};
