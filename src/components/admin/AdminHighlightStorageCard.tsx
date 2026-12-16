import React, { useCallback, useEffect, useState } from 'react';
import { HardDrive, Loader2, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { highlightsApi } from '../../lib/highlightsApi';
import { formatHighlightBytes } from '../../shared/highlightsRules';
import type { HighlightStorageStats } from '../../shared/types';

interface AdminHighlightStorageCardProps {
  onToast: (msg: string) => void;
}

export const AdminHighlightStorageCard: React.FC<AdminHighlightStorageCardProps> = ({
  onToast,
}) => {
  const [stats, setStats] = useState<HighlightStorageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStats = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await highlightsApi.getAdminStorageStats();
      setStats(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载存储状态失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleCleanup = async () => {
    if (cleaning) return;
    setCleaning(true);
    try {
      const res = await highlightsApi.runAdminStorageCleanup(true);
      setStats(res.stats);
      const totalRemoved = res.removedPending + res.removedTmp + res.removedUntracked;
      if (totalRemoved === 0 && res.freedBytes === 0) {
        onToast('存储很干净，暂无可清理的冗余文件');
      } else {
        onToast(
          `已清理 ${totalRemoved} 项冗余文件，释放 ${formatHighlightBytes(res.freedBytes)}`,
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '清理失败，请稍后重试');
    } finally {
      setCleaning(false);
    }
  };

  const reclaimableBytes = stats ? stats.pendingBytes + stats.tmpBytes : 0;
  const reclaimableCount = stats
    ? stats.pendingMediaCount + stats.tmpFileCount + stats.untrackedMediaFileCount
    : 0;
  const percent = stats?.usagePercent ?? 0;
  const barTone =
    percent >= 90 ? 'bg-[#C60100]' : percent >= 75 ? 'bg-amber-500' : 'bg-[#141518]';

  return (
    <section
      data-testid="admin-highlight-storage-card"
      className="bg-white rounded-[20px] p-4 ring-1 ring-black/[0.05] shadow-[0_1px_6px_rgba(0,0,0,0.025)] space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-[#F5F6F8] text-[#141518] flex items-center justify-center shrink-0">
            <HardDrive className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="text-[14px] font-bold text-[#141518] leading-snug">
              集锦媒体存储占用
            </h3>
            <p className="text-[11px] text-[#6B7280] leading-snug">
              独立于数据库热备，硬配额 10GB 防撑爆磁盘
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={loading || cleaning}
          onClick={() => void loadStats(false)}
          aria-label="刷新集锦存储统计"
          className="w-8 h-8 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F1F3F6] text-[#4B5563] flex items-center justify-center shrink-0 active:scale-95 transition-all disabled:opacity-45"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error && !stats ? (
        <div className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-[12px] text-[#991B1B]">{error}</div>
      ) : !stats ? (
        <div className="space-y-2 animate-pulse">
          <div className="h-3 w-40 rounded bg-black/[0.06]" />
          <div className="h-2 w-full rounded-full bg-black/[0.06]" />
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="h-12 rounded-xl bg-black/[0.04]" />
            <div className="h-12 rounded-xl bg-black/[0.04]" />
            <div className="h-12 rounded-xl bg-black/[0.04]" />
          </div>
        </div>
      ) : (
        <>
          {/* Quota Watermark Bar */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums">
              <span className="font-semibold text-[#141518]">
                已用 {formatHighlightBytes(stats.usedBytes)}
                <span className="font-normal text-[#8E8E93]">
                  {' '}
                  / {formatHighlightBytes(stats.quotaBytes)}
                </span>
              </span>
              <span
                className={`font-semibold ${
                  percent >= 90
                    ? 'text-[#C60100]'
                    : percent >= 75
                      ? 'text-amber-600'
                      : 'text-[#6B7280]'
                }`}
              >
                {percent.toFixed(1)}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-black/[0.06] overflow-hidden">
              <div
                style={{ width: `${Math.max(stats.usedBytes > 0 ? 2 : 0, percent)}%` }}
                className={`h-full rounded-full transition-all duration-300 ${barTone}`}
              />
            </div>
          </div>

          {/* Compact Breakdown Grid */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-2">
              <p className="text-[10.5px] text-[#6B7280]">正式集锦</p>
              <p className="text-[13.5px] font-bold text-[#141518] tabular-nums mt-0.5">
                {stats.postCount} 帖
              </p>
              <p className="text-[10px] text-[#8E8E93] tabular-nums">
                {formatHighlightBytes(stats.attachedBytes)}
              </p>
            </div>
            <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-2">
              <p className="text-[10.5px] text-[#6B7280]">媒体分布</p>
              <p className="text-[13.5px] font-bold text-[#141518] tabular-nums mt-0.5">
                {stats.attachedMediaCount} 项
              </p>
              <p className="text-[10px] text-[#8E8E93] tabular-nums truncate">
                图{stats.imageCount} · GIF{stats.gifCount} · 视{stats.videoCount}
              </p>
            </div>
            <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-2">
              <p className="text-[10.5px] text-[#6B7280]">可清理冗余</p>
              <p
                className={`text-[13.5px] font-bold tabular-nums mt-0.5 ${
                  reclaimableCount > 0 ? 'text-[#C60100]' : 'text-emerald-600'
                }`}
              >
                {reclaimableCount} 项
              </p>
              <p className="text-[10px] text-[#8E8E93] tabular-nums">
                {formatHighlightBytes(reclaimableBytes)}
              </p>
            </div>
          </div>

          {/* One-Click Safe Cleanup Footer */}
          <div className="pt-1 flex items-center justify-between gap-2">
            <p className="text-[11px] text-[#8E8E93] leading-snug inline-flex items-center gap-1 min-w-0">
              <Sparkles className="w-3 h-3 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
              <span className="truncate">
                仅清中断分片/未发帖孤儿，绝不影响已发布集锦
              </span>
            </p>
            <button
              type="button"
              data-testid="admin-highlight-cleanup-btn"
              disabled={cleaning || loading}
              onClick={() => void handleCleanup()}
              className={`h-8 px-3 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 active:scale-95 transition-all disabled:opacity-45 ${
                reclaimableCount > 0
                  ? 'bg-[#C60100] text-white shadow-sm'
                  : 'border border-[#E6E8EC] bg-[#FAFBFD] text-[#374151] hover:bg-[#F1F3F6]'
              }`}
            >
              {cleaning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>{cleaning ? '清理中…' : '一键清理'}</span>
            </button>
          </div>
        </>
      )}
    </section>
  );
};
