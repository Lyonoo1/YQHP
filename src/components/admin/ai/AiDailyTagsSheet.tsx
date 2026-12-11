import React, { useMemo, useState } from 'react';
import { ChevronDown, RefreshCw, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { DailyCommentPromptTagMeta, DailyCommentTagBucket } from '../../../shared/types';
import { BottomSheetModal } from '../../BottomSheetModal';
import { Toggle } from '../ui';
import { formatTimeShort, formatTokens, useAiAdminContext } from './useAiAdmin';

export interface AiDailyTagsSheetProps {
  open: boolean;
  onClose: () => void;
  zIndexClass?: string;
}

interface TagPreviewGroup {
  label: string;
  bucket?: DailyCommentTagBucket;
  items: string[];
  chipClass: string;
  emptyLabel?: string;
}

export const AiDailyTagsSheet: React.FC<AiDailyTagsSheetProps> = ({
  open,
  onClose,
  zIndexClass = 'z-50',
}) => {
  const {
    config,
    configLoading,
    dailyPromptsStatus,
    dailyPromptsLoading,
    togglingDailyPrompts,
    refreshingDailyPrompts,
    removingDailyTag,
    refreshElapsedSec,
    toggleDailyPrompts,
    refreshDailyPrompts,
    removeDailyTag,
  } = useAiAdminContext();

  const [previewOpen, setPreviewOpen] = useState(false);

  const tagMetaMap = useMemo(() => {
    const map = new Map<string, DailyCommentPromptTagMeta>();
    for (const meta of dailyPromptsStatus?.pack.tagMeta ?? []) {
      map.set(`${meta.bucket}:${meta.tag}`, meta);
    }
    return map;
  }, [dailyPromptsStatus?.pack.tagMeta]);

  if (!open) return null;

  const isAiPack = dailyPromptsStatus?.pack.source === 'ai';
  const isUpdatedToday =
    isAiPack && dailyPromptsStatus?.generatedDateKey === dailyPromptsStatus?.todayDateKey;

  const statusText =
    dailyPromptsLoading && !dailyPromptsStatus
      ? '读取中…'
      : dailyPromptsStatus
        ? isAiPack
          ? isUpdatedToday
            ? '今日已更新'
            : `沿用 ${dailyPromptsStatus.generatedDateKey ?? ''}`.trim()
          : '本地静态词库'
        : '读取失败';

  const statusSubtitle = (() => {
    if (dailyPromptsLoading && !dailyPromptsStatus) {
      return '正在读取每日词库状态…';
    }
    if (!dailyPromptsStatus) {
      return '请稍后重试或刷新状态';
    }
    if (isAiPack) {
      const sourceLabel = dailyPromptsStatus.webSearchUsed ? '联网实时' : '真实语料 + AI 增量';
      const updatedAtLabel = dailyPromptsStatus.pack.generatedAt
        ? `更新于 ${formatTimeShort(dailyPromptsStatus.pack.generatedAt)}`
        : null;
      return [sourceLabel, updatedAtLabel].filter(Boolean).join(' · ');
    }
    if (!dailyPromptsStatus.enabled) {
      return '已关闭定时更新 · 当前使用本地静态词库';
    }
    if (!dailyPromptsStatus.configured) {
      return '未配置 API Key · 当前使用本地静态词库';
    }
    return '尚未生成 AI 词库 · 当前使用本地静态词库兜底';
  })();

  const tagsCount = dailyPromptsStatus
    ? dailyPromptsStatus.pack.praise.length +
      dailyPromptsStatus.pack.roast.length +
      dailyPromptsStatus.pack.neutral.length
    : 0;
  const promptsCount = dailyPromptsStatus ? dailyPromptsStatus.pack.unratedPrompts.length : 0;
  const titlesCount = dailyPromptsStatus
    ? (dailyPromptsStatus.pack.styleTitles?.elite?.length ?? 0) +
      (dailyPromptsStatus.pack.styleTitles?.roast?.length ?? 0) +
      (dailyPromptsStatus.pack.styleTitles?.hype?.length ?? 0)
    : 0;
  const stats = dailyPromptsStatus?.stats;
  const realRatioPct =
    stats && Number.isFinite(stats.realRatio) ? Math.round(stats.realRatio * 100) : null;

  const previewGroups: TagPreviewGroup[] = dailyPromptsStatus
    ? [
        {
          label: '夸赞热词',
          bucket: 'praise',
          items: dailyPromptsStatus.pack.praise,
          chipClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200/60',
        },
        {
          label: '吐槽玩梗',
          bucket: 'roast',
          items: dailyPromptsStatus.pack.roast,
          chipClass: 'bg-orange-50 text-orange-700 border border-orange-200/60',
        },
        {
          label: '中立球风',
          bucket: 'neutral',
          items: dailyPromptsStatus.pack.neutral,
          chipClass: 'bg-[#F1F3F6] text-[#141518]',
        },
        {
          label: '高分封神称号',
          items: dailyPromptsStatus.pack.styleTitles?.elite ?? [],
          chipClass: 'bg-[#FEF2F2] text-[#C60100] border border-[#C60100]/15',
          emptyLabel: '暂无（使用本地静态库）',
        },
        {
          label: '低分玩梗称号',
          items: dailyPromptsStatus.pack.styleTitles?.roast ?? [],
          chipClass: 'bg-[#F1F3F6] text-[#4B5563]',
          emptyLabel: '暂无（使用本地静态库）',
        },
        {
          label: '话题热议称号',
          items: dailyPromptsStatus.pack.styleTitles?.hype ?? [],
          chipClass: 'bg-amber-50 text-amber-700 border border-amber-200/70',
          emptyLabel: '暂无（使用本地静态库）',
        },
        {
          label: '卡片与输入框引导语',
          items: dailyPromptsStatus.pack.unratedPrompts,
          chipClass: 'bg-[#FAFBFD] border border-[#E6E8EC] text-[#141518]/85',
        },
      ]
    : [];

  return (
    <BottomSheetModal
      ariaLabel="每日热词管理"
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
          <h2 className="text-[17px] font-bold text-[#141518] tracking-tight">每日热词</h2>
          <p className="text-[12px] text-[#6B7280] mt-0.5 truncate">
            真实高赞语料优先 · 强校验增量补充 · 单条可下架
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

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto sheet-scroll-layer space-y-3.5 -mx-1 px-1 pb-2 tabular-nums">
        {/* Scheduled Task Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[14px] font-bold text-[#141518]">每日 0 点自动更新</p>
              <p className="text-[12px] text-[#6B7280] mt-0.5">
                {config?.dailyCommentPromptsEnabled ? '定时生成已启用' : '已切换为本地静态词库'}
              </p>
            </div>
            <Toggle
              checked={Boolean(config?.dailyCommentPromptsEnabled)}
              disabled={configLoading || togglingDailyPrompts || !config}
              loading={togglingDailyPrompts}
              ariaLabel="每日 0 点自动更新"
              onChange={() => void toggleDailyPrompts()}
            />
          </div>
          <p className="text-[11.5px] leading-relaxed text-[#6B7280] pt-2 border-t border-[#E6E8EC]/70">
            先从近 30 天园区真实高赞评论提取热词，再由 AI 增量补齐少量新词并做分桶一致性与禁用词校验，不做模板拼接凑数。
          </p>
        </div>

        {/* Status Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-bold text-[#141518]">词库状态</span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-semibold ${
                isAiPack
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-[#F1F3F6] text-[#6B7280]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full ${
                  isAiPack ? 'bg-[#10B981]' : 'bg-[#9CA3AF]'
                }`}
              />
              {statusText}
            </span>
          </div>

          <p className="text-[12px] text-[#6B7280]">{statusSubtitle}</p>

          {dailyPromptsStatus ? (
            <div className="divide-y divide-[#E6E8EC]/70 rounded-2xl bg-[#FAFBFD] border border-[#E6E8EC]/70 px-3.5">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-[12.5px] text-[#6B7280]">词库规模</span>
                <span className="text-[12.5px] font-semibold text-[#141518] text-right">
                  {isAiPack
                    ? `热词 ${tagsCount} · 引导语 ${promptsCount} · 称号 ${titlesCount}`
                    : '本地静态词库'}
                </span>
              </div>

              {stats ? (
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <span className="text-[12.5px] text-[#6B7280]">语料占比</span>
                  <span className="text-[12px] font-semibold text-[#141518] text-right">
                    {`真实 ${stats.realMinedCount} · AI ${stats.aiAddedCount}${
                      realRatioPct !== null ? ` (${realRatioPct}%)` : ''
                    } · 丢弃 ${stats.droppedCount}`}
                  </span>
                </div>
              ) : null}

              {(dailyPromptsStatus.tokenUsage || dailyPromptsStatus.model) && (
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-[12.5px] text-[#6B7280] block">上次生成</span>
                    {dailyPromptsStatus.model && (
                      <span className="text-[11px] font-mono text-[#6B7280] truncate block mt-0.5">
                        {dailyPromptsStatus.model}
                      </span>
                    )}
                  </div>
                  {dailyPromptsStatus.tokenUsage ? (
                    <span className="text-[12.5px] font-bold text-[#141518] shrink-0">
                      {formatTokens(dailyPromptsStatus.tokenUsage.totalTokens)} Token
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}

          {dailyPromptsStatus?.lastStatus === 'error' && dailyPromptsStatus.lastError ? (
            <div className="p-3 rounded-2xl bg-[#FEF2F2] border border-[#C60100]/20 space-y-1">
              <p className="text-[12px] font-bold text-[#C60100]">上次更新异常（已保留旧词库）</p>
              <p className="text-[12px] text-[#C60100]/90 break-all leading-relaxed">
                {dailyPromptsStatus.lastError}
              </p>
            </div>
          ) : null}
        </div>

        {/* Refresh Now Action */}
        <div className="space-y-1.5">
          <motion.button
            type="button"
            whileTap={{ scale: 0.98 }}
            disabled={!dailyPromptsStatus?.configured || refreshingDailyPrompts}
            onClick={() => void refreshDailyPrompts()}
            className="w-full h-11 rounded-[16px] bg-[#C60100] hover:bg-[#A80100] text-white text-[14px] font-bold shadow-[0_4px_14px_rgba(198,1,0,0.22)] inline-flex items-center justify-center gap-2 disabled:opacity-45 transition-colors"
          >
            <RefreshCw
              className={`w-4 h-4 shrink-0 ${refreshingDailyPrompts ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>
              {refreshingDailyPrompts
                ? `生成中 ${refreshElapsedSec}s…`
                : '立即刷新词库'}
            </span>
          </motion.button>

          {!dailyPromptsLoading && dailyPromptsStatus && !dailyPromptsStatus.configured ? (
            <p className="text-center text-[11.5px] text-[#6B7280]">
              请先配置 API Key 后再手动刷新词库
            </p>
          ) : null}
        </div>

        {/* Collapsible 7-Group Preview */}
        {isAiPack ? (
          <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 overflow-hidden">
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              aria-expanded={previewOpen}
              className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-[#FAFBFD] transition-colors"
            >
              <div>
                <p className="text-[13.5px] font-bold text-[#141518]">今日热词预览与单条下架</p>
                <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                  {previewOpen ? '点击词条右侧 × 可立即下架' : '点击展开查看 7 组词库与来源'}
                </p>
              </div>
              <ChevronDown
                className={`w-4.5 h-4.5 text-[#6B7280] transition-transform duration-200 shrink-0 ${
                  previewOpen ? 'rotate-180' : ''
                }`}
                strokeWidth={2.2}
                aria-hidden="true"
              />
            </button>

            <AnimatePresence initial={false}>
              {previewOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                  className="overflow-hidden border-t border-[#E6E8EC]/70"
                >
                  <div className="p-4 space-y-4">
                    {previewGroups.map((group) => (
                      <div key={group.label} className="space-y-1.5">
                        <p className="text-[12px] font-semibold text-[#6B7280]">
                          {`${group.label}（${group.items.length}）`}
                        </p>
                        {group.items.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {group.items.map((item, idx) => {
                              const meta = group.bucket
                                ? tagMetaMap.get(`${group.bucket}:${item}`)
                                : undefined;
                              const sourceBadge =
                                meta?.source === 'real'
                                  ? '真实'
                                  : meta?.source === 'ai'
                                    ? 'AI'
                                    : null;
                              const isRemoving =
                                Boolean(group.bucket) &&
                                removingDailyTag === `${group.bucket}:${item}`;

                              return (
                                <span
                                  key={`${group.label}-${idx}-${item}`}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] font-medium leading-snug ${group.chipClass}`}
                                >
                                  <span>{item}</span>
                                  {sourceBadge ? (
                                    <span className="text-[10px] opacity-65 font-normal">
                                      {sourceBadge}
                                      {meta && meta.hits > 0 ? `·${meta.hits}` : ''}
                                    </span>
                                  ) : null}
                                  {group.bucket ? (
                                    <button
                                      type="button"
                                      disabled={Boolean(removingDailyTag)}
                                      onClick={() => void removeDailyTag(group.bucket!, item)}
                                      aria-label={`下架热词 ${item}`}
                                      title="一键下架此热词"
                                      className="ml-0.5 p-0.5 rounded hover:bg-black/10 active:opacity-50 disabled:opacity-40 cursor-pointer"
                                    >
                                      <X
                                        className={`w-3 h-3 ${isRemoving ? 'animate-pulse' : ''}`}
                                        strokeWidth={2.4}
                                        aria-hidden="true"
                                      />
                                    </button>
                                  ) : null}
                                </span>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-[12px] text-[#9CA3AF]">
                            {group.emptyLabel ?? '暂无'}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        ) : null}
      </div>
    </BottomSheetModal>
  );
};

