import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface SheetModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** 'sheet' = bottom sheet on mobile, centered modal on desktop; 'drawer' = full-height side panel on desktop */
  variant?: 'sheet' | 'drawer';
  headerAction?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

export function SheetModal({
  open,
  onClose,
  title,
  subtitle,
  variant = 'sheet',
  headerAction,
  footer,
  children,
}: SheetModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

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
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-[2px] transition-opacity"
        onClick={onClose}
      />

      {/* Container */}
      <div
        className={`animate-sheet-up relative z-10 flex w-full flex-col overflow-hidden bg-[#F2F2F7] shadow-2xl ${
          isDrawer
            ? 'h-[94dvh] rounded-t-[24px] sm:h-full sm:max-w-xl sm:rounded-none sm:rounded-l-[22px] lg:max-w-2xl'
            : 'max-h-[92dvh] rounded-t-[24px] sm:max-h-[88vh] sm:max-w-lg sm:rounded-[22px]'
        }`}
      >
        {/* Mobile drag handle */}
        <div className="flex justify-center bg-[#F9F9FB]/90 pt-2.5 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-black/15" />
        </div>

        {/* Sticky translucent iOS header */}
        <div className="ios-glass flex shrink-0 items-center justify-between gap-3 border-b border-black/[0.08] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="truncate text-[17px] font-semibold tracking-tight text-[#1C1C1E]">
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
              onClick={onClose}
              aria-label="关闭"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.06] text-[#6E6E73] transition hover:bg-black/[0.1] active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          {children}
        </div>

        {/* Optional sticky footer */}
        {footer && (
          <div className="ios-glass pb-safe shrink-0 border-t border-black/[0.08] px-4 py-3 sm:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
