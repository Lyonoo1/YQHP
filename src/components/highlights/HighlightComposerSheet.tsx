import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Loader2 } from 'lucide-react';
import { useHighlightUploads } from '../../hooks/useHighlightUploads';
import { highlightsApi } from '../../lib/highlightsApi';
import { usePageView } from '../../lib/track';
import {
  HIGHLIGHT_CONTENT_MAX_LEN,
  HIGHLIGHT_TITLE_MAX_LEN,
  formatHighlightBytes,
  formatUploadSpeed,
} from '../../shared/highlightsRules';
import {
  applyMentionSelection,
  detectActiveMentionQuery,
  extractMentionedUsers,
  type MentionCandidate,
} from '../../shared/mentionRules';
import type { HighlightPostRecord, PlayerSummary } from '../../shared/types';
import { BottomSheetModal } from '../BottomSheetModal';
import { MentionAutocompleteList } from '../common/MentionAutocompleteList';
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

/**
 * 集锦锐评发帖/编辑抽屉：
 * - 移除旧「关联球手」模块，正文直接支持输入 `@` 联想球友（发帖后自动蓝字高亮并通知）；
 * - 媒体选择实行「视频（限 1 个 ≤ 50MB）与图片/GIF（最多 9 张）互斥」。
 */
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
  const [cursorPos, setCursorPos] = useState(0);
  const [anonymous, setAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [publishProgress, setPublishProgress] = useState(0);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const contentRef = useRef<HTMLTextAreaElement | null>(null);
  const uploads = useHighlightUploads(onToast);

  const isDirty = isEditing
    ? title.trim() !== (editingPost?.title ?? '').trim() ||
      content.trim() !== (editingPost?.content ?? '').trim() ||
      anonymous !== Boolean(editingPost?.anonymous) ||
      uploads.readyMediaIds.join(',') !== (editingPost?.media.map((m) => m.id).join(',') ?? '') ||
      uploads.isUploading
    : title.trim().length > 0 || content.trim().length > 0 || uploads.items.length > 0;

  useEffect(() => {
    if (!open) {
      setConfirmDiscardOpen(false);
      return;
    }
    if (editingPost) {
      setTitle(editingPost.title ?? '');
      const initialContent = editingPost.content ?? '';
      setContent(initialContent);
      setCursorPos(initialContent.length);
      setAnonymous(Boolean(editingPost.anonymous));
      uploads.seedExistingMedia(editingPost.media);
    } else {
      setTitle('');
      setContent('');
      setCursorPos(0);
      setAnonymous(false);
      uploads.clearAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingPost?.id]);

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

  const activeMention = useMemo(
    () => detectActiveMentionQuery(content, cursorPos),
    [content, cursorPos],
  );
  const mentionedPreview = useMemo(
    () => extractMentionedUsers(content, players),
    [content, players],
  );

  if (!open) return null;

  const hasImages = uploads.items.some((it) => it.kind !== 'video');
  const fileAccept = hasImages
    ? 'image/*,.gif'
    : 'image/*,video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.gif';

  const resetAndClose = () => {
    uploads.clearAll();
    setTitle('');
    setContent('');
    setCursorPos(0);
    setAnonymous(false);
    setConfirmDiscardOpen(false);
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

  const handleInsertAtTrigger = () => {
    const el = contentRef.current;
    const pos = el ? (el.selectionStart ?? content.length) : content.length;
    const next = `${content.slice(0, pos)}@${content.slice(pos)}`.slice(
      0,
      HIGHLIGHT_CONTENT_MAX_LEN,
    );
    const nextPos = Math.min(pos + 1, next.length);
    setContent(next);
    setCursorPos(nextPos);
    window.requestAnimationFrame(() => {
      el?.focus();
      try {
        el?.setSelectionRange(nextPos, nextPos);
      } catch {
        // ignore
      }
    });
  };

  const handleSelectMention = (candidate: MentionCandidate) => {
    if (!activeMention) return;
    const { nextValue, nextCursor } = applyMentionSelection(
      content,
      activeMention,
      candidate.nickname,
      HIGHLIGHT_CONTENT_MAX_LEN,
    );
    setContent(nextValue);
    setCursorPos(nextCursor);
    window.requestAnimationFrame(() => {
      const el = contentRef.current;
      el?.focus();
      try {
        el?.setSelectionRange(nextCursor, nextCursor);
      } catch {
        // ignore
      }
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
          linkedPlayerIds: [],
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
          linkedPlayerIds: [],
          mediaIds: uploads.readyMediaIds,
          anonymous,
        });
        setPublishProgress(100);
        onCreated(res.post);
        resetAndClose();
        onToast('集锦发布成功');
      }
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : isEditing
            ? '保存修改失败，请稍后重试'
            : '发布失败，请稍后重试',
      );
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
            支持 1 段 ≤50MB 视频 或 最多 9 张图文/GIF（视频与图片互斥）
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

      {/* Discard Confirmation Banner */}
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

      {/* Scrollable Editor Body */}
      <div className="flex-1 min-h-0 overflow-y-auto app-scroll space-y-3 pb-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple={!hasImages || uploads.items.length < 9}
          accept={fileAccept}
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              uploads.addFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />

        {/* Title + Content Card with inline `@球友` autocomplete */}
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
            ref={contentRef}
            value={content}
            maxLength={HIGHLIGHT_CONTENT_MAX_LEN}
            onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? content.length)}
            onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? content.length)}
            onSelect={(e) => setCursorPos(e.currentTarget.selectionStart ?? content.length)}
            onChange={(e) => {
              setContent(e.target.value);
              setCursorPos(e.target.selectionStart ?? e.target.value.length);
            }}
            rows={4}
            placeholder="记录刚才那个神仙球、绝杀瞬间，输入 @ 可直接提醒球友…"
            className="w-full text-[14px] text-[#141518] placeholder:text-[#9CA3AF] leading-relaxed bg-transparent outline-none resize-none"
          />

          {activeMention && (
            <MentionAutocompleteList
              query={activeMention.query}
              candidates={players}
              onSelect={handleSelectMention}
            />
          )}

          {mentionedPreview.length > 0 && (
            <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
              {mentionedPreview.map((u) => (
                <span
                  key={u.id}
                  className="px-2 py-0.5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] text-[11.5px] font-medium"
                >
                  @{u.nickname}
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between text-[11.5px] text-[#9CA3AF] tabular-nums">
            <button
              type="button"
              data-testid="highlight-insert-mention-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleInsertAtTrigger}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#F5F6F8] hover:bg-[#ECEEF2] text-[#1D4ED8] text-[11.5px] font-medium transition-colors"
            >
              <AtSign className="w-3 h-3" aria-hidden="true" />
              <span>提醒球友</span>
            </button>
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
      </div>

      {/* Sticky Progress + Bottom Action Bar */}
      <div className="pt-2.5 border-t border-black/[0.05] space-y-2 shrink-0">
        {showStickyProgress && (
          <div data-testid="highlight-sticky-progress" className="px-0.5 space-y-1">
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
              showStickyProgress ? 'bg-[#C60100]/45' : 'bg-[#C60100] disabled:opacity-45'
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
