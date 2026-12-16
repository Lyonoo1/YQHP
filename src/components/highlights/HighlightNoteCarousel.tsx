import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getHighlightsBasePath } from '../../lib/highlightsApi';
import {
  buildHighlightMediaUrl,
  formatHighlightDuration,
} from '../../shared/highlightsRules';
import type { HighlightMediaRecord } from '../../shared/types';

interface HighlightNoteCarouselProps {
  media: HighlightMediaRecord[];
  onOpenFullscreen: (index: number) => void;
}

interface InlineNoteVideoProps {
  item: HighlightMediaRecord;
  isCurrent: boolean;
  muted: boolean;
  onToggleMuted: () => void;
}

const InlineNoteVideo: React.FC<InlineNoteVideoProps> = ({
  item,
  isCurrent,
  muted,
  onToggleMuted,
}) => {
  const basePath = getHighlightsBasePath();
  const src = buildHighlightMediaUrl(item.filename, basePath);
  const poster = item.posterFilename
    ? buildHighlightMediaUrl(item.posterFilename, basePath)
    : undefined;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(item.durationSec ?? 0);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!isCurrent) {
      v.pause();
      setPaused(true);
      return;
    }
    v.muted = muted;
    const p = v.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (!v.muted) {
          v.muted = true;
          void v.play().catch(() => setPaused(true));
        } else {
          setPaused(true);
        }
      });
    }
  }, [isCurrent, src]);

  useEffect(() => {
    const v = videoRef.current;
    if (v) v.muted = muted;
  }, [muted]);

  useEffect(() => {
    return () => {
      const v = videoRef.current;
      if (v) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
    };
  }, []);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().then(() => setPaused(false)).catch(() => {});
    } else {
      v.pause();
      setPaused(true);
    }
  };

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-[#0F1014]">
      <video
        ref={videoRef}
        src={isCurrent ? src : undefined}
        poster={poster}
        playsInline
        loop
        muted={muted}
        preload={isCurrent ? 'auto' : 'none'}
        onClick={togglePlay}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        className="w-full max-h-[58dvh] object-contain"
      />

      {paused && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label="播放视频"
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-black/50 backdrop-blur-sm ring-1 ring-white/25 text-white flex items-center justify-center active:scale-95"
        >
          <Play className="w-5 h-5 fill-white ml-0.5" />
        </button>
      )}

      {/* Compact Video Scrubber + Mute */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-x-3 bottom-2.5 flex items-center gap-2 bg-black/45 backdrop-blur-sm rounded-full px-2.5 py-1"
      >
        <span className="text-[10px] font-medium text-white/90 tabular-nums w-7 text-right">
          {formatHighlightDuration(currentTime)}
        </span>
        <input
          type="range"
          aria-label="视频进度"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.1}
          value={Math.min(currentTime, Math.max(duration, 0.1))}
          onChange={(e) => {
            const next = Number(e.target.value);
            setCurrentTime(next);
            if (videoRef.current) videoRef.current.currentTime = next;
          }}
          className="flex-1 h-1 accent-[#C60100] cursor-pointer"
        />
        <span className="text-[10px] text-white/75 tabular-nums w-7">
          {formatHighlightDuration(duration)}
        </span>
        <button
          type="button"
          onClick={onToggleMuted}
          aria-label={muted ? '取消静音' : '静音'}
          className="w-6 h-6 rounded-full text-white flex items-center justify-center shrink-0"
        >
          {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
};

export const HighlightNoteCarousel: React.FC<HighlightNoteCarouselProps> = ({
  media,
  onOpenFullscreen,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveIndex(0);
    if (scrollerRef.current) scrollerRef.current.scrollLeft = 0;
  }, [media.map((m) => m.id).join(',')]);

  if (!media || media.length === 0) return null;

  const basePath = getHighlightsBasePath();
  const count = media.length;

  const scrollToIndex = (nextIdx: number) => {
    const clamped = Math.min(Math.max(0, nextIdx), count - 1);
    setActiveIndex(clamped);
    const el = scrollerRef.current;
    if (el) {
      el.scrollTo({ left: clamped * el.clientWidth, behavior: 'smooth' });
    }
  };

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el || el.clientWidth <= 0) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    if (idx !== activeIndex && idx >= 0 && idx < count) {
      setActiveIndex(idx);
    }
  };

  return (
    <div className="relative w-full bg-[#F5F5F7]">
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        className="w-full flex overflow-x-auto snap-x snap-mandatory no-scrollbar items-center"
      >
        {media.map((item, idx) => {
          const src = buildHighlightMediaUrl(item.filename, basePath);
          const isVideo = item.kind === 'video';
          const isTallImage =
            !isVideo &&
            Boolean(item.width && item.height && item.height / item.width > 1.45);
          const isTinyImage = !isVideo && Boolean(item.width && item.width < 320);
          const imgStyle = isTinyImage && item.width
            ? { maxWidth: `${Math.round(item.width * 1.5)}px` }
            : undefined;
          return (
            <div
              key={item.id}
              className={`w-full shrink-0 snap-center flex items-center justify-center overflow-hidden ${
                isVideo
                  ? 'bg-[#0F1014] min-h-[240px] max-h-[62dvh]'
                  : isTinyImage
                    ? 'bg-[#F5F5F7] py-6'
                    : 'bg-[#F5F5F7]'
              }`}
            >
              {isVideo ? (
                <InlineNoteVideo
                  item={item}
                  isCurrent={idx === activeIndex}
                  muted={muted}
                  onToggleMuted={() => setMuted((m) => !m)}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenFullscreen(idx)}
                  aria-label={`全屏查看第 ${idx + 1} 张图片`}
                  className="w-full flex items-center justify-center cursor-zoom-in"
                >
                  <img
                    src={src}
                    alt={`集锦媒体 ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    style={imgStyle}
                    className={
                      isTallImage || isTinyImage
                        ? 'max-w-full max-h-[66dvh] w-auto h-auto object-contain block'
                        : 'w-full max-h-[66dvh] h-auto object-contain block'
                    }
                  />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Top-right 1/N Counter */}
      {count > 1 && (
        <span className="pointer-events-none absolute right-3 top-3 px-2 py-0.5 rounded-full bg-black/50 backdrop-blur-sm text-white text-[11px] font-medium tabular-nums">
          {activeIndex + 1}/{count}
        </span>
      )}

      {/* Desktop prev/next chevrons */}
      {count > 1 && activeIndex > 0 && (
        <button
          type="button"
          onClick={() => scrollToIndex(activeIndex - 1)}
          aria-label="上一项媒体"
          className="hidden sm:flex absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/45 hover:bg-black/65 text-white items-center justify-center"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      )}
      {count > 1 && activeIndex < count - 1 && (
        <button
          type="button"
          onClick={() => scrollToIndex(activeIndex + 1)}
          aria-label="下一项媒体"
          className="hidden sm:flex absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/45 hover:bg-black/65 text-white items-center justify-center"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      )}

      {/* Xiaohongshu-style Dot Indicators below carousel */}
      {count > 1 && (
        <div className="bg-white py-2 flex items-center justify-center gap-1.5">
          {media.map((m, idx) => (
            <button
              key={m.id}
              type="button"
              aria-label={`切换到第 ${idx + 1} 项`}
              onClick={() => scrollToIndex(idx)}
              className={`h-1.5 rounded-full transition-all ${
                idx === activeIndex ? 'w-3.5 bg-[#C60100]' : 'w-1.5 bg-black/15'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
};
