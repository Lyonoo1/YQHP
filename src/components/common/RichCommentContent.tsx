import React, { useMemo } from 'react';
import {
  parseRichTextTokens,
  type MentionCandidate,
} from '../../shared/mentionRules';
import { HupuEmojiSvg } from '../emoji/HupuEmojiSvg';

interface RichCommentContentProps {
  text: string;
  candidates?: ReadonlyArray<Pick<MentionCandidate, 'id' | 'nickname'>>;
  dark?: boolean;
  emojiSize?: number;
  className?: string;
  onMentionClick?: (userId: string, nickname: string) => void;
}

/**
 * 统一富文本渲染器：
 * - `@球友` -> 微信蓝可点击高亮（浅底 `#576B95` / 深底视频贴 `#8BA8D6`），点击阻止冒泡直达个人页；
 * - `[狗头]` 等默认表情标记 -> 行内高清矢量虎扑小黄脸。
 */
export const RichCommentContent: React.FC<RichCommentContentProps> = ({
  text,
  candidates,
  dark = false,
  emojiSize = 19,
  className = '',
  onMentionClick,
}) => {
  const tokens = useMemo(
    () => parseRichTextTokens(text, candidates),
    [text, candidates],
  );

  if (!text) return null;

  const mentionColorClass = dark
    ? 'text-[#8BA8D6] hover:text-[#A6BEE4]'
    : 'text-[#576B95] hover:text-[#485B80]';

  return (
    <span className={className}>
      {tokens.map((tok, idx) => {
        if (tok.type === 'text') {
          return <React.Fragment key={idx}>{tok.value}</React.Fragment>;
        }
        if (tok.type === 'emoji') {
          return (
            <HupuEmojiSvg
              key={`${tok.id}-${idx}`}
              id={tok.id}
              size={emojiSize}
              className="mx-[1px]"
            />
          );
        }
        if (tok.userId && onMentionClick) {
          return (
            <button
              key={`mention-${tok.userId}-${idx}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onMentionClick(tok.userId!, tok.nickname);
              }}
              className={`inline font-medium ${mentionColorClass} active:opacity-75 transition-opacity cursor-pointer`}
            >
              {tok.text}
            </button>
          );
        }
        return (
          <span key={`mention-txt-${idx}`} className={`font-medium ${mentionColorClass}`}>
            {tok.text}
          </span>
        );
      })}
    </span>
  );
};
