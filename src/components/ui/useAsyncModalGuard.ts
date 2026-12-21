import { useCallback, useEffect, useRef, useState } from 'react';

interface AsyncModalGuard {
  submitting: boolean;
  isCurrentSession: (epoch: number) => boolean;
  getCurrentEpoch: () => number;
  createGuardedClose: (onClose: () => void) => () => void;
  runGuardedAsync: <T>(task: (isCurrent: () => boolean) => Promise<T>) => Promise<T | undefined>;
}

/**
 * Prevents cross-record state bleed and mid-flight dismissal races across modal/sheet lifecycles:
 * - Bumps a monotonic session epoch whenever `open` or `identityKey` changes (and on unmount).
 * - Tracks `submitting` synchronously via ref + React state to block double-submits and backdrop/Escape dismissal.
 */
export function useAsyncModalGuard(open: boolean, identityKey: string): AsyncModalGuard {
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const epochRef = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    epochRef.current += 1;
    submittingRef.current = false;
    setSubmitting(false);
    return () => {
      epochRef.current += 1;
      submittingRef.current = false;
    };
  }, [open, identityKey]);

  const getCurrentEpoch = useCallback(() => epochRef.current, []);

  const isCurrentSession = useCallback(
    (epoch: number) => openRef.current && epochRef.current === epoch,
    [],
  );

  const createGuardedClose = useCallback((onClose: () => void) => {
    return () => {
      if (submittingRef.current) return;
      epochRef.current += 1;
      onClose();
    };
  }, []);

  const runGuardedAsync = useCallback(
    async <T>(task: (isCurrent: () => boolean) => Promise<T>): Promise<T | undefined> => {
      if (submittingRef.current) return undefined;
      const startEpoch = epochRef.current;
      submittingRef.current = true;
      setSubmitting(true);
      const isCurrent = () => openRef.current && epochRef.current === startEpoch;
      try {
        return await task(isCurrent);
      } finally {
        if (epochRef.current === startEpoch) {
          submittingRef.current = false;
          setSubmitting(false);
        }
      }
    },
    [],
  );

  return {
    submitting,
    isCurrentSession,
    getCurrentEpoch,
    createGuardedClose,
    runGuardedAsync,
  };
}
