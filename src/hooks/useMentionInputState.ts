import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyMentionSelection,
  detectActiveMentionQuery,
  type ActiveMentionQuery,
  type MentionCandidate,
} from '../shared/mentionRules';

interface UseMentionInputStateOptions {
  text: string;
  candidatesCount: number;
  maxLength?: number;
  onChangeText: (next: string) => void;
  onAfterSelectCursor?: (nextCursor: number) => void;
}

export interface UseMentionInputStateResult {
  cursorPos: number;
  setCursorPos: (pos: number) => void;
  isComposing: boolean;
  activeMention: ActiveMentionQuery | null;
  selectCandidate: (candidate: MentionCandidate) => void;
  handleCompositionStart: (e: React.CompositionEvent<HTMLTextAreaElement>) => void;
  handleCompositionEnd: (e: React.CompositionEvent<HTMLTextAreaElement>) => void;
  handleBlur: () => void;
  handleCursorFromEvent: (e: React.SyntheticEvent<HTMLTextAreaElement>) => void;
  handleTextChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  updateValueAndCursor: (nextValue: string, nextCursor: number) => void;
  setCompositionState: (composing: boolean, startOffset?: number | null) => void;
  resetMentionSession: (nextCursor?: number) => void;
}

/**
 * 统一管理输入框的 `@球友` 提及激活态、IME 组合输入边界与已选定昵称抑制状态：
 * - 记录每次 `compositionStart` 的光标起点，禁止中文拼音组合态跨越此前已存在的普通空格；
 * - 记录本次编辑会话中已通过候选框点选的球友昵称，防止删掉尾随空格紧贴 `@球友|` 时重弹；
 * - 点选候选球友时同步清除组合态，避免在拼音态直接点选后残留 `isComposing`。
 */
export function useMentionInputState({
  text,
  candidatesCount,
  maxLength,
  onChangeText,
  onAfterSelectCursor,
}: UseMentionInputStateOptions): UseMentionInputStateResult {
  const [cursorPos, setCursorPosState] = useState(text.length);
  const [isComposing, setIsComposing] = useState(false);
  const [compositionStartOffset, setCompositionStartOffset] = useState<number | null>(null);
  const [settledNicknames, setSettledNicknames] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const setCursorPos = useCallback((nextPos: number) => {
    setCursorPosState((prev) => (prev === nextPos ? prev : nextPos));
  }, []);

  useEffect(() => {
    if (text.length === 0) {
      setSettledNicknames((prev) => (prev.size === 0 ? prev : new Set()));
      setIsComposing(false);
      setCompositionStartOffset(null);
    }
  }, [text.length]);

  const activeMention = useMemo(() => {
    if (candidatesCount === 0) return null;
    return detectActiveMentionQuery(text, cursorPos, {
      isComposing,
      compositionStartOffset,
      settledNicknames,
    });
  }, [text, cursorPos, isComposing, compositionStartOffset, settledNicknames, candidatesCount]);

  const activeMentionRef = useRef(activeMention);
  activeMentionRef.current = activeMention;
  const textRef = useRef(text);
  textRef.current = text;
  const onChangeTextRef = useRef(onChangeText);
  onChangeTextRef.current = onChangeText;
  const onAfterSelectCursorRef = useRef(onAfterSelectCursor);
  onAfterSelectCursorRef.current = onAfterSelectCursor;

  const selectCandidate = useCallback(
    (candidate: MentionCandidate) => {
      const currentMention = activeMentionRef.current;
      if (!currentMention) return;
      const { nextValue, nextCursor } = applyMentionSelection(
        textRef.current,
        currentMention,
        candidate.nickname,
        maxLength,
      );
      setIsComposing(false);
      setCompositionStartOffset(null);
      setSettledNicknames((prev) => {
        if (prev.has(candidate.nickname)) return prev;
        const next = new Set(prev);
        next.add(candidate.nickname);
        return next;
      });
      onChangeTextRef.current(nextValue);
      setCursorPosState(nextCursor);
      onAfterSelectCursorRef.current?.(nextCursor);
    },
    [maxLength],
  );

  const handleCompositionStart = useCallback(
    (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      const startOffset = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
      setIsComposing(true);
      setCompositionStartOffset(startOffset);
    },
    [],
  );

  const handleCompositionEnd = useCallback(
    (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      setIsComposing(false);
      setCompositionStartOffset(null);
      const nextPos = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
      setCursorPos(nextPos);
    },
    [setCursorPos],
  );

  const handleBlur = useCallback(() => {
    setIsComposing(false);
    setCompositionStartOffset(null);
  }, []);

  const handleCursorFromEvent = useCallback(
    (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
      const nextPos = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
      setCursorPos(nextPos);
    },
    [setCursorPos],
  );

  const handleTextChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      onChangeTextRef.current(e.target.value);
      const nextPos = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
      setCursorPos(nextPos);
    },
    [setCursorPos],
  );

  const updateValueAndCursor = useCallback(
    (nextValue: string, nextCursor: number) => {
      onChangeTextRef.current(nextValue);
      setCursorPos(nextCursor);
    },
    [setCursorPos],
  );

  const setCompositionState = useCallback(
    (composing: boolean, startOffset?: number | null) => {
      setIsComposing(composing);
      setCompositionStartOffset(
        composing ? (typeof startOffset === 'number' ? startOffset : null) : null,
      );
    },
    [],
  );

  const resetMentionSession = useCallback((nextCursor = 0) => {
    setIsComposing(false);
    setCompositionStartOffset(null);
    setSettledNicknames((prev) => (prev.size === 0 ? prev : new Set()));
    setCursorPosState(nextCursor);
  }, []);

  return {
    cursorPos,
    setCursorPos,
    isComposing,
    activeMention,
    selectCandidate,
    handleCompositionStart,
    handleCompositionEnd,
    handleBlur,
    handleCursorFromEvent,
    handleTextChange,
    updateValueAndCursor,
    setCompositionState,
    resetMentionSession,
  };
}
