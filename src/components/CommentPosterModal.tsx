import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Share2, Shuffle } from 'lucide-react';
import { uploadTempPoster } from '../lib/api';
import { track, usePageView } from '../lib/track';
import { renderHupuPosterDataUrl } from '../lib/hupuPosterRenderer';
import {
  canNativeShareFile,
  detectPosterEnvironment,
  downloadPosterImage,
  getPosterSaveUiCopy,
  preparePosterAsset,
  sharePosterImage,
  type PosterActionType,
  type PreparedPosterAsset,
} from '../lib/posterSave';
import type { PlayerStyleTitle } from '../shared/hotCommentTags';
import { pickRandomPosterTheme, type PosterBackdropTheme } from '../shared/posterThemes';
import type { CommentRecord, PlayerSummary } from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';

interface CommentPosterModalProps {
  open: boolean;
  player: PlayerSummary | null;
  comment: CommentRecord | null;
  allPlayerComments?: CommentRecord[];
  authorPlayer?: PlayerSummary | null;
  styleTitle?: PlayerStyleTitle | null;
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
  styleTitle,
  currentDate,
  onClose,
  onToast,
}) => {
  const [posterAsset, setPosterAsset] = useState<PreparedPosterAsset | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [highlightPoster, setHighlightPoster] = useState(false);
  const highlightTimerRef = useRef<number | null>(null);
  const lastThemeIdRef = useRef<string | undefined>(undefined);
  const [activeTheme, setActiveTheme] = useState<PosterBackdropTheme>(() =>
    pickRandomPosterTheme(),
  );

  const env = useMemo(() => detectPosterEnvironment(), []);
  const canShareFile = useMemo(
    () => canNativeShareFile(posterAsset?.file ?? null),
    [posterAsset],
  );
  const uiCopy = useMemo(
    () => getPosterSaveUiCopy({ env, canShareFile }),
    [env, canShareFile],
  );

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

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
      styleTitle,
      theme: activeTheme,
    })
      .then((url) => {
        if (!cancelled) {
          const fileName = `园区亮回复-${player.nickname}-${currentDate}.png`;
          setPosterAsset(preparePosterAsset(url, fileName));
          track('poster_comment_generate', { theme: activeTheme.id });
        }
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

  usePageView('sheet_comment_poster', {
    pageType: 'sheet',
    active: open && Boolean(player && comment),
  });

  if (!open || !player || !comment) return null;

  const triggerPosterHighlight = () => {
    setHighlightPoster(true);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightPoster(false);
      highlightTimerRef.current = null;
    }, 1800);
  };

  const handlePosterAction = (action: PosterActionType) => {
    if (!posterAsset || saving) return;
    track(action === 'share' ? 'poster_share' : 'poster_save', { poster_type: 'comment' });
    if (action === 'download') {
      const result = downloadPosterImage(posterAsset, env);
      if (result.shouldHighlightPoster) {
        triggerPosterHighlight();
      }
      if (result.message) {
        onToast(result.message);
      }
      return;
    }

    // Call sharePosterImage synchronously inside the click handler (before state updates)
    // so iOS Safari / standalone PWA / macOS Safari / Android Chrome preserve transient user activation for navigator.share({ files }).
    const sharePromise = sharePosterImage(posterAsset, env, { uploadPoster: uploadTempPoster });
    setSaving(true);
    void sharePromise
      .then((result) => {
        if (result.shouldHighlightPoster) {
          triggerPosterHighlight();
        }
        if (result.message) {
          onToast(result.message);
        }
      })
      .finally(() => {
        setSaving(false);
      });
  };

  const renderActionIcon = (action: PosterActionType) =>
    action === 'share' ? (
      <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
    ) : (
      <Download className="w-3.5 h-3.5" aria-hidden="true" />
    );

  const posterUrl = posterAsset?.dataUrl ?? null;

  return (
    <BottomSheetModal
      ariaLabel={`分享 ${player.nickname} 的亮回复海报`}
      onClose={onClose}
      zIndexClass="z-[65]"
      panelClassName="w-full max-w-[440px] max-h-[92dvh] bg-[#F5F5F7] rounded-t-[20px] sm:rounded-[20px] px-3.5 pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden"
    >
      <div
        data-sheet-drag-zone="true"
        className="flex items-center justify-between mb-1.5 shrink-0"
      >
        <h2 className="text-[15px] font-bold text-[#141518]">亮回复分享海报</h2>
        <div className="flex items-center shrink-0">
          <button
            type="button"
            data-testid="poster-shuffle-bg"
            onClick={handleShuffleTheme}
            aria-label={`随机切换海报背景，当前：${activeTheme.label}`}
            className="h-8 px-2.5 rounded-full bg-white text-[#1D1D1F] hover:bg-[#ECEEF2] active:scale-95 inline-flex items-center gap-1.5 text-xs font-medium transition-all shadow-xs"
          >
            <Shuffle className="w-3.5 h-3.5 text-[#86868B]" aria-hidden="true" />
            <span>换背景</span>
          </button>
        </div>
      </div>

      <div
        data-sheet-no-drag="true"
        className="flex-1 overflow-y-auto app-scroll flex items-center justify-center px-2 py-1.5"
      >
        {generating && !posterUrl ? (
          <div
            style={{ backgroundColor: activeTheme.placeholderBg }}
            className="w-full aspect-[750/840] max-h-[66dvh] rounded-xl flex flex-col items-center justify-center gap-2 text-xs text-white/80 shadow-sm"
          >
            <div className="w-6 h-6 rounded-full border-2 border-white border-t-transparent animate-spin" />
            <span>正在生成亮回复海报...</span>
          </div>
        ) : posterUrl ? (
          <img
            src={posterUrl}
            alt={`园区亮回复：${player.nickname}（${activeTheme.label}）`}
            className={`w-auto max-w-full max-h-[68dvh] rounded-xl shadow-[0_10px_28px_rgba(15,23,42,0.18)] object-contain poster-longpress transition-shadow duration-300 ${
              highlightPoster ? 'ring-2 ring-[#C60100]/80 ring-offset-2 ring-offset-[#F5F5F7]' : ''
            }`}
          />
        ) : null}
      </div>

      <div className="mt-1.5 shrink-0">
        <div className={uiCopy.secondaryAction ? 'flex items-center gap-2' : ''}>
          {uiCopy.secondaryAction && uiCopy.secondaryLabel ? (
            <button
              type="button"
              onClick={() => handlePosterAction(uiCopy.secondaryAction!)}
              disabled={!posterAsset || saving}
              className="flex-none px-3.5 h-9 rounded-[10px] bg-white text-[#1D1D1F] hover:bg-[#ECEEF2] active:scale-[0.99] text-[13px] font-medium inline-flex items-center justify-center gap-1.5 shadow-xs border border-black/[0.06] disabled:opacity-50 transition-all"
            >
              {renderActionIcon(uiCopy.secondaryAction)}
              {uiCopy.secondaryLabel}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="poster-share-save-btn"
            onClick={() => handlePosterAction(uiCopy.primaryAction)}
            disabled={!posterAsset || saving}
            className={`${uiCopy.secondaryAction ? 'flex-1' : 'w-full'} h-9 rounded-[10px] bg-[#C60100] hover:bg-[#A60100] active:scale-[0.99] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-50 transition-all`}
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {saving ? '正在处理...' : uiCopy.primaryLabel}
          </button>
        </div>
      </div>
    </BottomSheetModal>
  );
};
