import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { api } from '../../../lib/api';
import { usePageView } from '../../../lib/track';
import type {
  AiBannedPhrasesResponse,
  AiCommentAssistMetrics,
  AiLeaderboardDigestAdminStatus,
} from '../../../shared/types';
import { ListRow, ListSection } from '../../ios';
import { formatTimeShort, useAiAdminContext } from './useAiAdmin';

export const AiQualityPage: React.FC = () => {
  usePageView('admin_ai_quality');
  const { notify } = useAiAdminContext();

  const [digestStatus, setDigestStatus] = useState<AiLeaderboardDigestAdminStatus | null>(null);
  const [digestLoading, setDigestLoading] = useState(true);
  const [digestBusy, setDigestBusy] = useState<'takedown' | 'refresh' | null>(null);

  const [bannedState, setBannedState] = useState<AiBannedPhrasesResponse | null>(null);
  const [bannedLoading, setBannedLoading] = useState(true);
  const [bannedBusy, setBannedBusy] = useState(false);
  const [newPhrase, setNewPhrase] = useState('');

  const [assistMetrics, setAssistMetrics] = useState<AiCommentAssistMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setDigestLoading(true);
    setBannedLoading(true);
    setMetricsLoading(true);
    await Promise.all([
      api
        .adminGetLeaderboardDigest()
        .then((res) => setDigestStatus(res))
        .catch((err) => notify(err instanceof Error ? err.message : '读取周榜锐评状态失败'))
        .finally(() => setDigestLoading(false)),
      api
        .adminGetBannedPhrases()
        .then((res) => setBannedState(res))
        .catch((err) => notify(err instanceof Error ? err.message : '读取禁用词表失败'))
        .finally(() => setBannedLoading(false)),
      api
        .adminGetCommentAssistMetrics()
        .then((res) => setAssistMetrics(res))
        .catch((err) => notify(err instanceof Error ? err.message : '读取帮写质量指标失败'))
        .finally(() => setMetricsLoading(false)),
    ]);
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleTakedownDigest = async () => {
    if (digestBusy) return;
    setDigestBusy('takedown');
    try {
      const next = await api.adminTakedownLeaderboardDigest();
      setDigestStatus(next);
      notify('已下架本周 AI 园区锐评，前端榜单卡片已立即隐藏');
    } catch (err) {
      notify(err instanceof Error ? err.message : '下架锐评失败');
    } finally {
      setDigestBusy(null);
    }
  };

  const handleRefreshDigest = async () => {
    if (digestBusy) return;
    setDigestBusy('refresh');
    try {
      const res = await api.refreshLeaderboardDigest();
      if (res.status) {
        setDigestStatus(res.status);
      } else {
        const latest = await api.adminGetLeaderboardDigest();
        setDigestStatus(latest);
      }
      notify('已重新生成本周 AI 园区锐评并通过事实校验');
    } catch (err) {
      notify(err instanceof Error ? err.message : '重新生成锐评失败');
      api
        .adminGetLeaderboardDigest()
        .then((latest) => setDigestStatus(latest))
        .catch(() => {});
    } finally {
      setDigestBusy(null);
    }
  };

  const handleAddPhrase = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPhrase.trim();
    if (!clean || bannedBusy) return;
    setBannedBusy(true);
    try {
      const next = await api.adminUpdateBannedPhrases({ action: 'add', phrase: clean });
      setBannedState(next);
      setNewPhrase('');
      notify(`已添加禁用词「${clean}」`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '添加禁用词失败');
    } finally {
      setBannedBusy(false);
    }
  };

  const handleRemovePhrase = async (phrase: string) => {
    if (bannedBusy) return;
    setBannedBusy(true);
    try {
      const next = await api.adminUpdateBannedPhrases({ action: 'remove', phrase });
      setBannedState(next);
      notify(`已移除禁用词「${phrase}」`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '移除禁用词失败');
    } finally {
      setBannedBusy(false);
    }
  };

  const handleResetPhrases = async () => {
    if (bannedBusy) return;
    setBannedBusy(true);
    try {
      const next = await api.adminUpdateBannedPhrases({ action: 'reset' });
      setBannedState(next);
      notify('已恢复默认禁用词表');
    } catch (err) {
      notify(err instanceof Error ? err.message : '恢复默认禁用词失败');
    } finally {
      setBannedBusy(false);
    }
  };

  const digestBadge = (() => {
    if (digestLoading && !digestStatus) return '读取中…';
    if (!digestStatus) return '读取失败';
    if (digestStatus.takenDown) {
      return (
        <span className="inline-flex items-center gap-1.5 text-[var(--ios-red)] font-medium">
          <span className="w-2 h-2 rounded-full bg-[var(--ios-red)]" aria-hidden="true" />
          已下架
        </span>
      );
    }
    if (digestStatus.hasDigest) {
      return (
        <span className="inline-flex items-center gap-1.5 text-[#1A7431] font-medium">
          <span className="w-2 h-2 rounded-full bg-[var(--ios-green)]" aria-hidden="true" />
          展示中
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-[var(--ios-label2)]">
        <span className="w-2 h-2 rounded-full bg-[var(--ios-gray)]" aria-hidden="true" />
        待生成
      </span>
    );
  })();

  return (
    <div className="pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] tabular-nums">
      {/* 1. 周榜「AI 园区锐评」管控 */}
      <ListSection
        header="周榜「AI 园区锐评」管控"
        footer="开启事实锁与调侃边界校验：所有数字、昵称、引用必须来自本周真实数据，自动过滤自黑评论与禁用梗词。异常时可一键下架或重生成。"
      >
        <ListRow
          title="当周状态"
          value={digestBadge}
          subtitle={
            digestStatus
              ? [
                  `周期 ${digestStatus.weekKey}`,
                  digestStatus.takenDown && digestStatus.takenDownAt
                    ? `下架于 ${formatTimeShort(digestStatus.takenDownAt)}`
                    : digestStatus.updatedAt
                      ? `更新于 ${formatTimeShort(digestStatus.updatedAt)}`
                      : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined
          }
        />

        {digestStatus?.digest && !digestStatus.takenDown ? (
          <div className="px-4 py-3 bg-[var(--ios-card)] border-t border-black/[0.06] space-y-2">
            <p className="text-[14px] font-semibold text-[var(--ios-label)] leading-snug">
              {digestStatus.digest.headline}
            </p>
            <p className="text-[13px] text-[var(--ios-label2)] leading-relaxed">
              {digestStatus.digest.summary}
            </p>
            {digestStatus.digest.highlights.length > 0 ? (
              <div className="space-y-1 pt-1">
                {digestStatus.digest.highlights.map((h, i) => (
                  <p
                    key={`${h.badge}-${i}`}
                    className="text-[12px] text-[var(--ios-label2)] leading-snug"
                  >
                    <span className="font-semibold text-[var(--ios-label)]">
                      {`【${h.badge}${h.playerNickname ? `·${h.playerNickname}` : ''}】`}
                    </span>
                    {h.text}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {digestStatus?.lastError ? (
          <ListRow
            title="最近校验/生成异常"
            subtitle={<span className="text-[var(--ios-red)]">{digestStatus.lastError}</span>}
          />
        ) : null}

        <ListRow
          title={
            digestBusy === 'refresh' ? (
              <span className="inline-flex items-center justify-center gap-1.5">
                <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>重新生成中…</span>
              </span>
            ) : (
              '一键重新生成当周锐评'
            )
          }
          accent
          center
          disabled={digestBusy !== null || !digestStatus?.configured}
          onClick={() => void handleRefreshDigest()}
        />

        <ListRow
          title={
            digestBusy === 'takedown' ? (
              '下架中…'
            ) : (
              <span className="inline-flex items-center justify-center gap-1.5 text-[var(--ios-red)]">
                <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>一键下架当周锐评</span>
              </span>
            )
          }
          center
          disabled={digestBusy !== null || Boolean(digestStatus?.takenDown)}
          onClick={() => void handleTakedownDigest()}
        />
      </ListSection>

      {/* 2. 全局禁用词表 */}
      <ListSection
        header={`全局禁用词表（${bannedState?.phrases.length ?? 0}）`}
        footer="统一作用于 AI 帮写、每日热词库与周榜锐评：命中禁用词的候选将被直接丢弃，不套用硬编码模板替代。增删后立即清空帮写缓存生效。"
      >
        <div className="px-4 py-3.5 bg-[var(--ios-card)] space-y-3">
          <form onSubmit={(e) => void handleAddPhrase(e)} className="flex items-center gap-2">
            <input
              type="text"
              value={newPhrase}
              onChange={(e) => setNewPhrase(e.target.value)}
              maxLength={24}
              placeholder="输入要拦截的万能梗词（2~24字）"
              data-testid="admin-banned-phrase-input"
              className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[var(--ios-fill-secondary)] text-[14px] text-[var(--ios-label)] placeholder:text-[var(--ios-label3)] outline-none focus:ring-2 focus:ring-[var(--ios-blue)]/30"
            />
            <button
              type="submit"
              disabled={bannedBusy || newPhrase.trim().length < 2}
              data-testid="admin-banned-phrase-add"
              className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[var(--ios-blue)] text-white text-[13px] font-medium disabled:opacity-40 cursor-pointer shrink-0 active:opacity-75 transition-opacity"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>添加</span>
            </button>
          </form>

          {bannedLoading && !bannedState ? (
            <p className="text-[13px] text-[var(--ios-label3)]">读取禁用词表中…</p>
          ) : bannedState && bannedState.phrases.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" data-testid="admin-banned-phrases-list">
              {bannedState.phrases.map((phrase) => (
                <span
                  key={phrase}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[12px] font-medium bg-[#FF3B30]/10 text-[#C60100]"
                >
                  <span>{phrase}</span>
                  <button
                    type="button"
                    disabled={bannedBusy}
                    onClick={() => void handleRemovePhrase(phrase)}
                    aria-label={`移除禁用词 ${phrase}`}
                    className="p-0.5 -mr-0.5 rounded hover:bg-black/10 active:opacity-50 disabled:opacity-40 cursor-pointer"
                  >
                    <X className="w-3 h-3" strokeWidth={2.4} aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-[var(--ios-label3)]">当前暂无禁用词</p>
          )}
        </div>

        <ListRow
          title={
            <span className="inline-flex items-center justify-center gap-1.5 text-[var(--ios-blue)]">
              <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>恢复默认禁用词表</span>
            </span>
          }
          center
          disabled={bannedBusy}
          onClick={() => void handleResetPhrases()}
        />
      </ListSection>

      {/* 3. AI 帮写筛选质量监控 */}
      <ListSection
        header="AI 帮写筛选监控（本次进程运行以来）"
        footer="帮写采用「一次生成 8 条候选 -> 服务端筛 ≤3 条 -> 失败重试 1 次、不用写死模板兜底」策略，可观察拦截量与不足 3 条比例。"
      >
        {metricsLoading && !assistMetrics ? (
          <ListRow title="加载指标中…" />
        ) : assistMetrics ? (
          <>
            <ListRow
              title="请求与缓存"
              value={`${assistMetrics.totalRequests} 次`}
              subtitle={`缓存命中 ${assistMetrics.cacheHits} · 模型调用 ${assistMetrics.llmCalls} · 自动重试 ${assistMetrics.retryCalls}`}
            />
            <ListRow
              title="过滤与拦截"
              value={`丢弃 ${assistMetrics.bannedDroppedCount + assistMetrics.similarityDroppedCount} 条`}
              subtitle={`禁用词拦截 ${assistMetrics.bannedDroppedCount} · 雷同去重 ${assistMetrics.similarityDroppedCount}`}
            />
            <ListRow
              title="异常与少给统计"
              value={`失败 ${assistMetrics.failedCalls} 次`}
              subtitle={`筛后不足 3 条返回 ${assistMetrics.underThreeCount} 次（不凑数）`}
            />
          </>
        ) : (
          <ListRow title="暂无指标数据" />
        )}
        <ListRow
          title="刷新监控数据"
          accent
          center
          onClick={() => void loadAll()}
        />
      </ListSection>
    </div>
  );
};
