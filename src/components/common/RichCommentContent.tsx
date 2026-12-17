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
 * - `@球友` -> 蓝色可点击高亮（浅底 `#1D4ED8` / 深底视频贴 `#60A5FA`），点击阻止冒泡直达个人页；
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
    ? 'text-[#60A5FA] hover:text-[#93C5FD]'
    : 'text-[#1D4ED8] hover:text-[#1E40AF]';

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
