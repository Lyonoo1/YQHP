import React, { useEffect, useRef, useState } from 'react';
import { Download, Shuffle } from 'lucide-react';
import { renderHupuPosterDataUrl } from '../lib/hupuPosterRenderer';
import { pickRandomPosterTheme, type PosterBackdropTheme } from '../shared/posterThemes';
import type { CommentRecord, PlayerSummary } from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';

interface CommentPosterModalProps {
  open: boolean;
  player: PlayerSummary | null;
  comment: CommentRecord | null;
  allPlayerComments?: CommentRecord[];
  authorPlayer?: PlayerSummary | null;
  currentDate: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const CommentPosterModal: React.FC<CommentPosterModalProps> = ({
  open,
  player,
  comment,
  allPlayerComments,
  authorPlayer,
  currentDate,
  onClose,
  onToast,
}) => {
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const lastThemeIdRef = useRef<string | undefined>(undefined);
  const [activeTheme, setActiveTheme] = useState<PosterBackdropTheme>(() =>
    pickRandomPosterTheme(),
  );

  useEffect(() => {
    if (!open || !player || !comment) return;
    const nextTheme = pickRandomPosterTheme(lastThemeIdRef.current);
    lastThemeIdRef.current = nextTheme.id;
    setActiveTheme(nextTheme);
  }, [open, player?.id, comment?.id]);

  useEffect(() => {
    if (!open || !player || !comment) return;
    let cancelled = false;
    setGenerating(true);

    const playersById = new Map<string, PlayerSummary>();
    playersById.set(player.id, player);
    if (authorPlayer) playersById.set(authorPlayer.id, authorPlayer);

    renderHupuPosterDataUrl({
      player,
      comments: [comment],
      allComments: allPlayerComments && allPlayerComments.length > 0 ? allPlayerComments : [comment],
      playersById,
      currentDate,
      theme: activeTheme,
    })
      .then((url) => {
        if (!cancelled) setPosterUrl(url);
      })
      .catch(() => {
        if (!cancelled) onToast('亮回复海报生成失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setGenerating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, player, comment, allPlayerComments, authorPlayer, currentDate, activeTheme, onToast]);

  const handleShuffleTheme = () => {
    const next = pickRandomPosterTheme(activeTheme.id);
    lastThemeIdRef.current = next.id;
    setActiveTheme(next);
  };

  if (!open || !player || !comment) return null;

  const handleDownload = (toastMsg = '亮回复海报已开始保存') => {
    if (!posterUrl) return;
    const link = document.createElement('a');
    link.href = posterUrl;
    link.download = `园区亮回复-${player.nickname}-${currentDate}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    onToast(toastMsg);
  };

  const handleNativeShare = async () => {
    if (!posterUrl) return;
    try {
      const res = await fetch(posterUrl);
      const blob = await res.blob();
      const file = new File([blob], `园区亮回复-${player.nickname}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `园区亮回复 · ${player.nickname}`,
          files: [file],
        });
        return;
      }
      handleDownload('亮回复海报已开始保存');
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        handleDownload('亮回复海报已开始保存');
      }
    }
  };

  return (
    <BottomSheetModal
      ariaLabel={`分享 ${player.nickname} 的亮回复海报`}
      onClose={onClose}
      zIndexClass="z-[65]"
      panelClassName="w-full max-w-[440px] max-h-[92dvh] bg-[#F5F5F7] rounded-t-[20px] sm:rounded-[20px] px-4 pt-2 pb-5 shadow-2xl flex flex-col overflow-hidden"
    >
      <div
        data-sheet-drag-zone="true"
        className="flex items-center justify-between mb-3 shrink-0"
      >
        <h2 className="text-[16px] font-bold text-[#141518]">亮回复分享海报</h2>
        <div className="flex items-center shrink-0">
          <button
            type="button"
            data-testid="poster-shuffle-bg"
            onClick={handleShuffleTheme}
            aria-label={`随机切换海报背景，当前：${activeTheme.label}`}
            className="h-9 px-3 rounded-full bg-white text-[#1D1D1F] hover:bg-[#ECEEF2] active:scale-95 inline-flex items-center gap-1.5 text-xs font-medium transition-all shadow-xs"
          >
            <Shuffle className="w-3.5 h-3.5 text-[#86868B]" aria-hidden="true" />
            <span>换背景</span>
          </button>
        </div>
      </div>

      <div
        data-sheet-no-drag="true"
        className="flex-1 overflow-y-auto app-scroll flex items-center justify-center py-1"
      >
        {generating && !posterUrl ? (
          <div
            style={{ backgroundColor: activeTheme.placeholderBg }}
            className="w-full aspect-[750/840] max-h-[58dvh] rounded-xl flex flex-col items-center justify-center gap-2 text-xs text-white/80 shadow-sm"
          >
            <div className="w-6 h-6 rounded-full border-2 border-white border-t-transparent animate-spin" />
            <span>正在生成亮回复海报...</span>
          </div>
        ) : posterUrl ? (
          <img
            src={posterUrl}
            alt={`园区亮回复：${player.nickname}（${activeTheme.label}）`}
            className="w-auto max-w-full max-h-[60dvh] rounded-xl shadow-[0_10px_28px_rgba(15,23,42,0.18)] object-contain poster-longpress"
          />
        ) : null}
      </div>

      <div className="mt-3.5 shrink-0">
        <button
          type="button"
          onClick={handleNativeShare}
          disabled={!posterUrl}
          className="w-full h-11 rounded-xl bg-[#C60100] hover:bg-[#A60100] active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-50 transition-all"
        >
          <Download className="w-4 h-4" />
          保存图片
        </button>
      </div>
    </BottomSheetModal>
  );
};
