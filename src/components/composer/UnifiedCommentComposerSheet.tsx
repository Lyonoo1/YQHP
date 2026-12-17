import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import { useAutoResizeTextarea } from '../../hooks/useAutoResizeTextarea';
import { useComposerKeyboardEmojiBridge } from '../../hooks/useComposerKeyboardEmojiBridge';
import { COMMENT_IMAGE_MAX_COUNT } from '../../shared/commentImageRules';
import { backspaceEmojiOrChar, insertTextAtCursor } from '../../shared/hupuEmojiCatalog';
import {
  applyMentionSelection,
  detectActiveMentionQuery,
  type MentionCandidate,
} from '../../shared/mentionRules';
import type { CommentImageRecord } from '../../shared/types';
import { BottomSheetModal } from '../BottomSheetModal';
import { InboxImagePreviewStrip } from '../CommentImageGrid';
import { MentionAutocompleteList } from '../common/MentionAutocompleteList';
import { MentionHighlightTextarea } from '../common/MentionHighlightTextarea';
import { EmojiStickerDrawer, type EmojiDrawerTab } from '../emoji/EmojiStickerDrawer';
import {
  EmojiFaceIcon,
  HupuLandscapeImageIcon,
  KeyboardSwitchIcon,
} from '../emoji/HupuEmojiSvg';

export interface UnifiedComposerReplyInfo {
  nickname: string;
  excerpt?: string;
}

export interface UnifiedCommentComposerSheetProps {
  ariaLabel: string;
  placeholder: string;
  maxLength?: number;
  text: string;
  images: CommentImageRecord[];
  uploadingImageCount: number;
  anonymous: boolean;
  submitting: boolean;
  dismissDisabled?: boolean;
  isAuthenticated: boolean;
  autoFocus?: boolean;
  initialEmojiOpen?: boolean;
  initialEmojiTab?: EmojiDrawerTab;
  zIndexClass?: string;
  replyInfo?: UnifiedComposerReplyInfo | null;
  mentionCandidates?: ReadonlyArray<MentionCandidate>;
  topSlot?: React.ReactNode;
  toolbarLeftExtra?: React.ReactNode;
  submitLabel?: string;
  inputRef?: React.MutableRefObject<HTMLTextAreaElement | null>;
  viewportSyncRef?: React.MutableRefObject<(() => void) | null>;
  onChangeText: (next: string) => void;
  onClearText?: () => void;
  onToggleAnonymous: () => void;
  onCancelReply?: () => void;
  onTriggerImagePick: () => void;
  onSelectSticker: (img: CommentImageRecord) => void;
  onRemoveImage: (filename: string) => void;
  onRequireAuth?: () => void;
  onToast?: (msg: string) => void;
  onSubmit: (e?: React.FormEvent) => void | Promise<void>;
  onClose: () => void;
}

/**
 * 全站统一底部贴合式评论输入抽屉（图 1 / 图 2）：
 * - 顶部回复摘要栏（点击取消回复，无右上角 X 关闭按钮）；
 * - 一体化 `#F5F6F8` 灰底输入容器：内置自适应输入框 + `@球友` 联想浮层 + 容器底部待发附图缩略图（带 GIF 角标）；
 * - 底部无边框裸图标工具栏：山峰图片图标 + 笑脸/键盘切换图标 + 匿名眼睛图标 + 虎扑红圆角矩形「发布」按钮；
 * - 点笑脸收起系统键盘并展开三栏纯图标表情柜，点键盘或输入框收回表情柜并唤起键盘。
 */
