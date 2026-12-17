import React, { forwardRef, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import {
  parseMentionHighlightTokens,
  type MentionCandidate,
} from '../../shared/mentionRules';

export interface MentionHighlightTextareaProps
  extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  value: string;
  candidates?: ReadonlyArray<Pick<MentionCandidate, 'id' | 'nickname'>>;
  /**
   * 共享排版样式（字号、行高、内边距等），同时应用于底层镜像高亮层与上层 `<textarea>`，
   * 确保折行与光标像素级完全重合。
   */
  sharedTextClassName?: string;
  /** 额外仅作用于 `<textarea>` 的样式（如 `resize-none focus:outline-none`） */
  textareaClassName?: string;
  /** 外层定位容器样式 */
  containerClassName?: string;
  /** 正文基础文字色 */
  baseTextColorClass?: string;
  /** 命中的 `@球友` 高亮颜色（默认微信标准蓝 `#576B95`） */
  mentionColorClass?: string;
  /** 占位提示文案（可选，走自绘以避开透明字色对 placeholder 的干扰） */
  overlayPlaceholder?: string;
  overlayPlaceholderClassName?: string;
  isComposing?: boolean;
  onChange: React.ChangeEventHandler<HTMLTextAreaElement>;
}

/**
 * 支持 `@球友` 实时变微信蓝的通用多行输入框：
 * - 底层同步滚动镜像层仅对已匹配的真实 `@球友` 着色（不改变字重、不替换 `[表情]` 为图片），
 *   与上层透明 `<textarea>` 保持像素级完全对齐；
 * - 保留 100% 原生光标、中文 IME 输入法与滚动体验，彻底规避 `contentEditable` 移动端兼容坑。
 */
export const MentionHighlightTextarea = forwardRef<
  HTMLTextAreaElement,
  MentionHighlightTextareaProps
>(
  (
    {
      value,
      candidates = [],
      sharedTextClassName = 'text-[14.5px] leading-[1.48]',
      textareaClassName = 'resize-none focus:outline-none',
      containerClassName = '',
      baseTextColorClass = 'text-[#141518]',
      mentionColorClass = 'text-[#576B95]',
      overlayPlaceholder,
      overlayPlaceholderClassName = 'text-[#9CA3AF]',
      isComposing = false,
      onChange,
      onScroll,
      style,
      placeholder,
      ...rest
    },
    forwardedRef,
  ) => {
    const innerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const mirrorRef = useRef<HTMLDivElement | null>(null);

    const assignRef = useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerTextareaRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const tokens = useMemo(
      () => parseMentionHighlightTokens(value, candidates),
      [value, candidates],
    );

    const hasMentionHighlight = useMemo(
      () => tokens.some((tok) => tok.type === 'mention'),
      [tokens],
    );

    const syncMirrorScroll = useCallback(() => {
      const ta = innerTextareaRef.current;
      const mirror = mirrorRef.current;
      if (ta && mirror) {
        mirror.scrollTop = ta.scrollTop;
        mirror.scrollLeft = ta.scrollLeft;
      }
    }, []);

    useLayoutEffect(() => {
      syncMirrorScroll();
    }, [value, hasMentionHighlight, syncMirrorScroll]);

    const handleScroll = useCallback(
      (e: React.UIEvent<HTMLTextAreaElement>) => {
        syncMirrorScroll();
        onScroll?.(e);
      },
      [onScroll, syncMirrorScroll],
    );

    const resolvedPlaceholder = overlayPlaceholder ?? placeholder;
    const showOverlayPlaceholder = Boolean(resolvedPlaceholder) && value.length === 0 && !isComposing;

    return (
      <div className={`relative w-full ${containerClassName}`}>
        {hasMentionHighlight && (
          <div
            ref={mirrorRef}
            aria-hidden="true"
            data-testid="mention-highlight-mirror"
            className={`pointer-events-none select-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${sharedTextClassName} ${baseTextColorClass}`}
          >
            {tokens.map((tok, idx) =>
              tok.type === 'mention' ? (
                <span key={`m-${tok.userId}-${idx}`} className={mentionColorClass}>
                  {tok.text}
                </span>
              ) : (
                <React.Fragment key={`t-${idx}`}>{tok.value}</React.Fragment>
              ),
            )}
            {'\u200b'}
          </div>
        )}

        <textarea
          {...rest}
          ref={assignRef}
          value={value}
          placeholder=""
          aria-placeholder={resolvedPlaceholder}
          onChange={onChange}
          onScroll={handleScroll}
          style={
            hasMentionHighlight
              ? {
                  ...style,
                  color: 'transparent',
                  WebkitTextFillColor: 'transparent',
                  caretColor: '#141518',
                }
              : style
          }
          className={`relative block w-full bg-transparent whitespace-pre-wrap break-words [overflow-wrap:anywhere] selection:bg-[#576B95]/20 ${sharedTextClassName} ${
            hasMentionHighlight ? '' : baseTextColorClass
          } ${textareaClassName}`}
        />

        {showOverlayPlaceholder && (
          <span
            aria-hidden="true"
            className={`pointer-events-none select-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words ${sharedTextClassName} ${overlayPlaceholderClassName}`}
          >
            {resolvedPlaceholder}
          </span>
        )}
      </div>
    );
  },
);

MentionHighlightTextarea.displayName = 'MentionHighlightTextarea';
