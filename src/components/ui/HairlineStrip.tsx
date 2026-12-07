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
 * Automatically omits null/undefined/false entries.
 */
export function HairlineStrip({
  items,
  className = '',
  cellClassName = 'px-2 py-0.5',
}: HairlineStripProps) {
  const valid = items.filter((item): item is ReactNode => item !== null && item !== undefined && item !== false);
  if (valid.length === 0) return null;

  return (
    <div
      className={`hairline-box inline-flex flex-wrap items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13] ${className}`}
    >
      {valid.map((item, idx) => (
        <span key={idx} className={`inline-flex items-center ${cellClassName}`}>
          {item}
        </span>
      ))}
    </div>
  );
}
