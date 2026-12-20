import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type AnimationEvent,
  type CSSProperties,
  type PointerEvent,
} from 'react';

export const DEFAULT_TOAST_DURATION_MS = 3200;
export const ACTION_TOAST_DURATION_MS = 9000;
export const MIN_RESUME_DURATION_MS = 1200;
export const EXIT_FALLBACK_TIMEOUT_MS = 280;
export const SWIPE_DISMISS_OFFSET_PX = -32;
export const SWIPE_DISMISS_FLICK_OFFSET_PX = -12;
export const SWIPE_DISMISS_VELOCITY_PX_PER_MS = -0.35;

export type NotificationPhase = 'idle' | 'entering' | 'open' | 'exiting';

export interface NotificationExitOrigin {
  offsetY: number;
  opacity: number;
}

export interface NotificationPresenceState<T> {
  rendered: T | null;
  phase: NotificationPhase;
  mountNonce: number;
  exitOrigin: NotificationExitOrigin;
  lastPropNonNull: boolean;
  lastPropKey: string | number | null;
}

const DEFAULT_EXIT_ORIGIN: NotificationExitOrigin = { offsetY: 0, opacity: 1 };

export function resolveToastDurationMs(hasAction: boolean): number {
  return hasAction ? ACTION_TOAST_DURATION_MS : DEFAULT_TOAST_DURATION_MS;
}

export function computeRemainingDurationOnPause(
  remainingMs: number,
  startedAtMs: number,
  nowMs: number,
): number {
  const elapsed = Math.max(0, nowMs - startedAtMs);
  return Math.max(0, remainingMs - elapsed);
}

export function computeResumedDurationMs(remainingMs: number): number {
  return Math.max(MIN_RESUME_DURATION_MS, Math.max(0, remainingMs));
}

export function computeNotificationDragOffset(rawDeltaY: number): number {
  if (!Number.isFinite(rawDeltaY)) return 0;
  if (rawDeltaY <= 0) {
    return Math.max(-160, Math.round(rawDeltaY));
  }
  return Math.min(22, Math.round(Math.pow(rawDeltaY, 0.72)));
}

export function computeNotificationDragOpacity(offsetY: number): number {
  if (!Number.isFinite(offsetY) || offsetY >= 0) return 1;
  return Math.max(0.35, Number((1 + offsetY / 110).toFixed(3)));
}

export function shouldDismissOnSwipeEnd(offsetY: number, velocityY: number): boolean {
  if (offsetY <= SWIPE_DISMISS_OFFSET_PX) return true;
  return (
    offsetY <= SWIPE_DISMISS_FLICK_OFFSET_PX && velocityY <= SWIPE_DISMISS_VELOCITY_PX_PER_MS
  );
}

export function isInteractiveNotificationTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { closest?: (selector: string) => unknown };
  if (typeof el.closest !== 'function') return false;
  return Boolean(el.closest('button, a, input, select, textarea, [role="button"]'));
}

export function createInitialPresenceState<T>(
  value: T | null,
  instanceKey: string | number | null,
): NotificationPresenceState<T> {
  const isNonNull = value !== null;
  return {
    rendered: value,
    phase: isNonNull ? 'entering' : 'idle',
    mountNonce: isNonNull ? 1 : 0,
    exitOrigin: DEFAULT_EXIT_ORIGIN,
    lastPropNonNull: isNonNull,
    lastPropKey: isNonNull ? instanceKey : null,
  };
}

