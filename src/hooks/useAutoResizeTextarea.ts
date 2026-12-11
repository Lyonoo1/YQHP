import { useLayoutEffect, useRef, type RefObject } from 'react';

interface UseAutoResizeTextareaOptions {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  minHeight: number;
  maxHeight: number;
}

function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

/**
 * Reflow-minimal auto-resize hook for comment/chat textareas.
 * Avoids resetting `style.height = 'auto'` on every keystroke when typing within a single line
 * or after reaching `maxHeight`, preventing redundant full-page layout reflows on mobile WebKit.
 */
export function useAutoResizeTextarea({
  textareaRef,
  value,
  minHeight,
  maxHeight,
}: UseAutoResizeTextareaOptions): void {
  const prevRef = useRef<{
    height: number;
    length: number;
    newlines: number;
    minHeight: number;
    maxHeight: number;
  }>({
    height: -1,
    length: 0,
    newlines: 0,
    minHeight: -1,
    maxHeight: -1,
  });

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;

    const prev = prevRef.current;
    const nextLen = value.length;
    const nextNewlines = countNewlines(value);
    const boundsChanged = prev.minHeight !== minHeight || prev.maxHeight !== maxHeight;

    const applyHeight = (h: number) => {
      if (prev.height !== h) {
        el.style.height = `${h}px`;
        prev.height = h;
      }
      prev.length = nextLen;
      prev.newlines = nextNewlines;
      prev.minHeight = minHeight;
      prev.maxHeight = maxHeight;
    };

    // Fixed single-line height or empty content: zero scrollHeight measurement needed.
    if (minHeight >= maxHeight || nextLen === 0) {
      applyHeight(minHeight);
      return;
    }

    const isGrowing =
      !boundsChanged &&
      prev.height >= minHeight &&
      nextLen >= prev.length &&
      nextNewlines >= prev.newlines;

    if (isGrowing) {
      // Already capped at maxHeight and only adding characters — skip DOM read & write completely.
      if (prev.height >= maxHeight) {
        prev.length = nextLen;
        prev.newlines = nextNewlines;
        return;
      }
      // Without setting height='auto', scrollHeight still reflects overflow onto a new wrapped line.
      const scrollH = el.scrollHeight;
      if (scrollH <= prev.height + 1) {
        prev.length = nextLen;
        prev.newlines = nextNewlines;
        return;
      }
      applyHeight(Math.min(Math.max(scrollH, minHeight), maxHeight));
      return;
    }

    // Shrinking while already at minHeight and bounds unchanged: cannot shrink any further.
    if (!boundsChanged && prev.height === minHeight) {
      prev.length = nextLen;
      prev.newlines = nextNewlines;
      return;
    }

    // Measure exact height only when shrinking from multi-line or when min/max bounds changed.
    el.style.height = `${minHeight}px`;
    const measured = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = `${measured}px`;
    prev.height = measured;
    prev.length = nextLen;
    prev.newlines = nextNewlines;
    prev.minHeight = minHeight;
    prev.maxHeight = maxHeight;
  }, [textareaRef, value, minHeight, maxHeight]);
}
