export interface SmoothDrainParams {
  pendingCodePoints: number;
  dtMs: number;
  carry: number;
  streamFinished: boolean;
}

export interface SmoothDrainResult {
  take: number;
  nextCarry: number;
}

const MIN_DT_MS = 4;
const MAX_DT_MS = 64;
const BASE_CHARS_PER_SEC = 22;
const QUEUE_GAIN_PER_CHAR = 0.65;
const FINISH_BOOST_MULTIPLIER = 1.25;
const FINISH_MIN_CHARS_PER_SEC = 40;
const MAX_CHARS_PER_SEC = 145;

/**
 * Computes how many Unicode code points to reveal on the current animation frame
 * so bursty SSE LLM chunks render as a calm, fluid 60fps stream.
 */
export function stepSmoothDrain(params: SmoothDrainParams): SmoothDrainResult {
  const pending = Math.max(0, Math.floor(params.pendingCodePoints));
  if (pending === 0) {
    return { take: 0, nextCarry: 0 };
  }

  const clampedDt = Math.max(MIN_DT_MS, Math.min(MAX_DT_MS, Number.isFinite(params.dtMs) ? params.dtMs : 16.67));
  const safeCarry = Number.isFinite(params.carry) && params.carry > 0 ? params.carry : 0;

  let charsPerSec = BASE_CHARS_PER_SEC + pending * QUEUE_GAIN_PER_CHAR;
  if (params.streamFinished) {
    charsPerSec = Math.max(FINISH_MIN_CHARS_PER_SEC, charsPerSec * FINISH_BOOST_MULTIPLIER);
  }
  charsPerSec = Math.min(MAX_CHARS_PER_SEC, charsPerSec);

  const budget = safeCarry + (charsPerSec * clampedDt) / 1000;
  const take = Math.min(pending, Math.floor(budget));
  const nextCarry = take >= pending ? 0 : budget - take;

  return { take, nextCarry };
}

/**
 * Splits a string at an exact Unicode code-point boundary so emoji and surrogate
 * pairs are never severed mid-character during smooth streaming.
 */
export function sliceByCodePoints(text: string, count: number): { head: string; rest: string } {
  if (!text || count <= 0) {
    return { head: '', rest: text };
  }

  let codePointsSeen = 0;
  let utf16Index = 0;
  while (utf16Index < text.length && codePointsSeen < count) {
    const code = text.codePointAt(utf16Index);
    utf16Index += code !== undefined && code > 0xffff ? 2 : 1;
    codePointsSeen += 1;
  }

  return {
    head: text.slice(0, utf16Index),
    rest: text.slice(utf16Index),
  };
}

/**
 * Counts Unicode code points without allocating an intermediate array on hot paths.
 */
export function countCodePoints(text: string): number {
  let count = 0;
  let i = 0;
  while (i < text.length) {
    const code = text.codePointAt(i);
    i += code !== undefined && code > 0xffff ? 2 : 1;
    count += 1;
  }
  return count;
}
