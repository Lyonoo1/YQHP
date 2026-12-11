import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { api } from '../../../lib/api';
import type {
  AiBannedPhrasesResponse,
  AiCommentAssistMetrics,
  AiLeaderboardDigestAdminStatus,
} from '../../../shared/types';
import { BottomSheetModal } from '../../BottomSheetModal';
import { formatTimeShort, useAiAdminContext } from './useAiAdmin';

export interface AiQualitySheetProps {
  open: boolean;
  onClose: () => void;
  zIndexClass?: string;
}

export const AiQualitySheet: React.FC<AiQualitySheetProps> = ({
  open,
  onClose,
  zIndexClass = 'z-50',
}) => {
  const { notify } = useAiAdminContext();

  const [digestStatus, setDigestStatus] = useState<AiLeaderboardDigestAdminStatus | null>(null);
  const [digestLoading, setDigestLoading] = useState(false);
  const [digestBusy, setDigestBusy] = useState<'takedown' | 'refresh' | null>(null);

  const [bannedState, setBannedState] = useState<AiBannedPhrasesResponse | null>(null);
  const [bannedLoading, setBannedLoading] = useState(false);
  const [bannedBusy, setBannedBusy] = useState(false);
  const [newPhrase, setNewPhrase] = useState('');

  const [assistMetrics, setAssistMetrics] = useState<AiCommentAssistMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);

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
        .catch((err) => notify(err instanceof Error ? err.message : '读取帮写监控指标失败'))
        .finally(() => setMetricsLoading(false)),
    ]);
  }, [notify]);

  useEffect(() => {
    if (!open) return;
    void loadAll();
  }, [open, loadAll]);

  if (!open) return null;

  const handleTakedownDigest = async () => {
    if (digestBusy) return;
    setDigestBusy('takedown');
    try {
      const next = await api.adminTakedownLeaderboardDigest();
      setDigestStatus(next);
      notify('已下架本周 AI 园区锐评，榜单卡片已隐藏');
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
    if (clean.length < 2 || bannedBusy) return;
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

  const digestStatusBadge = (() => {
    if (digestLoading && !digestStatus) {
      return { text: '读取中…', pillClass: 'bg-[#F1F3F6] text-[#6B7280]', dotClass: 'bg-[#9CA3AF]' };
    }
    if (!digestStatus) {
      return { text: '读取失败', pillClass: 'bg-[#F1F3F6] text-[#6B7280]', dotClass: 'bg-[#9CA3AF]' };
    }
    if (digestStatus.takenDown) {
      return { text: '已下架', pillClass: 'bg-[#FEF2F2] text-[#C60100]', dotClass: 'bg-[#C60100]' };
    }
    if (digestStatus.hasDigest) {
      return { text: '展示中', pillClass: 'bg-emerald-50 text-emerald-700', dotClass: 'bg-[#10B981]' };
    }
    return { text: '待生成', pillClass: 'bg-[#F1F3F6] text-[#6B7280]', dotClass: 'bg-[#9CA3AF]' };
  })();

  return (
    <BottomSheetModal
      ariaLabel="内容质量与风控"
      onClose={onClose}
      zIndexClass={zIndexClass}
      panelClassName="w-full max-w-[480px] max-h-[90dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[24px] px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div
        data-sheet-drag-zone="true"
        className="flex items-center justify-between gap-3 px-1 pb-3 shrink-0"
      >
        <div className="min-w-0">
          <h2 className="text-[17px] font-bold text-[#141518] tracking-tight">内容质量与风控</h2>
          <p className="text-[12px] text-[#6B7280] mt-0.5 truncate">
            周榜锐评管控 · 全局禁用词表 · 帮写筛选监控
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 px-3 py-1.5 rounded-full bg-[#F1F3F6] text-[13px] font-semibold text-[#141518] active:opacity-60 transition-opacity"
        >
          关闭
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto sheet-scroll-layer space-y-3.5 -mx-1 px-1 pb-2 tabular-nums">
        {/* 1. Weekly Leaderboard Digest Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-bold text-[#141518]">周榜「AI 园区锐评」管控</span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-semibold ${digestStatusBadge.pillClass}`}
            >
              <span aria-hidden="true" className={`w-2 h-2 rounded-full ${digestStatusBadge.dotClass}`} />
              {digestStatusBadge.text}
            </span>
          </div>

          {digestStatus ? (
            <p className="text-[12px] text-[#6B7280]">
              {[
                `周期 ${digestStatus.weekKey}`,
                digestStatus.takenDown && digestStatus.takenDownAt
                  ? `下架于 ${formatTimeShort(digestStatus.takenDownAt)}`
                  : digestStatus.updatedAt
                    ? `更新于 ${formatTimeShort(digestStatus.updatedAt)}`
                    : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}

          {digestStatus?.digest && !digestStatus.takenDown ? (
            <div className="rounded-2xl bg-[#FAFBFD] border border-[#E6E8EC]/80 p-3 space-y-1.5">
              <p className="text-[13.5px] font-bold text-[#141518] leading-snug">
                {digestStatus.digest.headline}
              </p>
              <p className="text-[12px] text-[#4B5563] leading-relaxed">
                {digestStatus.digest.summary}
              </p>
              {digestStatus.digest.highlights.length > 0 ? (
                <div className="pt-1 space-y-1">
                  {digestStatus.digest.highlights.map((h, i) => (
                    <p key={`${h.badge}-${i}`} className="text-[11.5px] text-[#4B5563] leading-snug">
                      <span className="font-semibold text-[#141518]">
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
            <div className="p-2.5 rounded-2xl bg-[#FEF2F2] border border-[#C60100]/20">
              <p className="text-[11.5px] font-semibold text-[#C60100]">最近校验/生成异常</p>
              <p className="text-[11.5px] text-[#C60100]/90 break-all mt-0.5 leading-relaxed">
                {digestStatus.lastError}
              </p>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              disabled={digestBusy !== null || !digestStatus?.configured}
              onClick={() => void handleRefreshDigest()}
              data-testid="admin-digest-refresh"
              className="h-10 rounded-[14px] bg-[#141518] text-white text-[13px] font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer transition-opacity"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${digestBusy === 'refresh' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{digestBusy === 'refresh' ? '生成中…' : '重新生成'}</span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              disabled={digestBusy !== null || Boolean(digestStatus?.takenDown)}
              onClick={() => void handleTakedownDigest()}
              data-testid="admin-digest-takedown"
              className="h-10 rounded-[14px] bg-[#FEF2F2] text-[#C60100] border border-[#C60100]/20 text-[13px] font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer transition-opacity"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{digestBusy === 'takedown' ? '下架中…' : '一键下架'}</span>
            </motion.button>
          </div>
          <p className="text-[11px] text-[#6B7280] leading-relaxed">
            开启事实锁与调侃边界校验：所有数字、昵称、引用必须来自本周真实数据，并自动排除自黑评论与禁用梗词。
          </p>
        </div>

        {/* 2. Global Banned Phrases Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-bold text-[#141518]">
              {`全局禁用词表（${bannedState?.phrases.length ?? 0}）`}
            </span>
            <button
              type="button"
              disabled={bannedBusy}
              onClick={() => void handleResetPhrases()}
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#6B7280] hover:text-[#141518] disabled:opacity-40 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>恢复默认</span>
            </button>
          </div>

          <form onSubmit={(e) => void handleAddPhrase(e)} className="flex items-center gap-2">
            <input
              type="text"
              value={newPhrase}
              onChange={(e) => setNewPhrase(e.target.value)}
              maxLength={24}
              placeholder="输入要拦截的万能梗词（2~24字）"
              data-testid="admin-banned-phrase-input"
              className="flex-1 min-w-0 h-9.5 px-3 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[13px] text-[#141518] placeholder:text-[#9CA3AF] outline-none focus:border-[#C60100]/45"
            />
            <button
              type="submit"
              disabled={bannedBusy || newPhrase.trim().length < 2}
              data-testid="admin-banned-phrase-add"
              className="inline-flex items-center gap-1 h-9.5 px-3.5 rounded-xl bg-[#C60100] text-white text-[13px] font-semibold disabled:opacity-40 cursor-pointer shrink-0 active:opacity-80"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>添加</span>
            </button>
          </form>

          {bannedLoading && !bannedState ? (
            <p className="text-[12.5px] text-[#9CA3AF]">读取禁用词表中…</p>
          ) : bannedState && bannedState.phrases.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" data-testid="admin-banned-phrases-list">
              {bannedState.phrases.map((phrase) => (
                <span
                  key={phrase}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] font-medium bg-[#FEF2F2] text-[#C60100] border border-[#C60100]/15"
                >
                  <span>{phrase}</span>
                  <button
                    type="button"
                    disabled={bannedBusy}
                    onClick={() => void handleRemovePhrase(phrase)}
                    aria-label={`移除禁用词 ${phrase}`}
                    className="p-0.5 -mr-0.5 rounded hover:bg-[#C60100]/10 active:opacity-50 disabled:opacity-40 cursor-pointer"
                  >
                    <X className="w-3 h-3" strokeWidth={2.4} aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[12.5px] text-[#9CA3AF]">当前暂无禁用词</p>
          )}

          <p className="text-[11px] text-[#6B7280] leading-relaxed">
            统一作用于 AI 帮写、每日热词库与周榜锐评：命中候选将被直接丢弃，增删后立即清空帮写缓存生效。
          </p>
        </div>

        {/* 3. AI Comment Assist Filtering Metrics */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-bold text-[#141518]">AI 帮写筛选监控</span>
            <button
              type="button"
              disabled={metricsLoading}
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#C60100] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${metricsLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>刷新</span>
            </button>
          </div>

          {metricsLoading && !assistMetrics ? (
            <p className="text-[12.5px] text-[#9CA3AF]">加载监控指标中…</p>
          ) : assistMetrics ? (
            <div className="divide-y divide-[#E6E8EC]/70 rounded-2xl bg-[#FAFBFD] border border-[#E6E8EC]/70 px-3.5">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-[#141518]">请求与缓存</p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    {`缓存命中 ${assistMetrics.cacheHits} · 模型调用 ${assistMetrics.llmCalls} · 重试 ${assistMetrics.retryCalls}`}
                  </p>
                </div>
                <span className="text-[13px] font-bold text-[#141518] shrink-0">
                  {assistMetrics.totalRequests} 次
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-[#141518]">过滤与拦截</p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    {`禁用词拦截 ${assistMetrics.bannedDroppedCount} · 雷同去重 ${assistMetrics.similarityDroppedCount}`}
                  </p>
                </div>
                <span className="text-[13px] font-bold text-[#141518] shrink-0">
                  丢弃 {assistMetrics.bannedDroppedCount + assistMetrics.similarityDroppedCount} 条
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-[#141518]">异常与少给</p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    {`筛后不足 3 条返回 ${assistMetrics.underThreeCount} 次（不凑数、无兜底模板）`}
                  </p>
                </div>
                <span className="text-[13px] font-bold text-[#C60100] shrink-0">
                  失败 {assistMetrics.failedCalls} 次
                </span>
              </div>
            </div>
          ) : (
            <p className="text-[12.5px] text-[#9CA3AF]">暂无指标数据</p>
          )}
        </div>
      </div>
    </BottomSheetModal>
  );
};
