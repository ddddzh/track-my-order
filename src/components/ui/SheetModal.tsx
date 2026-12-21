import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n';

interface OpenModalEntry {
  id: symbol;
  getOnClose: () => () => void;
}

const openModalStack: OpenModalEntry[] = [];
let savedBodyOverflow: string | null = null;

function handleGlobalKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  const top = openModalStack[openModalStack.length - 1];
  if (top) {
    e.stopPropagation();
    top.getOnClose()();
  }
}

export function registerOpenModal(entry: OpenModalEntry) {
  if (openModalStack.length === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleGlobalKeyDown);
  }
  openModalStack.push(entry);
}

export function unregisterOpenModal(id: symbol) {
  const idx = openModalStack.findIndex((entry) => entry.id === id);
  if (idx !== -1) {
    openModalStack.splice(idx, 1);
  }
  if (openModalStack.length === 0) {
    document.body.style.overflow = savedBodyOverflow ?? '';
    savedBodyOverflow = null;
    window.removeEventListener('keydown', handleGlobalKeyDown);
  }
}

/**
 * Registers an overlay (SheetModal, Lightbox, etc.) on the shared LIFO modal stack so pressing
 * Escape closes only the topmost overlay and body scroll-lock stays consistent across layers.
 */
export function useModalStackRegistration(open: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const id = Symbol('modal-stack-entry');
    registerOpenModal({
      id,
      getOnClose: () => onCloseRef.current,
    });
    return () => {
      unregisterOpenModal(id);
    };
  }, [open]);
}

interface SheetModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  variant?: 'sheet' | 'drawer';
  dismissDisabled?: boolean;
  headerAction?: ReactNode;
  footer?: ReactNode;
  scrollContainerRef?: RefObject<HTMLDivElement>;
  children: ReactNode;
}

export function SheetModal({
  open,
  onClose,
  title,
  subtitle,
  variant = 'sheet',
  dismissDisabled = false,
  headerAction,
  footer,
  scrollContainerRef,
  children,
}: SheetModalProps) {
  const { dict } = useI18n();
  const titleId = useId();
  const handleDismiss = () => {
    if (dismissDisabled) return;
    onClose();
  };
  useModalStackRegistration(open, handleDismiss);

  if (!open) return null;

  const isDrawer = variant === 'drawer';

  return (
    <div
      className={`fixed inset-0 z-50 flex ${
        isDrawer
          ? 'items-end justify-end sm:items-stretch'
          : 'items-end justify-center sm:items-center sm:p-4'
      }`}
    >
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-[2px] transition-opacity"
        onClick={handleDismiss}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`animate-sheet-up relative z-10 flex w-full flex-col overflow-hidden bg-[#F2F2F7] shadow-2xl ${
          isDrawer
            ? 'h-[94dvh] rounded-t-[24px] sm:h-full sm:max-w-2xl sm:rounded-none sm:rounded-l-[22px] lg:max-w-[780px] xl:max-w-[840px]'
            : 'max-h-[92dvh] rounded-t-[24px] sm:max-h-[88vh] sm:max-w-lg sm:rounded-[22px]'
        }`}
      >
        <div className="flex justify-center bg-[#F9F9FB]/90 pt-2.5 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-black/15" />
        </div>

        <div className="ios-glass flex shrink-0 items-center justify-between gap-3 border-b border-black/[0.08] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="truncate text-[17px] font-semibold tracking-tight text-[#1C1C1E]"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="truncate text-[12px] text-[#8E8E93]">{subtitle}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerAction}
            <button
              type="button"
              disabled={dismissDisabled}
              onClick={handleDismiss}
              aria-label={dict.app.close}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.06] text-[#6E6E73] transition hover:bg-black/[0.1] active:scale-95 disabled:opacity-40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5"
        >
          {children}
        </div>

        {footer && (
          <div className="ios-glass pb-safe shrink-0 border-t border-black/[0.08] px-4 py-3 sm:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