export const UnifiedCommentComposerSheet: React.FC<UnifiedCommentComposerSheetProps> = ({
  ariaLabel,
  placeholder,
  maxLength = 240,
  text,
  images,
  uploadingImageCount,
  anonymous,
  submitting,
  dismissDisabled = false,
  isAuthenticated,
  autoFocus = true,
  initialEmojiOpen = false,
  initialEmojiTab = 'default',
  zIndexClass = 'z-[75]',
  replyInfo = null,
  mentionCandidates = [],
  topSlot,
  toolbarLeftExtra,
  submitLabel = '发布',
  inputRef: externalInputRef,
  viewportSyncRef,
  onChangeText,
  onClearText,
  onToggleAnonymous,
  onCancelReply,
  onTriggerImagePick,
  onSelectSticker,
  onRemoveImage,
  onRequireAuth,
  onToast,
  onSubmit,
  onClose,
}) => {
  const internalInputRef = useRef<HTMLTextAreaElement | null>(null);
  const inputRef = externalInputRef ?? internalInputRef;

  const bridge = useComposerKeyboardEmojiBridge(initialEmojiOpen);
  const emojiOpen = bridge.emojiActive;
  const [isComposing, setIsComposing] = useState(false);
  const [cursorPos, setCursorPos] = useState(text.length);
  const autoFocusAppliedRef = useRef(false);

  const focusInputAt = (pos?: number) => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const target = typeof pos === 'number' ? pos : el.value.length;
    try {
      el.setSelectionRange(target, target);
    } catch {
      // ignore non-selectable edge cases
    }
    setCursorPos(target);
  };

  useLayoutEffect(() => {
    if (initialEmojiOpen || !autoFocus || autoFocusAppliedRef.current) return;
    autoFocusAppliedRef.current = true;
    focusInputAt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, initialEmojiOpen]);

  useEffect(() => {
    if (initialEmojiOpen || !autoFocus) return;
    const timer = window.setTimeout(() => {
      if (!emojiOpen && document.activeElement !== inputRef.current) {
        focusInputAt();
      }
    }, 140);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, initialEmojiOpen]);

  useAutoResizeTextarea({
    textareaRef: inputRef,
    value: text,
    minHeight: 46,
    maxHeight: emojiOpen ? 88 : 112,
  });

  const activeMention = useMemo(() => {
    if (mentionCandidates.length === 0) return null;
    return detectActiveMentionQuery(text, cursorPos, { isComposing });
  }, [text, cursorPos, isComposing, mentionCandidates.length]);

  const activeMentionRef = useRef(activeMention);
  activeMentionRef.current = activeMention;
  const textRef = useRef(text);
  textRef.current = text;
  const onChangeTextRef = useRef(onChangeText);
  onChangeTextRef.current = onChangeText;

  const canAttachMore = images.length + uploadingImageCount < COMMENT_IMAGE_MAX_COUNT;
  const canSubmit =
    !submitting && uploadingImageCount === 0 && (text.trim().length > 0 || images.length > 0);

  const syncCursorFromEl = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const nextPos = el.selectionStart ?? el.value.length;
    setCursorPos((prev) => (prev === nextPos ? prev : nextPos));
  }, [inputRef]);

  const handleToggleEmojiPanel = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (bridge.emojiActive) {
      // 必须在同步点击手势栈内 focus，否则 iOS Safari/PWA/微信会拦截并无法拉起输入法
      focusInputAt(cursorPos);
      bridge.switchToKeyboard();
    } else {
      syncCursorFromEl();
      bridge.openEmoji();
      inputRef.current?.blur();
    }
  };

  const handlePickDefaultEmoji = (token: string) => {
    const el = inputRef.current;
    const start = el ? (el.selectionStart ?? cursorPos) : cursorPos;
    const end = el ? (el.selectionEnd ?? start) : start;
    const { nextValue, nextCursor } = insertTextAtCursor(text, token, start, end, maxLength);
    onChangeText(nextValue);
    setCursorPos(nextCursor);
    window.requestAnimationFrame(() => {
      if (inputRef.current) {
        try {
          inputRef.current.setSelectionRange(nextCursor, nextCursor);
        } catch {
          // ignore
        }
      }
    });
  };

  const handleBackspaceEmoji = () => {
    const el = inputRef.current;
    const start = el ? (el.selectionStart ?? cursorPos) : cursorPos;
    const end = el ? (el.selectionEnd ?? start) : start;
    const { nextValue, nextCursor } = backspaceEmojiOrChar(text, start, end);
    onChangeText(nextValue);
    setCursorPos(nextCursor);
    window.requestAnimationFrame(() => {
      if (inputRef.current) {
        try {
          inputRef.current.setSelectionRange(nextCursor, nextCursor);
        } catch {
          // ignore
        }
      }
    });
  };

  const handleSelectMentionCandidate = useCallback(
    (candidate: MentionCandidate) => {
      const currentMention = activeMentionRef.current;
      if (!currentMention) return;
      const { nextValue, nextCursor } = applyMentionSelection(
        textRef.current,
        currentMention,
        candidate.nickname,
        maxLength,
      );
      onChangeTextRef.current(nextValue);
      setCursorPos(nextCursor);
      window.requestAnimationFrame(() => focusInputAt(nextCursor));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [maxLength],
  );

  const handleFormMouseDown = useCallback((e: React.MouseEvent<HTMLFormElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('textarea, input, select, a, button')) return;
    // 点击输入区域空白处什么都不做：不关闭弹窗、不让输入框失焦收起键盘
    e.preventDefault();
  }, []);

  const handlePickSticker = (img: CommentImageRecord) => {
    if (!canAttachMore) {
      onToast?.(`每条最多附带 ${COMMENT_IMAGE_MAX_COUNT} 张图片或表情`);
      return;
    }
    if (images.some((existing) => existing.filename === img.filename)) {
      onToast?.('该表情已在待发列表中');
      return;
    }
    onSelectSticker(img);
  };

  return (
    <BottomSheetModal
      ariaLabel={ariaLabel}
      onClose={onClose}
      showHandle={false}
      dragDisabled
      handlesOwnKeyboardAccessory
      onKeyboardChange={bridge.onKeyboardChange}
      viewportSyncRef={viewportSyncRef}
      dismissDisabled={dismissDisabled}
      zIndexClass={zIndexClass}
      panelClassName="w-full max-w-[480px] bg-white rounded-t-[20px] sm:rounded-2xl shadow-[0_-8px_36px_rgba(15,23,42,0.16)] flex flex-col overflow-hidden"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) void onSubmit(e);
        }}
        onMouseDown={handleFormMouseDown}
        onClick={(e) => e.stopPropagation()}
        data-testid="unified-comment-composer"
        className="flex flex-col"
      >
        <div
          className="px-3.5 pt-3 space-y-2"
          style={{
            paddingBottom: bridge.composerPaddingBottom,
          }}
        >
          {/* 顶部回复态摘要栏（无右上角 X 按钮，点击取消回复） */}
          {replyInfo && (
            <div className="flex items-center justify-between gap-2 px-0.5 text-[12px] text-[#6B7280]">
              <p className="truncate flex-1 min-w-0">
                回复「<span className="font-semibold text-[#141518]">{replyInfo.nickname}</span>」
                {replyInfo.excerpt ? `：${replyInfo.excerpt}` : ''}
              </p>
              {onCancelReply && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onCancelReply}
                  className="text-[11.5px] font-medium text-[#C60100] shrink-0"
                >
                  取消回复
                </button>
              )}
            </div>
          )}

          {/* 业务拓展插槽（例如球员详情快捷热词栏 / AI 帮写面板） */}
          {topSlot}

          {/* `@球友` 联想候选浮层（固定列表高度 + memo 避免每打一字闪烁跳动） */}
          {activeMention && (
            <MentionAutocompleteList
              query={activeMention.query}
              candidates={mentionCandidates}
              onSelect={handleSelectMentionCandidate}
              stableHeight
            />
          )}

          {/* 图 1 一体化灰底输入容器（输入框 + 内部底部附图预览） */}
          <div className="relative rounded-[14px] bg-[#F5F6F8] border border-transparent focus-within:border-black/[0.08] px-3 py-2 transition-colors">
            <MentionHighlightTextarea
              ref={inputRef}
              rows={2}
              value={text}
              candidates={mentionCandidates}
              aria-label={ariaLabel}
              overlayPlaceholder={placeholder}
              overlayPlaceholderClassName="text-[#9CA3AF] truncate whitespace-nowrap"
              isComposing={isComposing}
              maxLength={maxLength}
              onFocus={() => {
                if (bridge.emojiActive) bridge.switchToKeyboard();
                syncCursorFromEl();
              }}
              onClick={syncCursorFromEl}
              onSelect={syncCursorFromEl}
              onBlur={() => setIsComposing(false)}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={(e) => {
                setIsComposing(false);
                const nextPos = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
                setCursorPos((prev) => (prev === nextPos ? prev : nextPos));
              }}
              onChange={(e) => {
                onChangeText(e.target.value);
                const nextPos = e.currentTarget.selectionStart ?? e.target.value.length;
                setCursorPos((prev) => (prev === nextPos ? prev : nextPos));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (canSubmit) void onSubmit(e);
                }
              }}
              sharedTextClassName={`text-[14.5px] leading-[1.48] ${text.length > 0 ? 'pr-6' : ''}`}
              textareaClassName="resize-none focus:outline-none"
            />

            {text.length > 0 && onClearText && (
              <button
                type="button"
                data-testid="composer-clear-text-btn"
                aria-label="清空输入内容"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onClearText();
                  setCursorPos(0);
                  if (!emojiOpen) focusInputAt(0);
                }}
                className="absolute right-2.5 top-2 w-5 h-5 rounded-full bg-[#D1D5DB]/85 hover:bg-[#9CA3AF] active:scale-90 text-white flex items-center justify-center transition-colors"
              >
                <X className="w-3 h-3 stroke-[2.5]" aria-hidden="true" />
              </button>
            )}

            {/* 附图/表情缩略图内嵌于灰色输入容器底部（含 GIF 角标） */}
            <InboxImagePreviewStrip
              images={images}
              uploadingCount={uploadingImageCount}
              disabled={submitting}
              onRemove={onRemoveImage}
            />
          </div>

          {/* 图 1 底部无边框裸图标工具栏 + 右侧虎扑红圆角矩形「发布」按钮 */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-3 min-w-0">
              {toolbarLeftExtra}

              {/* 山峰画框裸图标（无文字、无边框） */}
              <button
                type="button"
                data-testid="composer-image-icon-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onTriggerImagePick}
                disabled={submitting || !canAttachMore}
                aria-label="添加图片或动图"
                className={`relative p-1 transition-colors active:scale-90 disabled:opacity-35 ${
                  images.length > 0 ? 'text-[#C60100]' : 'text-[#4B5563] hover:text-[#141518]'
                }`}
              >
                <HupuLandscapeImageIcon className="w-[22px] h-[22px]" />
                {images.length > 0 && (
                  <span className="absolute -right-1 -top-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#C60100] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {images.length}
                  </span>
                )}
              </button>

              {/* 笑脸 ↔ 键盘 切换裸图标 */}
              <button
                type="button"
                data-testid="composer-emoji-toggle-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleToggleEmojiPanel}
                aria-label={emojiOpen ? '切换回键盘' : '打开表情面板'}
                aria-pressed={emojiOpen}
                className={`p-1 transition-colors active:scale-90 ${
                  emojiOpen ? 'text-[#C60100]' : 'text-[#4B5563] hover:text-[#141518]'
                }`}
              >
                {emojiOpen ? (
                  <KeyboardSwitchIcon className="w-[22px] h-[22px]" />
                ) : (
                  <EmojiFaceIcon className="w-[22px] h-[22px]" />
                )}
              </button>

              {/* 匿名眼睛裸图标（仅点开抽屉时展示） */}
              <button
                type="button"
                role="switch"
                data-testid="composer-anonymous-toggle-btn"
                aria-checked={anonymous}
                aria-label={anonymous ? '已开启匿名' : '开启匿名'}
                title={anonymous ? '当前匿名发送（点击取消）' : '点击切换匿名发送'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={onToggleAnonymous}
                className={`p-1 inline-flex items-center gap-0.5 transition-colors active:scale-90 ${
                  anonymous ? 'text-[#C60100]' : 'text-[#4B5563] hover:text-[#141518]'
                }`}
              >
                {anonymous ? (
                  <EyeOff className="w-[21px] h-[21px]" strokeWidth={1.85} />
                ) : (
                  <Eye className="w-[21px] h-[21px]" strokeWidth={1.85} />
                )}
              </button>

              {text.length > 0 && (
                <span className="text-[11px] text-[#9CA3AF] tabular-nums">
                  {text.length}/{maxLength}
                </span>
              )}
            </div>

            <button
              type="submit"
              data-testid="composer-submit-btn"
              onMouseDown={(e) => e.preventDefault()}
              disabled={!canSubmit}
              className="h-8 px-4 rounded-lg bg-[#C60100] hover:bg-[#A60100] active:scale-95 disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF] text-white text-[13px] font-semibold shrink-0 transition-colors"
            >
              {submitting ? '发布中' : uploadingImageCount > 0 ? '传图中' : submitLabel}
            </button>
          </div>
        </div>

        {/* 底部三栏纯图标表情柜（等高接管系统键盘 + 丝滑高度过渡） */}
        <EmojiStickerDrawer
          open={bridge.drawerMounted}
          renderedHeightPx={bridge.renderedDrawerHeightPx}
          targetHeightPx={bridge.targetDrawerHeightPx}
          animateHeight={bridge.animateDrawerHeight}
          initialTab={initialEmojiTab}
          isAuthenticated={isAuthenticated}
          canAttachSticker={canAttachMore}
          canBackspace={text.length > 0}
          onPickEmoji={handlePickDefaultEmoji}
          onBackspace={handleBackspaceEmoji}
          onSelectSticker={handlePickSticker}
          onRequireAuth={onRequireAuth}
          onToast={onToast}
        />
      </form>
    </BottomSheetModal>
  );
};
