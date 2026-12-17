import React, { useEffect, useRef, useState } from 'react';
import { FastForward, Play } from 'lucide-react';
import { getHighlightsBasePath } from '../../lib/highlightsApi';
import {
  buildHighlightMediaUrl,
  formatHighlightDuration,
} from '../../shared/highlightsRules';
import type { HighlightMediaRecord } from '../../shared/types';

interface XiaohongshuVideoPlayerProps {
  media: HighlightMediaRecord;
  isActive: boolean;
  muted: boolean;
  onMutedFallback?: () => void;
}

const LONG_PRESS_MS = 220;
const MOVE_CANCEL_PX = 12;

/**
 * 图 3 小红书黑底沉浸视频播放器：
 * - 单击画面切换播放/暂停，暂停态画面正中浮现半透明圆角白色播放三角；
 * - 长按画面 >=220ms 切换 2.0x 倍速播放并在顶部浮现半透明「2.0x 快进中」胶囊，松手恢复 1.0x 且不误暂停；
 * - 紧贴底栏正上方的全宽极细白线进度条（常态 2px，拖拽加粗 4px 并在上方浮现「当前时间 / 总时长」大号预览）；
 * - 非当前视频严格 `preload="none"` 且不挂 src，节约单机公网出口带宽。
 */
export const XiaohongshuVideoPlayer: React.FC<XiaohongshuVideoPlayerProps> = ({
  media,
  isActive,
  muted,
  onMutedFallback,
}) => {
  const basePath = getHighlightsBasePath();
  const videoSrc = buildHighlightMediaUrl(media.filename, basePath);
  const posterSrc = media.posterFilename
    ? buildHighlightMediaUrl(media.posterFilename, basePath)
    : undefined;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const [paused, setPaused] = useState(false);
  const [speeding, setSpeeding] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(media.durationSec ?? 0);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!isActive) {
      v.pause();
      v.playbackRate = 1.0;
      setSpeeding(false);
      setPaused(false);
      return;
    }
    v.muted = muted;
    v.playbackRate = 1.0;
    const playPromise = v.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise
        .then(() => setPaused(false))
        .catch(() => {
          if (!v.muted) {
            v.muted = true;
            onMutedFallback?.();
            void v
              .play()
              .then(() => setPaused(false))
              .catch(() => setPaused(true));
          } else {
            setPaused(true);
          }
        });
    }
  }, [isActive, videoSrc]);

  useEffect(() => {
    const v = videoRef.current;
    if (v) v.muted = muted;
  }, [muted]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
      const v = videoRef.current;
      if (v) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
    };
  }, []);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const stopSpeedUp = () => {
    clearLongPressTimer();
    pressOriginRef.current = null;
    if (speeding) {
      setSpeeding(false);
      if (videoRef.current) videoRef.current.playbackRate = 1.0;
    }
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pressOriginRef.current = { x: e.clientX, y: e.clientY };
    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      const v = videoRef.current;
      if (!v || v.paused) return;
      v.playbackRate = 2.0;
      setSpeeding(true);
      suppressNextClickRef.current = true;
    }, LONG_PRESS_MS);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = pressOriginRef.current;
    if (!origin) return;
    if (
      Math.abs(e.clientX - origin.x) > MOVE_CANCEL_PX ||
      Math.abs(e.clientY - origin.y) > MOVE_CANCEL_PX
    ) {
      clearLongPressTimer();
    }
  };

  const handleStageClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v
        .play()
        .then(() => setPaused(false))
        .catch(() => {});
    } else {
      v.pause();
      setPaused(true);
    }
  };

  const computeTimeFromClientX = (clientX: number): number => {
    const bar = progressBarRef.current;
    const total = duration || videoRef.current?.duration || 0;
    if (!bar || total <= 0) return 0;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * total;
  };

  const handleScrubStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const next = computeTimeFromClientX(e.clientX);
    setScrubbing(true);
    setScrubTime(next);
  };

  const handleScrubMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    e.stopPropagation();
    setScrubTime(computeTimeFromClientX(e.clientX));
  };

  const handleScrubEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    e.stopPropagation();
    const targetTime = computeTimeFromClientX(e.clientX);
    if (videoRef.current && Number.isFinite(targetTime)) {
      videoRef.current.currentTime = targetTime;
      setCurrentTime(targetTime);
    }
    setScrubbing(false);
  };

  const effectiveDuration = duration > 0 ? duration : 0;
  const displayedTime = scrubbing ? scrubTime : currentTime;
  const progressPct =
    effectiveDuration > 0 ? Math.min(100, Math.max(0, (displayedTime / effectiveDuration) * 100)) : 0;

  return (
    <div className="relative w-full h-full bg-black flex flex-col justify-end select-none">
      {/* 视频播放主舞台 */}
      <div
        data-testid="xhs-video-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={stopSpeedUp}
        onPointerCancel={stopSpeedUp}
        onPointerLeave={stopSpeedUp}
        onContextMenu={(e) => e.preventDefault()}
        onClick={handleStageClick}
        className="absolute inset-0 flex items-center justify-center cursor-pointer"
      >
        {isActive ? (
          <video
            ref={videoRef}
            src={videoSrc}
            poster={posterSrc}
            playsInline
            loop
            preload="metadata"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDuration(d);
            }}
            onTimeUpdate={(e) => {
              if (!scrubbing) setCurrentTime(e.currentTarget.currentTime);
            }}
            onPlay={() => setPaused(false)}
            onPause={() => setPaused(true)}
            className="w-full h-full object-contain bg-black"
          />
        ) : posterSrc ? (
          <img
            src={posterSrc}
            alt="视频封面"
            referrerPolicy="no-referrer"
            className="w-full h-full object-contain bg-black"
          />
        ) : (
          <div className="w-full h-full bg-black" />
        )}

        {/* 顶部 2.0x 倍速胶囊 */}
        {speeding && (
          <div
            data-testid="xhs-video-speed-badge"
            className="pointer-events-none absolute top-[max(68px,calc(env(safe-area-inset-top,0px)+58px))] left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/60 backdrop-blur-md text-white text-[12px] font-semibold inline-flex items-center gap-1.5 ring-1 ring-white/15"
          >
            <FastForward className="w-3.5 h-3.5 fill-white" aria-hidden="true" />
            <span className="tabular-nums">2.0x 快进中</span>
          </div>
        )}

        {/* 暂停态居中半透明圆角白色播放图标 */}
        {paused && !speeding && (
          <span
            data-testid="xhs-video-pause-icon"
            aria-label="点击继续播放"
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-16 h-16 rounded-full bg-black/35 backdrop-blur-[2px] flex items-center justify-center text-white/90 shadow-lg"
          >
            <Play className="w-8 h-8 fill-white/90 ml-1" />
          </span>
        )}
      </div>

      {/* 拖拽时间大号预览（仅拖拽进度条时浮现） */}
      {scrubbing && (
        <div
          data-testid="xhs-video-scrub-preview"
          className="pointer-events-none relative z-30 mb-6 flex justify-center"
        >
          <div className="px-4 py-1.5 rounded-full bg-black/65 backdrop-blur-md text-[18px] font-semibold tabular-nums tracking-tight">
            <span className="text-white">{formatHighlightDuration(scrubTime)}</span>
            <span className="text-white/45 mx-1.5">/</span>
            <span className="text-white/65">{formatHighlightDuration(effectiveDuration)}</span>
          </div>
        </div>
      )}

      {/* 图 3 紧贴黑色底栏正上方的全宽极细白线拖拽进度条 */}
      <div
        ref={progressBarRef}
        data-testid="xhs-video-progress-bar"
        onPointerDown={handleScrubStart}
        onPointerMove={handleScrubMove}
        onPointerUp={handleScrubEnd}
        onPointerCancel={handleScrubEnd}
        onClick={(e) => e.stopPropagation()}
        className="relative z-30 w-full h-5 flex items-end cursor-pointer touch-none"
      >
        <div
          className={`relative w-full transition-all duration-150 ${
            scrubbing ? 'h-[4px] bg-white/35' : 'h-[2px] bg-white/25'
          }`}
        >
          <div
            style={{ width: `${progressPct}%` }}
            className="relative h-full bg-white transition-[width] duration-75"
          >
            <span
              className={`absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 rounded-full bg-white shadow transition-all ${
                scrubbing ? 'w-3 h-3' : 'w-1.5 h-1.5'
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