export function derivePresenceTransition<T>(
  prev: NotificationPresenceState<T>,
  value: T | null,
  instanceKey: string | number | null,
): NotificationPresenceState<T> {
  const isNonNull = value !== null;
  const normalizedKey = isNonNull ? instanceKey : null;

  if (prev.lastPropNonNull === isNonNull && prev.lastPropKey === normalizedKey) {
    return prev;
  }

  if (isNonNull) {
    return {
      rendered: value,
      phase: 'entering',
      mountNonce: prev.mountNonce + 1,
      exitOrigin: DEFAULT_EXIT_ORIGIN,
      lastPropNonNull: true,
      lastPropKey: normalizedKey,
    };
  }

  if (prev.rendered !== null) {
    return {
      ...prev,
      phase: 'exiting',
      lastPropNonNull: false,
      lastPropKey: null,
    };
  }

  return {
    ...prev,
    phase: 'idle',
    exitOrigin: DEFAULT_EXIT_ORIGIN,
    lastPropNonNull: false,
    lastPropKey: null,
  };
}

export function useNotificationPresence<T>(
  value: T | null,
  instanceKey: string | number | null,
): {
  rendered: T | null;
  phase: NotificationPhase;
  mountKey: string;
  exitOrigin: NotificationExitOrigin;
  markOpen: () => void;
  beginExit: (offsetY?: number, opacity?: number) => void;
  handleAnimationEnd: (event: AnimationEvent<HTMLElement>) => void;
} {
  const [state, setState] = useState<NotificationPresenceState<T>>(() =>
    createInitialPresenceState(value, instanceKey),
  );

  const nextState = derivePresenceTransition(state, value, instanceKey);
  if (nextState !== state) {
    setState(nextState);
  }

  const activeState = nextState;

  const completeExit = useCallback(() => {
    setState((prev) =>
      prev.phase === 'exiting'
        ? { ...prev, rendered: null, phase: 'idle', exitOrigin: DEFAULT_EXIT_ORIGIN }
        : prev,
    );
  }, []);

  useEffect(() => {
    if (activeState.phase !== 'exiting') return undefined;
    const fallbackTimer = window.setTimeout(completeExit, EXIT_FALLBACK_TIMEOUT_MS);
    return () => window.clearTimeout(fallbackTimer);
  }, [activeState.phase, activeState.mountNonce, completeExit]);

  const markOpen = useCallback(() => {
    setState((prev) => (prev.phase === 'entering' ? { ...prev, phase: 'open' } : prev));
  }, []);

  const beginExit = useCallback((offsetY = 0, opacity = 1) => {
    setState((prev) => {
      if (!prev.rendered || prev.phase === 'exiting') return prev;
      return {
        ...prev,
        phase: 'exiting',
        exitOrigin: { offsetY, opacity },
      };
    });
  }, []);

  const handleAnimationEnd = useCallback(
    (event: AnimationEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      setState((prev) => {
        if (prev.phase === 'entering') {
          return { ...prev, phase: 'open' };
        }
        if (prev.phase === 'exiting') {
          return { ...prev, rendered: null, phase: 'idle', exitOrigin: DEFAULT_EXIT_ORIGIN };
        }
        return prev;
      });
    },
    [],
  );

  return {
    rendered: activeState.rendered,
    phase: activeState.phase,
    mountKey: String(activeState.mountNonce),
    exitOrigin: activeState.exitOrigin,
    markOpen,
    beginExit,
    handleAnimationEnd,
  };
}

