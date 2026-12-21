import React, {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  composerDomNeedsSync,
  getComposerSelectionOffsets,
  normalizeComposerText,
  renderComposerDom,
  serializeComposerNode,
  setComposerSelectionOffsets,
  truncateTextPreservingEmoji,
} from '../../lib/richComposerDom';
import { insertTextAtCursor } from '../../shared/hupuEmojiCatalog';
import type { MentionCandidate } from '../../shared/mentionRules';
import { getHupuEmojiSrc } from '../emoji/HupuEmojiSvg';

export interface RichTextComposerHandle {
  focusAt: (start?: number, end?: number) => void;
  blur: () => void;
  getSelection: () => { start: number; end: number };
  setSelection: (start: number, end?: number) => void;
  replaceWithValue: (nextValue: string, nextCursor: number) => void;
}

export interface RichTextComposerInputProps {
  value: string;
  candidates?: ReadonlyArray<Pick<MentionCandidate, 'id' | 'nickname'>>;
  maxLength?: number;
  ariaLabel?: string;
  overlayPlaceholder?: string;
  overlayPlaceholderClassName?: string;
  sharedTextClassName?: string;
  editorClassName?: string;
  containerClassName?: string;
  baseTextColorClass?: string;
  mentionColorClass?: string;
  emojiSize?: number;
  isComposing?: boolean;
  handleRef?: React.MutableRefObject<RichTextComposerHandle | null>;
  onValueChange: (nextValue: string, nextCursor: number) => void;
  onCursorChange?: (cursor: number, selectionEnd: number) => void;
  onCompositionStart?: (startOffset: number) => void;
  onCompositionEnd?: (nextValue: string, nextCursor: number) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onEnterSubmit?: () => void;
}

/**
 * 零依赖命令式 `contentEditable` 富文本输入框：
 * - 行内直接渲染与表情面板同款的 3D Fluent 表情 `<img>`（带 `data-emoji-token="[狗头]"`）；
 * - 同步渲染已匹配真实 `@球友` 的微信蓝 `#576B95` 高亮（与表情同一 DOM 树，天然像素级对齐）；
 * - 对外 `value`、提交、草稿、字数与后端协议全程保持纯文本 `[狗头]`；
 * - IME 组合输入期间冻结 DOM 重建，避免打断中文拼音或光标跳动；
 * - 拦截 copy/cut 序列化回 `[狗头]` 纯文本，拦截 paste 剥离富文本并自动解析合法表情。
 */
