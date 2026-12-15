import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import {
  adjustOffsetForZoom,
  AVATAR_CROP_MAX_ZOOM,
  AVATAR_CROP_MIN_ZOOM,
  clampAvatarZoom,
  clampCropOffset,
  computeBaseImageSize,
  computeSourceCropRect,
  type AvatarCropOffset,
  type AvatarCropRect,
} from '../lib/avatarCrop';
import type { LoadedAvatarSource } from '../lib/avatarUpload';
import { useOverlayBackGuard } from '../lib/useOverlayBackGuard';

export interface AvatarCropViewState {
  zoom: number;
  offset: AvatarCropOffset;
}

interface AvatarCropModalProps {
  source: LoadedAvatarSource;
  initialState?: AvatarCropViewState;
  confirming?: boolean;
  onCancel: () => void;
  onConfirm: (cropRect: AvatarCropRect, viewState: AvatarCropViewState) => void;
}

function getResponsiveFrameSize(): number {
  if (typeof window === 'undefined') return 280;
  const maxByWidth = Math.floor(window.innerWidth * 0.76);
  const maxByHeight = Math.floor(window.innerHeight * 0.44);
  return Math.max(200, Math.min(288, maxByWidth, maxByHeight));
}

export const AvatarCropModal: React.FC<AvatarCropModalProps> = ({
  source,
  initialState,
  confirming = false,
  onCancel,
  onConfirm,
}) => {
  useOverlayBackGuard(true, onCancel, () => !confirming);

  const [frameSize, setFrameSize] = useState<number>(() => getResponsiveFrameSize());
  const [zoom, setZoom] = useState<number>(() =>
    clampAvatarZoom(initialState?.zoom ?? AVATAR_CROP_MIN_ZOOM),
  );
  const [offset, setOffset] = useState<AvatarCropOffset>(() =>
    clampCropOffset(
      initialState?.offset.x ?? 0,
      initialState?.offset.y ?? 0,
      source.naturalWidth,
      source.naturalHeight,
      getResponsiveFrameSize(),
      initialState?.zoom ?? AVATAR_CROP_MIN_ZOOM,
    ),
  );
  const [isDragging, setIsDragging] = useState(false);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    startX: number;
    startY: number;
    startOffset: AvatarCropOffset;
    startPinchDist: number;
    startZoom: number;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startOffset: { x: 0, y: 0 },
    startPinchDist: 0,
    startZoom: 1,
  });

  useEffect(() => {
    const handleResize = () => {
      const nextFrame = getResponsiveFrameSize();
      setFrameSize(nextFrame);
      setOffset((prev) =>
        clampCropOffset(
          prev.x,
          prev.y,
          source.naturalWidth,
          source.naturalHeight,
          nextFrame,
          zoom,
        ),
      );
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [source.naturalHeight, source.naturalWidth, zoom]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirming) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirming, onCancel]);

  const baseSize = useMemo(
    () => computeBaseImageSize(source.naturalWidth, source.naturalHeight, frameSize),
    [frameSize, source.naturalHeight, source.naturalWidth],
  );

  const applyZoom = useCallback(
    (nextZoomRaw: number) => {
      const nextZoom = clampAvatarZoom(nextZoomRaw);
      setZoom((prevZoom) => {
        setOffset((prevOffset) =>
          adjustOffsetForZoom(
            prevOffset,
            prevZoom,
            nextZoom,
            source.naturalWidth,
            source.naturalHeight,
            frameSize,
          ),
        );
        return nextZoom;
      });
    },
    [frameSize, source.naturalHeight, source.naturalWidth],
  );

  const handleReset = () => {
    setZoom(AVATAR_CROP_MIN_ZOOM);
    setOffset({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (confirming) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      gestureRef.current = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        startOffset: offset,
        startPinchDist: 0,
        startZoom: zoom,
      };
      setIsDragging(true);
    } else if (pts.length === 2) {
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      gestureRef.current = {
        mode: 'pinch',
        startX: (pts[0].x + pts[1].x) / 2,
        startY: (pts[0].y + pts[1].y) / 2,
        startOffset: offset,
        startPinchDist: Math.max(10, dist),
        startZoom: zoom,
      };
      setIsDragging(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = Array.from(pointersRef.current.values());
    const g = gestureRef.current;

    if (pts.length === 1 && g.mode === 'pan') {
      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;
      setOffset(
        clampCropOffset(
          g.startOffset.x + dx,
          g.startOffset.y + dy,
          source.naturalWidth,
          source.naturalHeight,
          frameSize,
          zoom,
        ),
      );
    } else if (pts.length >= 2 && g.mode === 'pinch') {
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const nextZoom = clampAvatarZoom(g.startZoom * (dist / g.startPinchDist));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const ratio = nextZoom / g.startZoom;
      const nextOffset = clampCropOffset(
        g.startOffset.x * ratio + (midX - g.startX),
        g.startOffset.y * ratio + (midY - g.startY),
        source.naturalWidth,
        source.naturalHeight,
        frameSize,
        nextZoom,
      );
      setZoom(nextZoom);
      setOffset(nextOffset);
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 0) {
      gestureRef.current.mode = 'none';
      setIsDragging(false);
    } else if (pts.length === 1) {
      gestureRef.current = {
        mode: 'pan',
        startX: pts[0].x,
        startY: pts[0].y,
        startOffset: offset,
        startPinchDist: 0,
        startZoom: zoom,
      };
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (confirming) return;
    e.preventDefault();
    const delta = -e.deltaY * 0.002;
    applyZoom(zoom + delta);
  };

  const handleConfirmClick = () => {
    if (confirming) return;
    const rect = computeSourceCropRect(
      source.naturalWidth,
      source.naturalHeight,
      frameSize,
      zoom,
      offset.x,
      offset.y,
    );
    onConfirm(rect, { zoom, offset });
  };

  const isModified =
    Math.abs(zoom - AVATAR_CROP_MIN_ZOOM) > 0.01 ||
    Math.abs(offset.x) > 0.5 ||
    Math.abs(offset.y) > 0.5;

  const modalNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="截取头像"
      data-testid="avatar-crop-modal"
      className="fixed inset-0 z-[75] bg-[#0B0D12]/96 flex flex-col select-none"
    >
      {/* Header */}
      <div className="w-full max-w-[460px] mx-auto px-5 pt-safe mt-3 pb-2 flex items-center justify-between shrink-0">
        <h3 className="text-[16px] font-semibold text-white">截取头像</h3>
        <button
          type="button"
          onClick={handleReset}
          disabled={!isModified || confirming}
          className="min-h-[40px] inline-flex items-center gap-1 px-2.5 rounded-xl text-[13px] font-medium text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-35 transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>重置</span>
        </button>
      </div>

      {/* Interactive Crop Stage */}
      <div
        data-testid="avatar-crop-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onWheel={handleWheel}
        className={`relative flex-1 w-full overflow-hidden flex items-center justify-center touch-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <img
          src={source.sourceUrl}
          alt="待截取头像原图"
          draggable={false}
          className="pointer-events-none select-none max-w-none block will-change-transform"
          style={{
            width: `${baseSize.width}px`,
            height: `${baseSize.height}px`,
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${zoom})`,
          }}
        />

        {/* Square Crop Frame + Outside Dimming Mask */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl border-2 border-white/95 shadow-[0_0_0_9999px_rgba(0,0,0,0.62)]"
          style={{ width: `${frameSize}px`, height: `${frameSize}px` }}
        >
          {/* Subtle 3x3 framing grid */}
          <div className="absolute inset-0 rounded-[14px] overflow-hidden">
            <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/20" />
            <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/20" />
            <div className="absolute top-1/3 left-0 right-0 h-px bg-white/20" />
            <div className="absolute top-2/3 left-0 right-0 h-px bg-white/20" />
          </div>
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="w-full max-w-[460px] mx-auto px-5 pt-3.5 pb-6 pb-safe space-y-3.5 shrink-0">
        <p className="text-center text-xs text-white/60">
          拖动调整位置，双指或滑块缩放
        </p>

        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="缩小"
            disabled={confirming || zoom <= AVATAR_CROP_MIN_ZOOM}
            onClick={() => applyZoom(zoom - 0.2)}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 active:scale-95 text-white flex items-center justify-center disabled:opacity-35 transition-all shrink-0"
          >
            <ZoomOut className="w-4 h-4" aria-hidden="true" />
          </button>
          <input
            type="range"
            aria-label="缩放比例"
            data-testid="avatar-crop-zoom"
            min={AVATAR_CROP_MIN_ZOOM}
            max={AVATAR_CROP_MAX_ZOOM}
            step={0.01}
            value={zoom}
            disabled={confirming}
            onChange={(e) => applyZoom(Number(e.target.value))}
            className="flex-1 h-2 accent-[#C60100] cursor-pointer"
          />
          <button
            type="button"
            aria-label="放大"
            disabled={confirming || zoom >= AVATAR_CROP_MAX_ZOOM}
            onClick={() => applyZoom(zoom + 0.2)}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 active:scale-95 text-white flex items-center justify-center disabled:opacity-35 transition-all shrink-0"
          >
            <ZoomIn className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            disabled={confirming}
            onClick={onCancel}
            className="min-h-[46px] rounded-xl bg-white/12 hover:bg-white/18 active:scale-[0.98] text-white text-[15px] font-semibold disabled:opacity-50 transition-all"
          >
            取消
          </button>
          <button
            type="button"
            disabled={confirming}
            onClick={handleConfirmClick}
            className="min-h-[46px] rounded-xl bg-[#C60100] hover:bg-[#A00100] active:scale-[0.98] text-white text-[15px] font-semibold disabled:opacity-60 transition-all"
          >
            {confirming ? '处理中...' : '确认裁剪'}
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
};