export function useToastAutoDismiss(options: {
  active: boolean;
  instanceKey: string;
  hasAction: boolean;
  paused: boolean;
  onExpire: () => void;
}): void {
  const { active, instanceKey, hasAction, paused, onExpire } = options;
  const remainingRef = useRef<number>(resolveToastDurationMs(hasAction));
  const startedAtRef = useRef<number | null>(null);
  const lastInstanceKeyRef = useRef<string>(instanceKey);
  const wasPausedRef = useRef<boolean>(false);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    if (!active) {
      startedAtRef.current = null;
      wasPausedRef.current = false;
      return undefined;
    }

    const isFreshToast = lastInstanceKeyRef.current !== instanceKey;
    if (isFreshToast) {
      lastInstanceKeyRef.current = instanceKey;
      remainingRef.current = resolveToastDurationMs(hasAction);
      wasPausedRef.current = false;
      startedAtRef.current = null;
    }

    if (paused) {
      if (startedAtRef.current !== null) {
        remainingRef.current = computeRemainingDurationOnPause(
          remainingRef.current,
          startedAtRef.current,
          Date.now(),
        );
        startedAtRef.current = null;
      }
      wasPausedRef.current = true;
      return undefined;
    }

    if (wasPausedRef.current) {
      remainingRef.current = computeResumedDurationMs(remainingRef.current);
      wasPausedRef.current = false;
    }

    const durationMs = Math.max(0, remainingRef.current);
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      startedAtRef.current = null;
      remainingRef.current = 0;
      onExpireRef.current();
    }, durationMs);

    return () => {
      window.clearTimeout(timer);
      if (startedAtRef.current !== null && lastInstanceKeyRef.current === instanceKey) {
        remainingRef.current = computeRemainingDurationOnPause(
          remainingRef.current,
          startedAtRef.current,
          Date.now(),
        );
        startedAtRef.current = null;
      }
    };
  }, [active, instanceKey, hasAction, paused]);
}

export function useNotificationSwipe(options: {
  disabled: boolean;
  onDragStart?: () => void;
  onDismiss: (offsetY: number, opacity: number) => void;
}): {
  isDragging: boolean;
  dragOffsetY: number;
  dragOpacity: number;
  swipeHandlers: {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  };
} {
  const { disabled, onDragStart, onDismiss } = options;
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    offsetY: number;
  } | null>(null);
  const onDragStartRef = useRef(onDragStart);
  onDragStartRef.current = onDragStart;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!disabled) return;
    dragRef.current = null;
    setIsDragging(false);
    setDragOffsetY(0);
  }, [disabled]);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (disabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (isInteractiveNotificationTarget(event.target)) return;
      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        lastY: event.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        offsetY: 0,
      };
      onDragStartRef.current?.();
      setIsDragging(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or unsupported pointer capture environments
      }
    },
    [disabled],
  );

  const onPointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - active.lastTime);
    active.velocityY = (event.clientY - active.lastY) / dt;
    active.lastY = event.clientY;
    active.lastTime = now;
    const nextOffset = computeNotificationDragOffset(event.clientY - active.startY);
    active.offsetY = nextOffset;
    setDragOffsetY(nextOffset);
  }, []);

  const finishDrag = useCallback((event: PointerEvent<HTMLElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic environments
    }

    const finalOffset = active.offsetY;
    const finalVelocity = active.velocityY;
    setIsDragging(false);

    if (shouldDismissOnSwipeEnd(finalOffset, finalVelocity)) {
      setDragOffsetY(0);
      onDismissRef.current(finalOffset, computeNotificationDragOpacity(finalOffset));
      return;
    }
    setDragOffsetY(0);
  }, []);

  return {
    isDragging,
    dragOffsetY,
    dragOpacity: computeNotificationDragOpacity(dragOffsetY),
    swipeHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
    },
  };
}

export function buildNotificationMotionStyle(params: {
  phase: NotificationPhase;
  isDragging: boolean;
  dragOffsetY: number;
  dragOpacity: number;
  exitOrigin: NotificationExitOrigin;
}): CSSProperties | undefined {
  const { phase, isDragging, dragOffsetY, dragOpacity, exitOrigin } = params;
  if (phase === 'exiting') {
    return {
      '--notification-exit-y': `${exitOrigin.offsetY}px`,
      '--notification-exit-opacity': String(exitOrigin.opacity),
    } as CSSProperties;
  }
  if (isDragging) {
    return {
      transform: `translate3d(0, ${dragOffsetY}px, 0)`,
      opacity: dragOpacity,
      transition: 'none',
    };
  }
  if (phase === 'open') {
    return {
      transform: 'translate3d(0, 0, 0)',
      opacity: 1,
      transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease',
    };
  }
  return undefined;
}
