import React, { useCallback, useEffect, useState } from 'react';
import { HardDrive, Loader2, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { stickersApi } from '../../lib/stickersApi';
import { formatHighlightBytes } from '../../shared/highlightsRules';
import type { SiteStorageOverview } from '../../shared/stickerTypes';

interface AdminHighlightStorageCardProps {
  onToast: (msg: string) => void;
}

export const AdminHighlightStorageCard: React.FC<AdminHighlightStorageCardProps> = ({
  onToast,
}) => {
  const [overview, setOverview] = useState<SiteStorageOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStats = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await stickersApi.getSiteStorageOverview();
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载全站存储状态失败');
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
      const res = await stickersApi.cleanupSiteStorageOrphans(true);
      setOverview(res.overview);
      if (res.totalRemoved === 0 && res.freedBytes === 0) {
        onToast('全站存储很干净，暂无可清理的冗余孤儿文件');
      } else {
        onToast(
          `已清理 ${res.totalRemoved} 项冗余文件，释放 ${formatHighlightBytes(res.freedBytes)}`,
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '清理失败，请稍后重试');
    } finally {
      setCleaning(false);
    }
  };

  const percent = overview?.usagePercent ?? 0;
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
              全站素材与数据存储监控
            </h3>
            <p className="text-[11px] text-[#6B7280] leading-snug">
              覆盖集锦、表情评论图（SHA-256 去重）、头像与数据库 · 配额 20GB
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={loading || cleaning}
          onClick={() => void loadStats(false)}
          aria-label="刷新全站存储统计"
          className="w-8 h-8 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F1F3F6] text-[#4B5563] flex items-center justify-center shrink-0 active:scale-95 transition-all disabled:opacity-45"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error && !overview ? (
        <div className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-[12px] text-[#991B1B]">{error}</div>
      ) : !overview ? (
        <div className="space-y-2 animate-pulse">
          <div className="h-3 w-44 rounded bg-black/[0.06]" />
          <div className="h-2 w-full rounded-full bg-black/[0.06]" />
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div className="h-14 rounded-xl bg-black/[0.04]" />
            <div className="h-14 rounded-xl bg-black/[0.04]" />
            <div className="h-14 rounded-xl bg-black/[0.04]" />
            <div className="h-14 rounded-xl bg-black/[0.04]" />
          </div>
        </div>
      ) : (
        <>
          {/* Quota Watermark Bar */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums">
              <span className="font-semibold text-[#141518]">
                总占用 {formatHighlightBytes(overview.totalUsedBytes)}
                <span className="font-normal text-[#8E8E93]">
                  {' '}
                  / {formatHighlightBytes(overview.quotaBytes)}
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
                style={{ width: `${Math.max(overview.totalUsedBytes > 0 ? 2 : 0, percent)}%` }}
                className={`h-full rounded-full transition-all duration-300 ${barTone}`}
              />
            </div>
          </div>

          {/* 4-Domain Breakdown Grid */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-2">
              <p className="text-[10.5px] text-[#6B7280]">集锦视频图文</p>
              <p className="text-[13.5px] font-bold text-[#141518] tabular-nums mt-0.5">
                {formatHighlightBytes(overview.highlights.usedBytes)}
              </p>
              <p className="text-[10px] text-[#8E8E93] tabular-nums truncate">
                {overview.highlights.postCount} 帖 · 图{overview.highlights.imageCount} · GIF
                {overview.highlights.gifCount} · 视{overview.highlights.videoCount}
              </p>
            </div>

            <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-2">
              <p className="text-[10.5px] text-[#6B7280]">表情包与评论图</p>
              <p className="text-[13.5px] font-bold text-[#141518] tabular-nums mt-0.5">
                {formatHighlightBytes(overview.commentImages.totalBytes)}
              </p>
              <p className="text-[10px] text-[#8E8E93] tabular-nums truncate">
                {overview.commentImages.referencedFiles} 在用 · GIF {overview.commentImages.gifFiles} · 收藏{' '}
                {overview.commentImages.favoriteStickerLinks}
              </p>
            </div>

            <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-2">
              <p className="text-[10.5px] text-[#6B7280]">自定义头像</p>
              <p className="text-[13.5px] font-bold text-[#141518] tabular-nums mt-0.5">
                {formatHighlightBytes(overview.avatars.totalBytes)}
              </p>
              <p className="text-[10px] text-[#8E8E93] tabular-nums truncate">
                {overview.avatars.referencedFiles} 个在用 · 孤儿 {overview.avatars.orphanFiles}
              </p>
            </div>

            <div className="rounded-xl bg-[#F7F8FA] px-2.5 py-2">
              <p className="text-[10.5px] text-[#6B7280]">数据库与归档</p>
              <p className="text-[13.5px] font-bold text-[#141518] tabular-nums mt-0.5">
                {formatHighlightBytes(overview.database.totalBytes)}
              </p>
              <p className="text-[10px] text-[#8E8E93] tabular-nums truncate">
                主库 {formatHighlightBytes(overview.database.mainDbBytes)} · 埋点{' '}
                {formatHighlightBytes(overview.database.analyticsDbBytes)}
              </p>
            </div>
          </div>

          {/* Reclaimable Strip + One-Click Safe Cleanup Footer */}
          <div className="pt-1 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11.5px] font-semibold tabular-nums flex items-center gap-1.5">
                <span className="text-[#6B7280]">可清理冗余：</span>
                <span
                  className={
                    overview.reclaimableCount > 0 ? 'text-[#C60100]' : 'text-emerald-600'
                  }
                >
                  {overview.reclaimableCount} 项（{formatHighlightBytes(overview.reclaimableBytes)}）
                </span>
              </p>
              <p className="text-[10.5px] text-[#8E8E93] leading-snug inline-flex items-center gap-1 mt-0.5">
                <Sparkles className="w-3 h-3 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
                <span className="truncate">严格保护所有在用贴图、收藏表情与头像</span>
              </p>
            </div>
            <button
              type="button"
              data-testid="admin-highlight-cleanup-btn"
              disabled={cleaning || loading}
              onClick={() => void handleCleanup()}
              className={`h-8 px-3 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 active:scale-95 transition-all disabled:opacity-45 ${
                overview.reclaimableCount > 0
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
