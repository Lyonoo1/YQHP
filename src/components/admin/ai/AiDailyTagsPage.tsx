import React, { useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { ListRow, ListSection, ToggleRow } from '../../ios';
import { formatTimeShort, formatTokens, useAiAdminContext } from './useAiAdmin';

interface TagPreviewGroup {
  label: string;
  items: string[];
  chipClass: string;
  emptyLabel?: string;
}

export const AiDailyTagsPage: React.FC = () => {
  const {
    config,
    configLoading,
    dailyPromptsStatus,
    dailyPromptsLoading,
    togglingDailyPrompts,
    refreshingDailyPrompts,
    refreshElapsedSec,
    toggleDailyPrompts,
    refreshDailyPrompts,
  } = useAiAdminContext();

  const [previewOpen, setPreviewOpen] = useState(false);

  const isAiPack = dailyPromptsStatus?.pack.source === 'ai';
  const isUpdatedToday =
    isAiPack && dailyPromptsStatus?.generatedDateKey === dailyPromptsStatus?.todayDateKey;

  const statusValue =
    dailyPromptsLoading && !dailyPromptsStatus ? (
      '读取中…'
    ) : dailyPromptsStatus ? (
      <span className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={`w-2 h-2 rounded-full shrink-0 ${
            isAiPack ? 'bg-[var(--ios-green)]' : 'bg-[var(--ios-gray)]'
          }`}
        />
        <span>
          {isAiPack
            ? isUpdatedToday
              ? '今日已更新'
              : `沿用 ${dailyPromptsStatus.generatedDateKey ?? ''}`.trim()
            : '本地静态词库'}
        </span>
      </span>
    ) : (
      '读取失败'
    );

  const statusSubtitle = (() => {
    if (dailyPromptsLoading && !dailyPromptsStatus) {
      return '正在读取每日词库状态…';
    }
    if (!dailyPromptsStatus) {
      return undefined;
    }
    if (isAiPack) {
      const sourceLabel = dailyPromptsStatus.webSearchUsed ? '联网实时' : '园区实战词库';
      const updatedAtLabel = dailyPromptsStatus.pack.generatedAt
        ? `更新于 ${formatTimeShort(dailyPromptsStatus.pack.generatedAt)}`
        : null;
      return [sourceLabel, updatedAtLabel].filter(Boolean).join(' · ');
    }
    if (!dailyPromptsStatus.enabled) {
      return '已关闭定时更新 · 当前使用本地 1,000+ 静态词库';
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

  const previewGroups: TagPreviewGroup[] = dailyPromptsStatus
    ? [
        {
          label: '高分封神称号',
          items: dailyPromptsStatus.pack.styleTitles?.elite ?? [],
          chipClass: 'bg-[#FF3B30]/10 text-[#C60100]',
          emptyLabel: '暂无（使用本地静态库）',
        },
        {
          label: '低分玩梗称号',
          items: dailyPromptsStatus.pack.styleTitles?.roast ?? [],
          chipClass: 'bg-[var(--ios-fill)] text-[#48484A]',
          emptyLabel: '暂无（使用本地静态库）',
        },
        {
          label: '话题热议称号',
          items: dailyPromptsStatus.pack.styleTitles?.hype ?? [],
          chipClass: 'bg-[#FF9500]/12 text-[#B84A00]',
          emptyLabel: '暂无（使用本地静态库）',
        },
        {
          label: '夸赞热词',
          items: dailyPromptsStatus.pack.praise,
          chipClass: 'bg-[#34C759]/12 text-[#1A7431]',
        },
        {
          label: '吐槽玩梗',
          items: dailyPromptsStatus.pack.roast,
          chipClass: 'bg-[#FF9500]/12 text-[#B84A00]',
        },
        {
          label: '中立球风',
          items: dailyPromptsStatus.pack.neutral,
          chipClass: 'bg-[var(--ios-fill)] text-[var(--ios-label)]',
        },
        {
          label: '卡片与输入框引导语',
          items: dailyPromptsStatus.pack.unratedPrompts,
          chipClass:
            'bg-[var(--ios-fill-secondary)] border border-black/[0.06] text-[var(--ios-label)]/85',
        },
      ]
    : [];

  return (
    <div className="pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] tabular-nums">
      <ListSection
        header="定时任务"
        footer="北京时间每日 00:00 仅调用 1 次轻量 AI（关闭联网与思考，极省 Token），刷新园区实战热词与球风称号；关闭后切回本地 1,000+ 静态词库。"
      >
        <ToggleRow
          title="每日 0 点自动更新"
          checked={Boolean(config?.dailyCommentPromptsEnabled)}
          disabled={configLoading || togglingDailyPrompts || !config}
          onChange={() => void toggleDailyPrompts()}
        />
      </ListSection>

      <ListSection header="词库状态">
        <ListRow title="当前状态" value={statusValue} subtitle={statusSubtitle} />
        {dailyPromptsStatus ? (
          <ListRow
            title="词库规模"
            trailing={
              <span className="text-[14px] text-[var(--ios-label2)] text-right tabular-nums">
                {isAiPack
                  ? `热词 ${tagsCount} · 引导语 ${promptsCount} · 称号 ${titlesCount}`
                  : '本地 1,000+ 静态词库'}
              </span>
            }
          />
        ) : null}
        {dailyPromptsStatus?.tokenUsage || dailyPromptsStatus?.model ? (
          <ListRow
            title="上次生成"
            value={
              dailyPromptsStatus.tokenUsage
                ? `${formatTokens(dailyPromptsStatus.tokenUsage.totalTokens)} Token`
                : undefined
            }
            subtitle={
              dailyPromptsStatus.model ? (
                <span className="font-mono">{dailyPromptsStatus.model}</span>
              ) : undefined
            }
          />
        ) : null}
        {dailyPromptsStatus?.lastStatus === 'error' && dailyPromptsStatus.lastError ? (
          <ListRow
            title="上次更新异常"
            subtitle={
              <span className="text-[var(--ios-red)]">{dailyPromptsStatus.lastError}</span>
            }
          />
        ) : null}
      </ListSection>

      <ListSection
        footer={
          !dailyPromptsLoading && dailyPromptsStatus && !dailyPromptsStatus.configured
            ? '请先配置 API Key 后再手动刷新词库'
            : undefined
        }
      >
        <ListRow
          title={
            refreshingDailyPrompts ? (
              <span className="inline-flex items-center justify-center gap-1.5 tabular-nums">
                <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>{`生成中 ${refreshElapsedSec}s…`}</span>
              </span>
            ) : (
              '立即刷新'
            )
          }
          accent
          center
          disabled={!dailyPromptsStatus?.configured || refreshingDailyPrompts}
          onClick={() => void refreshDailyPrompts()}
        />
      </ListSection>

      {isAiPack ? (
        <ListSection header="今日 AI 词库预览">
          <ListRow
            title={previewOpen ? '收起词库详情' : '查看词库详情'}
            trailing={
              <ChevronDown
                className={`w-[18px] h-[18px] text-[var(--ios-label3)] transition-transform duration-200 shrink-0 ${
                  previewOpen ? 'rotate-180' : ''
                }`}
                strokeWidth={2.2}
                aria-hidden="true"
              />
            }
            onClick={() => setPreviewOpen((v) => !v)}
          />
          {previewOpen ? (
            <div className="px-4 py-3.5 space-y-4 bg-[var(--ios-card)]">
              {previewGroups.map((group) => (
                <div key={group.label} className="space-y-1.5">
                  <p className="text-[12px] font-medium text-[var(--ios-label2)] tabular-nums">
                    {`${group.label}（${group.items.length}）`}
                  </p>
                  {group.items.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {group.items.map((item, idx) => (
                        <span
                          key={`${group.label}-${idx}-${item}`}
                          className={`px-2 py-0.5 rounded-[6px] text-[12px] font-medium leading-snug ${group.chipClass}`}
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12px] text-[var(--ios-label3)]">
                      {group.emptyLabel ?? '暂无'}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : null}
        </ListSection>
      ) : null}
    </div>
  );
};
