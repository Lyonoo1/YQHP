import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Eye, EyeOff, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import {
  getCommentInputPlaceholder,
  sampleHotCommentTags,
} from '../shared/hotCommentTags';
import type { PlayerPatchResponse, PlayerSummary, PublicPlayer } from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';

interface RateCommentSheetProps {
  player: PlayerSummary;
  currentUser: PublicPlayer | null;
  currentDate?: string;
  autoFocusComment?: boolean;
  onClose: () => void;
  onRequireAuth: () => void;
  onPatchUpdate: (patch: PlayerPatchResponse) => void;
  onToast: (msg: string) => void;
}

/**
 * 轻量级原生评论输入弹窗：贴合底部弹出评论输入框，与详情页评论体验一致，
 * 点击卡片空白评论栏即直接唤起输入 + 快捷热词 + 匿名开关 + 一键发送。
 */
export const RateCommentSheet: React.FC<RateCommentSheetProps> = ({
  player,
  currentUser,
  currentDate = '',
  autoFocusComment = true,
  onClose,
  onRequireAuth,
  onPatchUpdate,
  onToast,
}) => {
  const isSelfCard = Boolean(currentUser && currentUser.id === player.id);

  const [commentText, setCommentText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [quickTags, setQuickTags] = useState<string[]>(() =>
    sampleHotCommentTags({ count: 8, stars: player.myStars ?? null }),
  );
  const [shuffleSpin, setShuffleSpin] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const seenTagsRef = useRef<Set<string>>(new Set(quickTags));

  useLayoutEffect(() => {
    if (!autoFocusComment) return;
    inputRef.current?.focus();
  }, [autoFocusComment]);

  useEffect(() => {
    if (!autoFocusComment) return;
    const timer = window.setTimeout(() => {
      if (document.activeElement !== inputRef.current) {
        inputRef.current?.focus();
      }
    }, 140);
    return () => window.clearTimeout(timer);
  }, [autoFocusComment]);

  const trimmedComment = commentText.trim();
  const canSubmit = !submitting && trimmedComment.length > 0;

  const handleShuffleTags = () => {
    const next = sampleHotCommentTags({
      count: 8,
      stars: player.myStars ?? null,
      exclude: seenTagsRef.current,
    });
    for (const tag of next) {
      seenTagsRef.current.add(tag);
    }
    if (seenTagsRef.current.size > 160) {
      seenTagsRef.current = new Set(next);
    }
    setQuickTags(next);
    setShuffleSpin(true);
    window.setTimeout(() => setShuffleSpin(false), 320);
  };

  const handlePickTag = (tag: string) => {
    setCommentText((prev) => {
      const cleanPrev = prev.trim();
      if (!cleanPrev) return tag;
      if (cleanPrev.includes(tag)) return prev;
      const candidate = `${cleanPrev}，${tag}`;
      return candidate.length <= 200 ? candidate : prev;
    });
    inputRef.current?.focus();
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!canSubmit) return;

    setSubmitting(true);
    try {
      const patch = await api.addCommentCompact(player.id, trimmedComment, anonymous);
      onPatchUpdate(patch);
      onToast(anonymous ? '已匿名发布评论' : '评论发布成功');
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发布失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetModal
      ariaLabel={`评论 ${player.nickname}`}
      onClose={onClose}
      showHandle={false}
      dragDisabled
      dismissDisabled={submitting}
      onKeyboardChange={setIsKeyboardOpen}
      zIndexClass="z-[55]"
      panelClassName="relative w-full max-w-[480px] bg-white rounded-t-[16px] sm:rounded-[16px] shadow-[0_-10px_36px_rgba(15,23,42,0.16)] flex flex-col overflow-hidden"
    >
      <form
        onSubmit={handleSubmit}
        className="px-3.5 pt-3 pb-2.5 space-y-2.5"
        style={{
          paddingBottom: isKeyboardOpen
            ? '10px'
            : 'max(12px, env(safe-area-inset-bottom, 0px))',
        }}
      >
        {/* Horizontal Hot Comment Tags Strip (1-line compact like native detail composer) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleShuffleTags}
            className="px-2.5 py-1 rounded-md bg-[#FEF2F2] text-[#C60100] active:scale-95 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-all"
          >
            <RefreshCw
              className={`w-3 h-3 transition-transform duration-300 ${
                shuffleSpin ? 'rotate-180' : ''
              }`}
            />
            换一批
          </button>
          {quickTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handlePickTag(tag)}
              className="shrink-0 px-2.5 py-1 rounded-md bg-[#F5F6F8] hover:bg-[#ECEEF2] active:scale-95 text-[11.5px] font-medium text-[#374151] transition-colors whitespace-nowrap"
            >
              {tag}
            </button>
          ))}
        </div>

        {/* Native-Style Comment Input Box */}
        <div className="rounded-[12px] bg-[#F5F6F8] border border-transparent focus-within:border-[#C60100]/45 focus-within:bg-white transition-colors px-3 py-2">
          <label htmlFor="quick-card-comment-input" className="sr-only">
            评论 {player.nickname}
          </label>
          <textarea
            ref={inputRef}
            id="quick-card-comment-input"
            autoFocus={autoFocusComment}
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            maxLength={200}
            rows={2}
            placeholder={
              isSelfCard
                ? `给 ${player.nickname} 留下一句场边回应或复盘...`
                : getCommentInputPlaceholder(player.id, currentDate)
            }
            className="w-full bg-transparent text-[14px] leading-[1.45] text-[#141518] placeholder:text-[#9CA3AF] resize-none focus:outline-none"
          />
        </div>

        {/* Compact Bottom Action Row (Anonymous + Counter + Send) */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={anonymous}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setAnonymous((prev) => !prev)}
              className={`h-8 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 border transition-colors ${
                anonymous
                  ? 'border-[#141518] bg-[#141518] text-white'
                  : 'border-[#E2E5EB] bg-[#F8F9FB] text-[#5B6270] hover:text-[#141518]'
              }`}
            >
              {anonymous ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>匿名</span>
            </button>
            <span className="text-[11px] text-[#9CA3AF] tabular-nums">
              {commentText.length}/200
            </span>
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className="h-8 px-4 rounded-full bg-[#C60100] hover:bg-[#A60100] active:scale-95 disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF] text-white text-[13px] font-semibold transition-all shrink-0"
          >
            {submitting ? '发送中...' : !currentUser ? '登录并发送' : '发送'}
          </button>
        </div>
      </form>
    </BottomSheetModal>
  );
};
