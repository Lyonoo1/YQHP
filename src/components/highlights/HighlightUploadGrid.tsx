import React from 'react';
import { Check, Film, ImagePlus, RotateCcw, X } from 'lucide-react';
import type { HighlightUploadItem } from '../../hooks/useHighlightUploads';
import {
  HIGHLIGHT_MAX_MEDIA_COUNT,
  formatHighlightDuration,
} from '../../shared/highlightsRules';

interface HighlightUploadGridProps {
  items: HighlightUploadItem[];
  isUploading: boolean;
  hasErrors: boolean;
  aggregateProgress: {
    totalCount: number;
    completedCount: number;
    percent: number;
    speedBps: number;
  };
  onTriggerAdd: () => void;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}

export const HighlightUploadGrid: React.FC<HighlightUploadGridProps> = ({
  items,
  isUploading,
  hasErrors,
  aggregateProgress,
  onTriggerAdd,
  onRemove,
  onRetry,
}) => {
  const { totalCount, completedCount } = aggregateProgress;
  const hasVideo = items.some((it) => it.kind === 'video');
  const hasImages = items.some((it) => it.kind !== 'video');
  const canAddMore = !hasVideo && items.length < HIGHLIGHT_MAX_MEDIA_COUNT;

  return (
    <>
      {totalCount > 0 && hasErrors && !isUploading && (
        <div
          data-testid="highlight-upload-error-bar"
          className="rounded-2xl bg-[#FFFBEB] ring-1 ring-amber-200 px-3.5 py-2 text-[12px] font-medium text-amber-800 tabular-nums"
        >
          部分媒体上传失败（已完成 {completedCount}/{totalCount}），可点击缩略图重试或移除
        </div>
      )}

      <div className="rounded-2xl bg-white ring-1 ring-black/[0.05] p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[12.5px] font-semibold text-[#141518]">
            {hasVideo ? '视频（限 1 个）' : hasImages ? '图片 / GIF' : '图片 / GIF 或 视频'}
            <span className="ml-1 text-[11px] font-normal text-[#8E8E93] tabular-nums">
              ({items.length}/{hasVideo ? 1 : HIGHLIGHT_MAX_MEDIA_COUNT})
            </span>
          </span>
          {canAddMore && (
            <button
              type="button"
              onClick={onTriggerAdd}
              className="text-[12px] font-semibold text-[#C60100] inline-flex items-center gap-1"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>{hasImages ? '继续加图' : '添加媒体'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2">
          {items.map((item) => {
            const isBusy =
              item.status === 'preparing' ||
              item.status === 'queued' ||
              item.status === 'uploading';
            const isError = item.status === 'error';
            const isDone = item.status === 'done';

            return (
              <div
                key={item.id}
                data-testid={`highlight-upload-tile-${item.status}`}
                className="relative aspect-square rounded-xl overflow-hidden bg-[#141518] ring-1 ring-black/[0.06]"
              >
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt="待上传媒体"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-gradient-to-br from-[#232733] to-[#111318] text-white/70">
                    <Film className="w-5 h-5" />
                    <span className="text-[10px]">视频</span>
                  </div>
                )}

                {item.kind === 'gif' && (
                  <span className="absolute left-1.5 bottom-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[9.5px] font-bold">
                    GIF
                  </span>
                )}
                {item.kind === 'video' && (
                  <span className="absolute left-1.5 bottom-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[9.5px] font-semibold tabular-nums">
                    {item.durationSec ? formatHighlightDuration(item.durationSec) : '视频'}
                  </span>
                )}

                {isBusy && (
                  <div className="absolute inset-0 bg-black/60 backdrop-blur-[1px] flex flex-col items-center justify-center px-2 gap-1.5 text-white">
                    <span className="text-[13px] font-bold tabular-nums">
                      {item.status === 'preparing'
                        ? '处理中'
                        : item.status === 'queued'
                          ? '等待中'
                          : `${item.progress}%`}
                    </span>
                    <div className="w-full h-1 rounded-full bg-white/25 overflow-hidden">
                      <div
                        style={{ width: `${Math.max(8, item.progress)}%` }}
                        className="h-full bg-white rounded-full transition-all duration-150"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="mt-0.5 px-2 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[10px] font-medium"
                    >
                      取消
                    </button>
                  </div>
                )}

                {isError && (
                  <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center px-1.5 gap-1.5 text-center text-white">
                    <p className="text-[10px] text-rose-200 line-clamp-2 leading-tight">
                      {item.error || '上传失败'}
                    </p>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onRetry(item.id)}
                        className="px-2 py-0.5 rounded-full bg-[#C60100] text-[10px] font-semibold inline-flex items-center gap-0.5"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        重试
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemove(item.id)}
                        className="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px]"
                      >
                        移除
                      </button>
                    </div>
                  </div>
                )}

                {isDone && (
                  <>
                    <span className="absolute left-1.5 top-1.5 w-4 h-4 rounded-full bg-emerald-500/85 text-white flex items-center justify-center shadow-sm">
                      <Check className="w-2.5 h-2.5" strokeWidth={3} />
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemove(item.id)}
                      aria-label="移除媒体"
                      className="absolute right-1.5 top-1.5 w-5 h-5 rounded-full bg-black/35 hover:bg-black/55 backdrop-blur-[2px] text-white/90 flex items-center justify-center transition-colors"
                    >
                      <X className="w-3 h-3" strokeWidth={2.4} aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            );
          })}

          {canAddMore && (
            <button
              type="button"
              data-testid="highlight-add-media-tile"
              onClick={onTriggerAdd}
              className="aspect-square rounded-xl border border-dashed border-black/15 bg-[#F9FAFB] hover:bg-[#F3F4F6] flex flex-col items-center justify-center gap-1 text-[#6B7280] active:scale-[0.98] transition-all"
            >
              <ImagePlus className="w-5 h-5 text-[#9CA3AF]" strokeWidth={1.8} />
              <span className="text-[11px] font-medium">
                {hasImages ? '添加图片/GIF' : '图/GIF 或 视频'}
              </span>
            </button>
          )}
        </div>
      </div>
    </>
  );
};
