import React, { useMemo } from 'react';
import {
  filterMentionCandidates,
  type MentionCandidate,
} from '../../shared/mentionRules';
import { PlayerAvatar } from '../PlayerAvatar';

interface MentionAutocompleteListProps {
  query: string | null;
  candidates: ReadonlyArray<MentionCandidate>;
  onSelect: (candidate: MentionCandidate) => void;
  maxItems?: number;
  className?: string;
}

/**
 * 输入 `@` 时展开的轻量球友候选条（头像 + 昵称 + #球衣号）。
 * 使用 onMouseDown preventDefault 保持 textarea 焦点不丢失。
 */
export const MentionAutocompleteList: React.FC<MentionAutocompleteListProps> = ({
  query,
  candidates,
  onSelect,
  maxItems = 12,
  className = '',
}) => {
  const matched = useMemo(() => {
    if (query === null) return [];
    return filterMentionCandidates(candidates, query, maxItems);
  }, [query, candidates, maxItems]);

  if (query === null) return null;

  return (
    <div
      data-testid="mention-autocomplete-list"
      className={`rounded-xl bg-white border border-black/[0.08] shadow-[0_6px_20px_rgba(15,23,42,0.1)] overflow-hidden ${className}`}
    >
      <div className="px-2.5 py-1.5 bg-[#F8F9FB] border-b border-black/[0.05] flex items-center justify-between text-[11px] text-[#6B7280]">
        <span>选择要 @ 的球友{query ? `（${query}）` : ''}</span>
        <span className="tabular-nums text-[#9CA3AF]">{matched.length} 人</span>
      </div>
      {matched.length === 0 ? (
        <div className="px-3 py-2.5 text-[12px] text-[#9CA3AF]">没有匹配的球友</div>
      ) : (
        <div className="max-h-[156px] overflow-y-auto app-scroll divide-y divide-black/[0.04]">
          {matched.map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`mention-option-${item.id}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSelect(item)}
              className="w-full px-2.5 py-2 flex items-center gap-2 text-left hover:bg-[#F5F6F8] active:bg-[#ECEEF2] transition-colors"
            >
              <PlayerAvatar
                nickname={item.nickname}
                jerseyNumber={item.jerseyNumber ?? ''}
                avatarBg={item.avatarBg}
                avatarPreset={item.avatarPreset}
                role={item.role}
                size="xs"
                shape="circle"
              />
              <span className="text-[13px] font-medium text-[#141518] truncate flex-1 min-w-0">
                {item.nickname}
              </span>
              {item.jerseyNumber && item.jerseyNumber !== '--' && (
                <span className="text-[11px] text-[#8E8E93] tabular-nums shrink-0">
                  #{item.jerseyNumber}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
