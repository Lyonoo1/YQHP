import React, { memo, useMemo } from 'react';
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
  /** 固定视口高度（减少过滤过程中面板高度剧烈跳动导致的视觉闪烁） */
  stableHeight?: boolean;
  className?: string;
}

interface MentionOptionRowProps {
  item: MentionCandidate;
  onSelect: (candidate: MentionCandidate) => void;
}

const MentionOptionRow = memo<MentionOptionRowProps>(({ item, onSelect }) => (
  <button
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
));
MentionOptionRow.displayName = 'MentionOptionRow';

/**
 * 输入 `@` 时展开的轻量球友候选条（头像 + 昵称 + #球衣号）。
 * - 使用 onMouseDown preventDefault 保持 textarea 焦点不丢失；
 * - 整组件与行项均 memo 化 + 稳定列表高度，避免连续输入每打一字闪烁或抖动。
 */
export const MentionAutocompleteList = memo<MentionAutocompleteListProps>(
  ({ query, candidates, onSelect, maxItems = 12, stableHeight = false, className = '' }) => {
    const matched = useMemo(() => {
      if (query === null) return [];
      return filterMentionCandidates(candidates, query, maxItems);
    }, [query, candidates, maxItems]);

    if (query === null) return null;

    const listBoxClass = stableHeight
      ? 'h-[156px] overflow-y-auto app-scroll divide-y divide-black/[0.04]'
      : 'max-h-[156px] overflow-y-auto app-scroll divide-y divide-black/[0.04]';

    return (
      <div
        data-testid="mention-autocomplete-list"
        onMouseDown={(e) => e.preventDefault()}
        className={`rounded-xl bg-white border border-black/[0.08] shadow-[0_6px_20px_rgba(15,23,42,0.1)] overflow-hidden ${className}`}
      >
        <div className="px-2.5 py-1.5 bg-[#F8F9FB] border-b border-black/[0.05] flex items-center justify-between text-[11px] text-[#6B7280]">
          <span>选择要 @ 的球友{query ? `（${query}）` : ''}</span>
          <span className="tabular-nums text-[#9CA3AF]">{matched.length} 人</span>
        </div>
        {matched.length === 0 ? (
          <div
            className={`${
              stableHeight ? 'h-[156px] flex items-center justify-center' : 'px-3 py-2.5'
            } text-[12px] text-[#9CA3AF]`}
          >
            没有匹配的球友
          </div>
        ) : (
          <div className={listBoxClass}>
            {matched.map((item) => (
              <MentionOptionRow key={item.id} item={item} onSelect={onSelect} />
            ))}
          </div>
        )}
      </div>
    );
  },
);
MentionAutocompleteList.displayName = 'MentionAutocompleteList';
