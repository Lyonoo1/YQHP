import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Share2, Shuffle } from 'lucide-react';
import { uploadTempPoster } from '../../lib/api';
import { copyTextToClipboard } from '../../lib/clipboard';
import { renderHighlightPosterDataUrl } from '../../lib/highlightPosterRenderer';
import { getHighlightsBasePath, highlightsApi } from '../../lib/highlightsApi';
import {
  canNativeShareFile,
  detectPosterEnvironment,
  downloadPosterImage,
  getPosterSaveUiCopy,
  preparePosterAsset,
  sharePosterImage,
  type PosterActionType,
  type PreparedPosterAsset,
} from '../../lib/posterSave';
import { track, usePageView } from '../../lib/track';
import {
  buildHighlightPostShareText,
  buildHighlightPostShareUrl,
} from '../../shared/highlightsRules';
import { pickRandomPosterTheme, type PosterBackdropTheme } from '../../shared/posterThemes';
import type { HighlightPostRecord } from '../../shared/types';
import { BottomSheetModal } from '../BottomSheetModal';

interface HighlightPosterModalProps {
  open: boolean;
  post: HighlightPostRecord | null;
  onClose: () => void;
  onShareCountUpdated?: (postId: string, shareCount: number) => void;
  onToast: (msg: string) => void;
}

