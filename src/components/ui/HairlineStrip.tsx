import type { ReactNode } from 'react';

interface HairlineBoxProps {
  children: ReactNode;
  className?: string;
}

/**
 * Style 5 ultra-light transparent 0.5px hairline micro-frame (zero background fill).
 */
export function HairlineBox({ children, className = '' }: HairlineBoxProps) {
  return (
    <span
      className={`hairline-box inline-flex items-center rounded-[7px] bg-transparent px-2 py-0.5 ${className}`}
    >
      {children}
    </span>
  );
}

interface HairlineStripProps {
  items: Array<ReactNode | null | undefined | false>;
  className?: string;
  cellClassName?: string;
}

/**
 * Style 5 joined transparent 0.5px hairline segmented strip:
 * Frames adjacent metadata fields with thin vertical dividers instead of middot separators.
 * Automatically omits null/undefined/boolean/empty-or-whitespace-string entries
 * (such as `""` produced by `item.variant && <span>...</span>`).
 */
export function HairlineStrip({
  items,
  className = '',
  cellClassName = 'px-2 py-0.5',
}: HairlineStripProps) {
  const valid = items.filter((item): item is ReactNode => {
    if (item === null || item === undefined || typeof item === 'boolean') return false;
    if (typeof item === 'string' && item.trim() === '') return false;
    return true;
  });
  if (valid.length === 0) return null;

  return (
    <div
      data-hairline-strip="true"
      className={`hairline-box inline-flex flex-wrap items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13] ${className}`}
    >
      {valid.map((item, idx) => (
        <span
          key={idx}
          data-hairline-cell="true"
          className={`inline-flex items-center ${cellClassName}`}
        >
          {item}
        </span>
      ))}
    </div>
  );
}
