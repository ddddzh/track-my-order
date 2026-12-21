import { useCallback, useEffect, useRef, useState } from 'react';

async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function useCopyFeedback<K extends string = 'copied'>(
  durationMs = 1800,
  resetDep?: unknown,
): {
  copiedKey: K | null;
  markCopied: (key: K) => void;
  copyWithFeedback: (key: K, value: string) => Promise<boolean>;
} {
  const [copiedKey, setCopiedKey] = useState<K | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setCopiedKey(null);
    clearTimer();
  }, [resetDep, clearTimer]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const markCopied = useCallback(
    (key: K) => {
      setCopiedKey(key);
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopiedKey(null);
      }, durationMs);
    },
    [clearTimer, durationMs],
  );

  const copyWithFeedback = useCallback(
    async (key: K, value: string): Promise<boolean> => {
      const ok = await copyTextSafely(value);
      if (ok) markCopied(key);
      return ok;
    },
    [markCopied],
  );

  return { copiedKey, markCopied, copyWithFeedback };
}
