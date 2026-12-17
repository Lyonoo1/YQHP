export const MAX_PLAYER_NAV_DEPTH = 8;

let stackKeySeq = 0;

function createStackKey(playerId: string): string {
  stackKeySeq += 1;
  return `pnav_${stackKeySeq}_${playerId}`;
}

export interface PlayerNavFocusTarget {
  commentId?: string;
  replyId?: string;
  seq: number;
}

export interface PlayerNavEntry {
  playerId: string;
  /** 栈帧唯一标识（用于真栈式多帧保活渲染的 React key） */
  stackKey?: string;
  focusTarget?: PlayerNavFocusTarget | null;
  /** 若从 UserActivityModal 跳入该球员页，返回时自动恢复该用户的个人动态弹窗 */
  returnToActivityUserId?: string | null;
}

export function getPlayerNavFrameKey(entry: PlayerNavEntry, fallbackIndex: number): string {
  return entry.stackKey || `pnav_fallback_${fallbackIndex}_${entry.playerId}`;
}

export interface PlayerBackLabelContext {
  highlightPostOpen: boolean;
  notificationsOpen: boolean;
  summaryDigestOpen: boolean;
}

/**
 * 压入新的球员详情页栈帧：
 * - 若栈顶已是同一球员，则不重复堆叠，仅按需更新焦点评论或恢复标记；
 * - 否则追加到栈顶（附带唯一 stackKey），超出安全深度时裁剪最旧栈帧，确保返回时严格按 LIFO 顺序回到上一来源页。
 */
export function pushPlayerNav(
  stack: ReadonlyArray<PlayerNavEntry>,
  entry: PlayerNavEntry,
): PlayerNavEntry[] {
  if (!entry.playerId) return [...stack];
  const top = stack[stack.length - 1];
  if (top && top.playerId === entry.playerId) {
    const nextTop: PlayerNavEntry = {
      playerId: top.playerId,
      stackKey: top.stackKey ?? entry.stackKey ?? createStackKey(top.playerId),
      focusTarget: entry.focusTarget !== undefined ? entry.focusTarget : top.focusTarget ?? null,
      returnToActivityUserId:
        entry.returnToActivityUserId !== undefined
          ? entry.returnToActivityUserId
          : top.returnToActivityUserId ?? null,
    };
    return [...stack.slice(0, -1), nextTop];
  }
  const nextEntry: PlayerNavEntry = {
    ...entry,
    stackKey: entry.stackKey ?? createStackKey(entry.playerId),
  };
  const next = [...stack, nextEntry];
  if (next.length > MAX_PLAYER_NAV_DEPTH) {
    return next.slice(next.length - MAX_PLAYER_NAV_DEPTH);
  }
  return next;
}

/**
 * 弹出栈顶球员详情页栈帧。
 */
export function popPlayerNav(
  stack: ReadonlyArray<PlayerNavEntry>,
): { nextStack: PlayerNavEntry[]; popped: PlayerNavEntry | null } {
  if (stack.length === 0) {
    return { nextStack: [], popped: null };
  }
  return {
    nextStack: stack.slice(0, -1),
    popped: stack[stack.length - 1],
  };
}

/**
 * 清除栈顶的评论聚焦目标（聚焦滚动完成后调用）。
 */
export function clearTopPlayerNavFocus(
  stack: ReadonlyArray<PlayerNavEntry>,
): PlayerNavEntry[] {
  if (stack.length === 0) return [];
  const top = stack[stack.length - 1];
  if (!top.focusTarget) return [...stack];
  return [...stack.slice(0, -1), { ...top, focusTarget: null }];
}

/**
 * 数据刷新后剔除已不存在的球员栈帧，并合并可能相邻的重复栈帧。
 */
export function prunePlayerNav(
  stack: ReadonlyArray<PlayerNavEntry>,
  validPlayerIds: ReadonlySet<string>,
): PlayerNavEntry[] {
  const filtered: PlayerNavEntry[] = [];
  for (const entry of stack) {
    if (!validPlayerIds.has(entry.playerId)) continue;
    const prev = filtered[filtered.length - 1];
    if (prev && prev.playerId === entry.playerId) continue;
    filtered.push(entry);
  }
  return filtered;
}

/**
 * 计算当前球员详情页左上角返回按钮的无障碍文案。
 */
export function resolvePlayerBackLabel(
  stack: ReadonlyArray<PlayerNavEntry>,
  ctx: PlayerBackLabelContext,
): string {
  const top = stack[stack.length - 1];
  if (top?.returnToActivityUserId) return '返回个人动态';
  if (stack.length > 1) return '返回上一位球友';
  if (ctx.highlightPostOpen) return '返回当前帖子';
  if (ctx.summaryDigestOpen) return '返回园区早报';
  if (ctx.notificationsOpen) return '返回消息提醒';
  return '返回球员列表';
}