export const HighlightPosterModal: React.FC<HighlightPosterModalProps> = ({
  open,
  post,
  onClose,
  onShareCountUpdated,
  onToast,
}) => {
  const [posterAsset, setPosterAsset] = useState<PreparedPosterAsset | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [highlightPoster, setHighlightPoster] = useState(false);
  const highlightTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const lastThemeIdRef = useRef<string | undefined>(undefined);
  const postRef = useRef<HighlightPostRecord | null>(post);
  postRef.current = post;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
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
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || !post?.id) return;
    setCopied(false);
    setPosterAsset(null);
    const nextTheme = pickRandomPosterTheme(lastThemeIdRef.current);
    lastThemeIdRef.current = nextTheme.id;
    setActiveTheme(nextTheme);
  }, [open, post?.id]);

  const postId = post?.id ?? '';
  const postUpdatedAt = post?.updatedAt ?? '';
  const postLikeCount = post?.likeCount ?? 0;
  const postCommentCount = post?.commentCount ?? 0;

  useEffect(() => {
    const currentPost = postRef.current;
    if (!open || !currentPost) return;
    let cancelled = false;
    setGenerating(true);

    renderHighlightPosterDataUrl({ post: currentPost, theme: activeTheme })
      .then((url) => {
        if (!cancelled) {
          const safeTitle = (currentPost.title || currentPost.authorNickname || '集锦').slice(0, 12);
          const fileName = `园区集锦-${safeTitle}.png`;
          setPosterAsset(preparePosterAsset(url, fileName));
        }
      })
      .catch(() => {
        if (!cancelled) onToastRef.current('集锦海报生成失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setGenerating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, postId, postUpdatedAt, postLikeCount, postCommentCount, activeTheme]);

  usePageView('sheet_highlight_poster', {
    pageType: 'sheet',
    active: open && Boolean(post),
  });

  if (!open || !post) return null;

  const shareUrl = buildHighlightPostShareUrl(
    post.id,
    typeof window !== 'undefined' ? window.location.origin : '',
    getHighlightsBasePath(),
  );

  const recordShare = () => {
    void highlightsApi
      .incrementShareCount(post.id)
      .then((res) => {
        onShareCountUpdated?.(post.id, res.shareCount);
      })
      .catch(() => {
        // non-blocking
      });
  };

  const handleCopyLink = async () => {
    const shareText = buildHighlightPostShareText(post, shareUrl);
    const ok = await copyTextToClipboard(shareText);
    if (ok) {
      setCopied(true);
      recordShare();
      track('highlight_share', { method: 'copy_link', post_id: post.id });
      onToast('已复制分享文案与链接，直接粘贴发给球友即可');
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } else {
      onToast('复制失败，请稍后重试');
    }
  };

  const handleShuffleTheme = () => {
    const next = pickRandomPosterTheme(activeTheme.id);
    lastThemeIdRef.current = next.id;
    setActiveTheme(next);
  };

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
    recordShare();
    track(action === 'share' ? 'poster_share' : 'poster_save', { poster_type: 'highlight' });

    if (action === 'download') {
      const result = downloadPosterImage(posterAsset, env);
      if (result.shouldHighlightPoster) triggerPosterHighlight();
      if (result.message) onToast(result.message);
      return;
    }

    const sharePromise = sharePosterImage(posterAsset, env, { uploadPoster: uploadTempPoster });
    setSaving(true);
    void sharePromise
      .then((result) => {
        if (result.shouldHighlightPoster) triggerPosterHighlight();
        if (result.message) onToast(result.message);
      })
      .catch(() => {
        onToast('分享海报失败，请长按海报保存');
      })
      .finally(() => setSaving(false));
  };

  return (
    <BottomSheetModal
      ariaLabel="分享集锦与生成海报"
      onClose={onClose}
      zIndexClass="z-[80]"
      panelClassName="w-full max-w-[460px] max-h-[90dvh] bg-[#F5F6F8] rounded-t-3xl sm:rounded-2xl px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] shadow-2xl flex flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between px-1 pb-2.5 shrink-0">
        <h2 className="text-[16px] font-bold text-[#141518]">分享集锦</h2>
        <button
          type="button"
          onClick={handleShuffleTheme}
          disabled={generating}
          className="h-8 px-2.5 rounded-full bg-white text-[#374151] ring-1 ring-black/[0.06] text-[12px] font-medium inline-flex items-center gap-1 active:scale-95 transition-transform"
        >
          <Shuffle className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
          <span>换配色</span>
        </button>
      </div>

      {/* Poster Preview (keeps previous image mounted during theme shuffle so modal height never jumps) */}
      <div className="flex-1 min-h-0 overflow-y-auto app-scroll flex flex-col items-center py-1">
        {!posterAsset ? (
          <div className="w-full max-w-[320px] aspect-[3/4] rounded-2xl bg-black/10 animate-pulse flex items-center justify-center text-[13px] text-[#6B7280]">
            正在绘制集锦海报…
          </div>
        ) : (
          <img
            src={posterAsset.dataUrl}
            alt="园区集锦锐评分享海报"
            className={`w-full max-w-[320px] rounded-2xl shadow-lg transition-all ${
              highlightPoster ? 'ring-4 ring-[#C60100]/70 scale-[1.01]' : ''
            } ${generating ? 'opacity-75' : 'opacity-100'}`}
          />
        )}
        {uiCopy.hint && (
          <p className="mt-2 text-[11.5px] text-[#6B7280] text-center">{uiCopy.hint}</p>
        )}
      </div>

      {/* Bottom Actions */}
      <div className="pt-3 flex items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="highlight-copy-link-btn"
          onClick={() => void handleCopyLink()}
          className="h-11 px-4 rounded-xl bg-white ring-1 ring-black/[0.08] text-[13.5px] font-semibold text-[#141518] inline-flex items-center justify-center gap-1.5 shrink-0 active:scale-[0.98] transition-transform"
        >
          {copied ? (
            <Check className="w-4 h-4 text-emerald-600" strokeWidth={2.3} />
          ) : (
            <Copy className="w-4 h-4 text-[#6B7280]" strokeWidth={2} />
          )}
          <span>{copied ? '已复制' : '复制链接'}</span>
        </button>
        <button
          type="button"
          disabled={!posterAsset || generating || saving}
          onClick={() => handlePosterAction(uiCopy.primaryAction)}
          className="flex-1 h-11 rounded-xl bg-[#C60100] text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-45"
        >
          {uiCopy.primaryAction === 'share' ? (
            <Share2 className="w-4 h-4" strokeWidth={2} />
          ) : (
            <Download className="w-4 h-4" strokeWidth={2} />
          )}
          <span>{saving ? '处理中…' : uiCopy.primaryLabel}</span>
        </button>
        {uiCopy.secondaryAction && uiCopy.secondaryLabel && (
          <button
            type="button"
            disabled={!posterAsset || generating || saving}
            onClick={() => handlePosterAction(uiCopy.secondaryAction!)}
            className="h-11 px-3.5 rounded-xl bg-white ring-1 ring-black/[0.08] text-[13px] font-semibold text-[#141518] active:scale-[0.98] disabled:opacity-45"
          >
            {uiCopy.secondaryLabel}
          </button>
        )}
      </div>
    </BottomSheetModal>
  );
};
