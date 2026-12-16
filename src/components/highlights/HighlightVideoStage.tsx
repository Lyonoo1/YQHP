import React, { useEffect, useRef, useState } from 'react';
import { Play, Volume2, VolumeX } from 'lucide-react';
import { getHighlightsBasePath } from '../../lib/highlightsApi';
import {
  buildHighlightMediaUrl,
  formatHighlightDuration,
} from '../../shared/highlightsRules';
import type { HighlightMediaRecord } from '../../shared/types';

interface HighlightVideoStageProps {
  media: HighlightMediaRecord;
  isActive: boolean;
  muted: boolean;
  onToggleMuted: () => void;
}

export const HighlightVideoStage: React.FC<HighlightVideoStageProps> = ({
  media,
  isActive,
  muted,
  onToggleMuted,
}) => {
  const basePath = getHighlightsBasePath();
  const src = buildHighlightMediaUrl(media.filename, basePath);
  const poster = media.posterFilename
    ? buildHighlightMediaUrl(media.posterFilename, basePath)
    : undefined;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(media.durationSec ?? 0);
  const [seeking, setSeeking] = useState(false);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!isActive) {
      v.pause();
      setPaused(true);
      return;
    }
    v.muted = muted;
    const playPromise = v.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (!v.muted) {
          v.muted = true;
          void v.play().catch(() => setPaused(true));
        } else {
          setPaused(true);
        }
      });
    }
  }, [isActive, src]);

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
    <div className="relative w-full h-full flex items-center justify-center">
      <video
        ref={videoRef}
        src={isActive ? src : undefined}
        poster={poster}
        playsInline
        loop
        muted={muted}
        preload={isActive ? 'auto' : 'none'}
        onClick={togglePlay}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          if (!seeking) setCurrentTime(e.currentTarget.currentTime);
        }}
        className="max-w-full max-h-full w-auto h-auto object-contain select-none"
      />

      {paused && isActive && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label="播放视频"
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-full bg-black/55 backdrop-blur-sm ring-1 ring-white/25 text-white flex items-center justify-center active:scale-95 transition-transform"
        >
          <Play className="w-7 h-7 fill-white ml-1" />
        </button>
      )}

      {isActive && (
        <div
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="absolute left-4 right-4 bottom-[calc(env(safe-area-inset-bottom,0px)+14px)] z-30 flex items-center gap-2.5"
        >
          <span className="text-[11px] font-medium text-white/85 tabular-nums w-9 text-right">
            {formatHighlightDuration(currentTime)}
          </span>
          <input
            type="range"
            aria-label="视频播放进度"
            min={0}
            max={Math.max(duration, 0.1)}
            step={0.1}
            value={Math.min(currentTime, Math.max(duration, 0.1))}
            onMouseDown={() => setSeeking(true)}
            onTouchStart={() => setSeeking(true)}
            onChange={(e) => {
              const next = Number(e.target.value);
              setCurrentTime(next);
              if (videoRef.current) videoRef.current.currentTime = next;
            }}
            onMouseUp={() => setSeeking(false)}
            onTouchEnd={() => setSeeking(false)}
            className="flex-1 h-1 accent-[#C60100] cursor-pointer"
          />
          <span className="text-[11px] font-medium text-white/70 tabular-nums w-9">
            {formatHighlightDuration(duration)}
          </span>
          <button
            type="button"
            onClick={onToggleMuted}
            aria-label={muted ? '取消静音' : '静音'}
            className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      )}
    </div>
  );
};
