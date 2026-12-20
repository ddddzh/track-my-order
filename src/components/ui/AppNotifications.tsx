import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
} from 'react';
import { AlertCircle, Check, Info, X } from 'lucide-react';
import type { ToastAction } from '../../store/storeTypes';
import {
  buildNotificationMotionStyle,
  useNotificationPresence,
  useNotificationSwipe,
  useToastAutoDismiss,
  type NotificationExitOrigin,
  type NotificationPhase,
} from './notifications/useNotificationMotion';

export interface AppNotificationsProps {
  errorMessage: string | null;
  toastMessage: string | null;
  toastAction: ToastAction | null;
  toastSeq: number;
  closeLabel: string;
  onClearError: () => void;
  onClearToast: () => void;
}

interface ToastPayload {
  message: string;
  action: ToastAction | null;
}

function getMotionAnimationClass(phase: NotificationPhase, isDragging: boolean): string {
  if (phase === 'exiting') return 'animate-notification-out';
  if (phase === 'entering' && !isDragging) return 'animate-notification-in';
  return '';
}

function ErrorNotificationCard({
  message,
  closeLabel,
  phase,
  exitOrigin,
  onDragStart,
  onAnimationEnd,
  onDismiss,
}: {
  message: string;
  closeLabel: string;
  phase: NotificationPhase;
  exitOrigin: NotificationExitOrigin;
  onDragStart: () => void;
  onAnimationEnd: (event: React.AnimationEvent<HTMLDivElement>) => void;
  onDismiss: (offsetY?: number, opacity?: number) => void;
}) {
  const isExiting = phase === 'exiting';
  const { isDragging, dragOffsetY, dragOpacity, swipeHandlers } = useNotificationSwipe({
    disabled: isExiting,
    onDragStart,
    onDismiss: (offsetY, opacity) => onDismiss(offsetY, opacity),
  });

  const motionClass = getMotionAnimationClass(phase, isDragging);
  const motionStyle = buildNotificationMotionStyle({
    phase,
    isDragging,
    dragOffsetY,
    dragOpacity,
    exitOrigin,
  });

  return (
    <div
      role="alert"
      aria-live="assertive"
      aria-atomic="true"
      onAnimationEnd={onAnimationEnd}
      {...swipeHandlers}
      style={motionStyle}
      className={`touch-none select-none flex w-[min(92vw,32rem)] items-start justify-between gap-2.5 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] font-medium text-[#991B1B] shadow-[0_10px_24px_-6px_rgba(153,27,27,0.16),0_2px_6px_rgba(153,27,27,0.08)] ${
        isExiting ? 'pointer-events-none' : 'pointer-events-auto'
      } ${motionClass}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#DC2626] text-white"
        >
          <AlertCircle className="h-3.5 w-3.5" strokeWidth={2.4} />
        </span>
        <span className="min-w-0 break-words leading-snug">{message}</span>
      </div>
      <button
        type="button"
        disabled={isExiting}
        onClick={() => onDismiss(0, 1)}
        aria-label={closeLabel}
        className="shrink-0 rounded-full p-1 text-[#991B1B]/70 transition hover:bg-[#DC2626]/15 hover:text-[#991B1B] disabled:pointer-events-none disabled:opacity-50"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function ToastNotificationCard({
  payload,
  instanceKey,
  closeLabel,
  phase,
  exitOrigin,
  onDragStart,
  onAnimationEnd,
  onDismiss,
}: {
  payload: ToastPayload;
  instanceKey: string;
  closeLabel: string;
  phase: NotificationPhase;
  exitOrigin: NotificationExitOrigin;
  onDragStart: () => void;
  onAnimationEnd: (event: React.AnimationEvent<HTMLDivElement>) => void;
  onDismiss: (offsetY?: number, opacity?: number) => void;
}) {
  const isExiting = phase === 'exiting';
  const hasAction = Boolean(payload.action);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const actionInvokedRef = useRef(false);

  const { isDragging, dragOffsetY, dragOpacity, swipeHandlers } = useNotificationSwipe({
    disabled: isExiting,
    onDragStart,
    onDismiss: (offsetY, opacity) => onDismiss(offsetY, opacity),
  });

  useEffect(() => {
    setIsHovered(false);
    setIsFocused(false);
  }, [instanceKey, isExiting]);

  useToastAutoDismiss({
    active: phase === 'entering' || phase === 'open',
    instanceKey,
    hasAction,
    paused: isHovered || isFocused || isDragging,
    onExpire: () => onDismiss(0, 1),
  });

  const handlePointerEnter = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (isExiting || event.pointerType === 'touch') return;
      setIsHovered(true);
    },
    [isExiting],
  );

  const handlePointerLeave = useCallback(() => {
    setIsHovered(false);
  }, []);

  const handleFocus = useCallback(() => {
    if (isExiting) return;
    setIsFocused(true);
  }, [isExiting]);

  const handleBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
      setIsFocused(false);
    }
  }, []);

  const handleActionClick = useCallback(() => {
    if (isExiting || actionInvokedRef.current || !payload.action) return;
    actionInvokedRef.current = true;
    const runAction = payload.action.onAction;
    onDismiss(0, 1);
    runAction();
  }, [isExiting, payload.action, onDismiss]);

  const motionClass = getMotionAnimationClass(phase, isDragging);
  const motionStyle = buildNotificationMotionStyle({
    phase,
    isDragging,
    dragOffsetY,
    dragOpacity,
    exitOrigin,
  });

  const surfaceClasses = hasAction
    ? 'w-[min(92vw,28rem)] items-start justify-between gap-3 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 text-[#1E40AF] shadow-[0_10px_24px_-6px_rgba(30,64,175,0.16),0_2px_6px_rgba(30,64,175,0.08)]'
    : 'max-w-[min(92vw,28rem)] items-center gap-2.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2 text-[#065F46] shadow-[0_10px_24px_-6px_rgba(6,95,70,0.16),0_2px_6px_rgba(6,95,70,0.08)]';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      onAnimationEnd={onAnimationEnd}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      {...swipeHandlers}
      style={motionStyle}
      className={`touch-none select-none flex text-[13px] font-medium ${surfaceClasses} ${
        isExiting ? 'pointer-events-none' : 'pointer-events-auto'
      } ${motionClass}`}
    >
      <div className={`flex min-w-0 gap-2.5 ${hasAction ? 'items-start' : 'items-center'}`}>
        <span
          aria-hidden="true"
          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white ${
            hasAction ? 'mt-0.5 bg-[#2563EB]' : 'bg-[#10B981]'
          }`}
        >
          {hasAction ? (
            <Info className="h-3.5 w-3.5" strokeWidth={2.4} />
          ) : (
            <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
          )}
        </span>
        <span className="min-w-0 break-words leading-snug">{payload.message}</span>
      </div>

      {payload.action && (
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={isExiting}
            onClick={handleActionClick}
            className="shrink-0 rounded-full bg-[#1D4ED8] px-3 py-1 text-[12px] font-semibold text-white transition hover:bg-[#1E40AF] disabled:pointer-events-none disabled:opacity-60"
          >
            {payload.action.label}
          </button>
          <button
            type="button"
            disabled={isExiting}
            onClick={() => onDismiss(0, 1)}
            aria-label={closeLabel}
            className="shrink-0 rounded-full p-1 text-[#1E40AF]/70 transition hover:bg-[#2563EB]/15 hover:text-[#1E40AF] disabled:pointer-events-none disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export function AppNotifications({
  errorMessage,
  toastMessage,
  toastAction,
  toastSeq,
  closeLabel,
  onClearError,
  onClearToast,
}: AppNotificationsProps) {
  const toastPayload = useMemo<ToastPayload | null>(
    () => (toastMessage ? { message: toastMessage, action: toastAction } : null),
    [toastMessage, toastAction],
  );
  const toastKey = toastMessage ? `${toastSeq}:${toastMessage}` : null;

  const errorPresence = useNotificationPresence<string>(errorMessage, errorMessage);
  const toastPresence = useNotificationPresence<ToastPayload>(toastPayload, toastKey);

  const { beginExit: beginErrorExit } = errorPresence;
  const { beginExit: beginToastExit } = toastPresence;

  const dismissError = useCallback(
    (offsetY = 0, opacity = 1) => {
      beginErrorExit(offsetY, opacity);
      onClearError();
    },
    [beginErrorExit, onClearError],
  );

  const dismissToast = useCallback(
    (offsetY = 0, opacity = 1) => {
      beginToastExit(offsetY, opacity);
      onClearToast();
    },
    [beginToastExit, onClearToast],
  );

  if (!errorPresence.rendered && !toastPresence.rendered) {
    return null;
  }

  return (
    <div className="pt-notification-safe pointer-events-none fixed inset-x-0 top-0 z-[90] flex flex-col items-center gap-2 px-3">
      {errorPresence.rendered && (
        <ErrorNotificationCard
          key={errorPresence.mountKey}
          message={errorPresence.rendered}
          closeLabel={closeLabel}
          phase={errorPresence.phase}
          exitOrigin={errorPresence.exitOrigin}
          onDragStart={errorPresence.markOpen}
          onAnimationEnd={errorPresence.handleAnimationEnd}
          onDismiss={dismissError}
        />
      )}

      {toastPresence.rendered && (
        <ToastNotificationCard
          key={toastPresence.mountKey}
          payload={toastPresence.rendered}
          instanceKey={toastPresence.mountKey}
          closeLabel={closeLabel}
          phase={toastPresence.phase}
          exitOrigin={toastPresence.exitOrigin}
          onDragStart={toastPresence.markOpen}
          onAnimationEnd={toastPresence.handleAnimationEnd}
          onDismiss={dismissToast}
        />
      )}
    </div>
  );
}