export const RichTextComposerInput = forwardRef<HTMLDivElement, RichTextComposerInputProps>(
  (
    {
      value,
      candidates = [],
      maxLength,
      ariaLabel,
      overlayPlaceholder,
      overlayPlaceholderClassName = 'text-[#9CA3AF]',
      sharedTextClassName = 'text-[14.5px] leading-[1.48]',
      editorClassName = 'min-h-[46px] max-h-[96px] overflow-y-auto focus:outline-none',
      containerClassName = '',
      baseTextColorClass = 'text-[#141518]',
      mentionColorClass = 'text-[#576B95]',
      emojiSize = 19,
      isComposing = false,
      handleRef,
      onValueChange,
      onCursorChange,
      onCompositionStart,
      onCompositionEnd,
      onFocus,
      onBlur,
      onEnterSubmit,
    },
    forwardedRef,
  ) => {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const isComposingRef = useRef(false);
    const lastDomValueRef = useRef<string | null>(null);
    const lastSelectionRef = useRef<{ start: number; end: number }>({
      start: value.length,
      end: value.length,
    });
    const pendingCursorRef = useRef<number | null>(null);
    const valueRef = useRef(value);
    valueRef.current = value;
    const candidatesRef = useRef(candidates);
    candidatesRef.current = candidates;
    const maxLengthRef = useRef(maxLength);
    maxLengthRef.current = maxLength;

    const assignRef = useCallback(
      (node: HTMLDivElement | null) => {
        editorRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const applyDomRender = useCallback(
      (nextValue: string, restoreCursor?: { start: number; end: number } | null) => {
        const el = editorRef.current;
        if (!el) return;
        renderComposerDom(el, nextValue, candidatesRef.current, {
          mentionColorClass,
          emojiSize,
          getEmojiSrc: getHupuEmojiSrc,
        });
        lastDomValueRef.current = nextValue;
        // 仅在输入框已聚焦时才写入 Selection，防止 iOS Safari 在表情柜打开时误拉起系统键盘
        if (restoreCursor && document.activeElement === el) {
          setComposerSelectionOffsets(el, restoreCursor.start, restoreCursor.end);
        }
      },
      [emojiSize, mentionColorClass],
    );

    const commitEditedValue = useCallback(
      (nextValue: string, nextCursor: number, forceRender = false) => {
        const el = editorRef.current;
        const safeCursor = Math.max(0, Math.min(nextValue.length, nextCursor));
        lastSelectionRef.current = { start: safeCursor, end: safeCursor };
        if (el && !isComposingRef.current) {
          const needsSync = forceRender || composerDomNeedsSync(el, nextValue, candidatesRef.current);
          if (needsSync) {
            applyDomRender(nextValue, { start: safeCursor, end: safeCursor });
          } else {
            lastDomValueRef.current = nextValue;
          }
        } else {
          lastDomValueRef.current = nextValue;
        }
        onValueChange(nextValue, safeCursor);
      },
      [applyDomRender, onValueChange],
    );

    // 同步外部受控值变化（例如清空、点选表情、回填热词、AI 帮写、候选人列表加载完成）
    useLayoutEffect(() => {
      const el = editorRef.current;
      if (!el || isComposingRef.current) return;

      const valueChanged = value !== lastDomValueRef.current;
      const shouldSync = valueChanged || composerDomNeedsSync(el, value, candidates);
      if (!shouldSync) return;

      let cursorToRestore: { start: number; end: number } | null = null;
      if (pendingCursorRef.current !== null) {
        const c = Math.max(0, Math.min(value.length, pendingCursorRef.current));
        cursorToRestore = { start: c, end: c };
        lastSelectionRef.current = cursorToRestore;
        pendingCursorRef.current = null;
      } else if (document.activeElement === el) {
        const live = getComposerSelectionOffsets(el) ?? lastSelectionRef.current;
        const lo = Math.max(0, Math.min(value.length, live.start));
        const hi = Math.max(0, Math.min(value.length, live.end));
        cursorToRestore = { start: lo, end: hi };
        lastSelectionRef.current = cursorToRestore;
      } else if (valueChanged) {
        const clamped = Math.max(0, Math.min(value.length, lastSelectionRef.current.end));
        lastSelectionRef.current = { start: clamped, end: clamped };
      }

      applyDomRender(value, cursorToRestore);
    }, [value, candidates, applyDomRender]);

    // 监听光标移动（方向键、点击文字/表情两侧），确保 `@` 联想与表情插入点精确同步
    useEffect(() => {
      const handleSelectionChange = () => {
        const el = editorRef.current;
        if (!el || document.activeElement !== el || isComposingRef.current) return;
        const offsets = getComposerSelectionOffsets(el);
        if (!offsets) return;
        if (
          offsets.start !== lastSelectionRef.current.start ||
          offsets.end !== lastSelectionRef.current.end
        ) {
          lastSelectionRef.current = offsets;
          onCursorChange?.(offsets.start, offsets.end);
        }
      };
      document.addEventListener('selectionchange', handleSelectionChange);
      return () => document.removeEventListener('selectionchange', handleSelectionChange);
    }, [onCursorChange]);

    // 暴露命令式句柄给 UnifiedCommentComposerSheet
    useEffect(() => {
      if (!handleRef) return;
      handleRef.current = {
        focusAt: (start, end) => {
          const el = editorRef.current;
          if (!el) return;
          el.focus();
          const len = valueRef.current.length;
          const lo = typeof start === 'number' ? Math.max(0, Math.min(len, start)) : len;
          const hi = typeof end === 'number' ? Math.max(0, Math.min(len, end)) : lo;
          lastSelectionRef.current = { start: lo, end: hi };
          setComposerSelectionOffsets(el, lo, hi);
          onCursorChange?.(lo, hi);
        },
        blur: () => {
          editorRef.current?.blur();
        },
        getSelection: () => {
          const el = editorRef.current;
          if (el && document.activeElement === el) {
            const live = getComposerSelectionOffsets(el);
            if (live) {
              lastSelectionRef.current = live;
              return live;
            }
          }
          const len = valueRef.current.length;
          return {
            start: Math.max(0, Math.min(len, lastSelectionRef.current.start)),
            end: Math.max(0, Math.min(len, lastSelectionRef.current.end)),
          };
        },
        setSelection: (start, end) => {
          const el = editorRef.current;
          const len = valueRef.current.length;
          const lo = Math.max(0, Math.min(len, start));
          const hi = typeof end === 'number' ? Math.max(0, Math.min(len, end)) : lo;
          lastSelectionRef.current = { start: lo, end: hi };
          pendingCursorRef.current = hi;
          if (el && document.activeElement === el) {
            setComposerSelectionOffsets(el, lo, hi);
            pendingCursorRef.current = null;
          }
        },
        replaceWithValue: (nextValue, nextCursor) => {
          const clamped = Math.max(0, Math.min(nextValue.length, nextCursor));
          pendingCursorRef.current = clamped;
          commitEditedValue(nextValue, clamped, true);
        },
      };
      return () => {
        if (handleRef) handleRef.current = null;
      };
    }, [handleRef, commitEditedValue, onCursorChange]);

    const handleBeforeInput = (e: React.FormEvent<HTMLDivElement>) => {
      const limit = maxLengthRef.current;
      if (typeof limit !== 'number' || limit <= 0 || isComposingRef.current) return;
      const native = e.nativeEvent as InputEvent;
      if (
        native.inputType !== 'insertText' &&
        native.inputType !== 'insertLineBreak' &&
        native.inputType !== 'insertParagraph'
      ) {
        return;
      }
      const el = editorRef.current;
      if (!el) return;
      const sel = getComposerSelectionOffsets(el);
      const selectedLen = sel ? sel.end - sel.start : 0;
      const currentLen = serializeComposerNode(el).length;
      if (selectedLen === 0 && currentLen >= limit) {
        e.preventDefault();
      }
    };

    const handleInput = () => {
      const el = editorRef.current;
      if (!el) return;
      const raw = serializeComposerNode(el);
      const liveSel = getComposerSelectionOffsets(el) ?? { start: raw.length, end: raw.length };

      if (isComposingRef.current) {
        lastSelectionRef.current = liveSel;
        lastDomValueRef.current = raw;
        onValueChange(raw, liveSel.start);
        return;
      }

      const limit = maxLengthRef.current;
      if (typeof limit === 'number' && limit > 0 && raw.length > limit) {
        const truncated = truncateTextPreservingEmoji(raw, limit);
        const clampedCursor = Math.min(liveSel.start, truncated.length);
        commitEditedValue(truncated, clampedCursor, true);
        return;
      }

      commitEditedValue(raw, liveSel.start, false);
    };

    const handleCompositionStart = () => {
      const el = editorRef.current;
      isComposingRef.current = true;
      const startOffset = el
        ? (getComposerSelectionOffsets(el)?.start ?? serializeComposerNode(el).length)
        : valueRef.current.length;
      lastSelectionRef.current = { start: startOffset, end: startOffset };
      onCompositionStart?.(startOffset);
    };

    const handleCompositionEnd = () => {
      isComposingRef.current = false;
      const el = editorRef.current;
      if (!el) {
        onCompositionEnd?.(valueRef.current, lastSelectionRef.current.start);
        return;
      }
      // 某些 WebKit 版本会在 compositionend 后下一帧完成最后一次 text node 写入
      const raw = serializeComposerNode(el);
      const liveSel = getComposerSelectionOffsets(el) ?? { start: raw.length, end: raw.length };
      const limit = maxLengthRef.current;
      const finalValue =
        typeof limit === 'number' && limit > 0 && raw.length > limit
          ? truncateTextPreservingEmoji(raw, limit)
          : raw;
      const finalCursor = Math.min(liveSel.start, finalValue.length);
      commitEditedValue(finalValue, finalCursor, finalValue !== raw);
      onCompositionEnd?.(finalValue, finalCursor);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Enter' && !e.nativeEvent.isComposing && !isComposingRef.current) {
        e.preventDefault();
        if (e.shiftKey) {
          const el = editorRef.current;
          const current = el ? serializeComposerNode(el) : valueRef.current;
          const sel =
            (el && getComposerSelectionOffsets(el)) ?? lastSelectionRef.current;
          const { nextValue, nextCursor } = insertTextAtCursor(
            current,
            '\n',
            sel.start,
            sel.end,
            maxLengthRef.current,
          );
          if (nextValue !== current) {
            commitEditedValue(nextValue, nextCursor, true);
          }
          return;
        }
        onEnterSubmit?.();
      }
    };

    const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      e.preventDefault();
      const el = editorRef.current;
      if (!el) return;
      const pasted = normalizeComposerText(e.clipboardData.getData('text/plain'));
      if (!pasted) return;
      const current = serializeComposerNode(el);
      const sel = getComposerSelectionOffsets(el) ?? lastSelectionRef.current;
      const lo = Math.min(sel.start, sel.end);
      const hi = Math.max(sel.start, sel.end);
      const limit = maxLengthRef.current;
      let piece = pasted;
      if (typeof limit === 'number' && limit > 0) {
        const remaining = limit - (current.length - (hi - lo));
        if (remaining <= 0) return;
        if (piece.length > remaining) {
          piece = truncateTextPreservingEmoji(piece, remaining);
        }
      }
      if (!piece) return;
      const nextValue = current.slice(0, lo) + piece + current.slice(hi);
      const nextCursor = lo + piece.length;
      commitEditedValue(nextValue, nextCursor, true);
    };

    const serializeSelectedClipboardText = (): string => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) return '';
      const range = sel.getRangeAt(0);
      if (range.collapsed || !el.contains(range.startContainer)) return '';
      return serializeComposerNode(range.cloneContents());
    };

    const handleCopy = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const text = serializeSelectedClipboardText();
      if (!text) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', text);
    };

    const handleCut = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const el = editorRef.current;
      const text = serializeSelectedClipboardText();
      if (!el || !text) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', text);
      const current = serializeComposerNode(el);
      const sel = getComposerSelectionOffsets(el) ?? lastSelectionRef.current;
      const lo = Math.min(sel.start, sel.end);
      const hi = Math.max(sel.start, sel.end);
      const nextValue = current.slice(0, lo) + current.slice(hi);
      commitEditedValue(nextValue, lo, true);
    };

    const handleBlurInternal = () => {
      isComposingRef.current = false;
      const el = editorRef.current;
      if (el) {
        const offsets = getComposerSelectionOffsets(el);
        if (offsets) {
          lastSelectionRef.current = offsets;
        }
      }
      onBlur?.();
    };

    const handleFocusInternal = () => {
      const el = editorRef.current;
      if (el) {
        const offsets = getComposerSelectionOffsets(el);
        if (offsets) {
          lastSelectionRef.current = offsets;
          onCursorChange?.(offsets.start, offsets.end);
        }
      }
      onFocus?.();
    };

    const showOverlayPlaceholder =
      Boolean(overlayPlaceholder) && value.length === 0 && !isComposing;

    return (
      <div className={`relative w-full ${containerClassName}`}>
        <div
          ref={assignRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={ariaLabel}
          aria-placeholder={overlayPlaceholder}
          enterKeyHint="send"
          data-testid="rich-text-composer-input"
          onBeforeInput={handleBeforeInput}
          onInput={handleInput}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCopy={handleCopy}
          onCut={handleCut}
          onFocus={handleFocusInternal}
          onBlur={handleBlurInternal}
          className={`relative block w-full bg-transparent whitespace-pre-wrap break-words [overflow-wrap:anywhere] [-webkit-user-select:text] [user-select:text] caret-[#141518] selection:bg-[#576B95]/20 ${sharedTextClassName} ${baseTextColorClass} ${editorClassName}`}
        />

        {showOverlayPlaceholder && (
          <span
            aria-hidden="true"
            className={`pointer-events-none select-none absolute inset-x-0 top-0 overflow-hidden whitespace-pre-wrap break-words ${sharedTextClassName} ${overlayPlaceholderClassName}`}
          >
            {overlayPlaceholder}
          </span>
        )}
      </div>
    );
  },
);

RichTextComposerInput.displayName = 'RichTextComposerInput';
