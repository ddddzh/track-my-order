import type { ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Package,
  PackageCheck,
  RotateCcw,
  Truck,
} from 'lucide-react';
import {
  SECTION_HEADER_PILL_STYLES,
  SECTION_HEADER_TYPOGRAPHY,
  type SectionHeaderTone,
} from '../../lib/stageStyles';
import { useI18n } from '../../i18n';

export interface SectionHeaderA3Props {
  title: string;
  count: number;
  tone: SectionHeaderTone;
  /** Optional custom monochrome SVG icon; defaults to a Lucide icon matched to `tone`. */
  icon?: ReactNode;
  /** Enables F1 collapse/expand toggle when `count > 0` (always suppressed when `count === 0`). */
  collapsible?: boolean;
  /** Current collapsed state (used only when `collapsible && count > 0`). */
  collapsed?: boolean;
  /** Toggle handler when a collapsible non-empty header is clicked. */
  onToggleCollapse?: () => void;
  /** Optional `aria-controls` id pointing to the controlled section body. */
  controlsId?: string;
  /** Optional accessible label override for the collapse/expand button. */
  toggleAriaLabel?: string;
  /** Optional trailing control rendered ONLY when `count > 0` (never rendered when empty). */
  rightSlot?: ReactNode;
  className?: string;
}

function DefaultSectionIcon({
  tone,
  color,
}: {
  tone: SectionHeaderTone;
  color: string;
}) {
  const iconProps = {
    className: 'h-3.5 w-3.5 shrink-0',
    strokeWidth: 2,
    style: { color },
    'aria-hidden': true as const,
  };

  switch (tone) {
    case 'deliveries':
    case 'in_transit':
      return <Truck {...iconProps} />;
    case 'unshipped':
      return <Package {...iconProps} />;
    case 'keep_or_return':
      return <PackageCheck {...iconProps} />;
    case 'expiring_soon':
    case 'needs_review':
      return <AlertTriangle {...iconProps} />;
    case 'return_dropoff':
      return <RotateCcw {...iconProps} />;
    case 'return_processing':
      return <CreditCard {...iconProps} />;
    case 'completed':
      return <CheckCircle2 {...iconProps} />;
    case 'empty':
    default:
      return <Package {...iconProps} />;
  }
}

/**
 * Locked `A3` Section Header primitive:
 * - Typography: `12px`, `font-semibold` (600), `#58585E`, `uppercase`, `tracking-[0.08em]`.
 * - Layout: `[Monochrome Lucide SVG icon]` + `[Title]` + `[Soft semantic count pill]` + `[Rightward 1px hairline]`
 *   (+ optional `F1` collapse chevron when `collapsible && count > 0`).
 * - Empty state (`count === 0`): 100% identical single-line skeleton with faded icon/title + light-gray `0` pill
 *   + faint hairline, and NOTHING on the right (no "All clear", no "✓", no collapse chevron).
 */
export function SectionHeaderA3({
  title,
  count,
  tone,
  icon,
  collapsible = false,
  collapsed = false,
  onToggleCollapse,
  controlsId,
  toggleAriaLabel,
  rightSlot,
  className = '',
}: SectionHeaderA3Props) {
  const { dict } = useI18n();
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  const isEmpty = safeCount === 0;
  const pillStyle = isEmpty
    ? SECTION_HEADER_PILL_STYLES.empty
    : SECTION_HEADER_PILL_STYLES[tone] ?? SECTION_HEADER_PILL_STYLES.empty;

  const isInteractive = !isEmpty && collapsible && Boolean(onToggleCollapse);

  const renderedIcon = icon ? (
    <span
      className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center"
      style={{ color: pillStyle.iconColor }}
      aria-hidden="true"
    >
      {icon}
    </span>
  ) : (
    <DefaultSectionIcon tone={tone} color={pillStyle.iconColor} />
  );

  const coreSkeleton = (
    <>
      {renderedIcon}
      <span
        className={`shrink-0 text-[12px] font-semibold uppercase tracking-[0.08em] leading-none ${
          isEmpty ? 'opacity-45' : ''
        }`}
        style={{
          fontSize: SECTION_HEADER_TYPOGRAPHY.fontSize,
          fontWeight: SECTION_HEADER_TYPOGRAPHY.fontWeight,
          color: SECTION_HEADER_TYPOGRAPHY.color,
          letterSpacing: SECTION_HEADER_TYPOGRAPHY.letterSpacing,
          textTransform: SECTION_HEADER_TYPOGRAPHY.textTransform,
        }}
      >
        {title}
      </span>
      <span
        data-a3-count-pill="true"
        data-a3-empty={isEmpty ? 'true' : 'false'}
        style={{
          backgroundColor: pillStyle.bg,
          color: pillStyle.text,
        }}
        className="inline-flex h-[18px] min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums leading-none"
      >
        {safeCount}
      </span>
      <span
        data-a3-hairline="true"
        aria-hidden="true"
        className="h-px flex-1"
        style={{
          backgroundColor: isEmpty ? 'rgba(60, 60, 67, 0.06)' : 'rgba(60, 60, 67, 0.12)',
        }}
      />
    </>
  );

  if (isEmpty) {
    return (
      <h2
        data-a3-section-header="true"
        data-a3-tone={tone}
        data-a3-empty="true"
        className={`m-0 flex min-h-[24px] w-full items-center gap-2 py-1 ${className}`}
      >
        {coreSkeleton}
      </h2>
    );
  }

  if (isInteractive) {
    const toggleLabel =
      toggleAriaLabel ??
      (collapsed ? dict.orders.archive.expandSection : dict.orders.archive.collapseSection);

    return (
      <div
        data-a3-section-header="true"
        data-a3-tone={tone}
        data-a3-empty="false"
        className={`flex min-h-[24px] w-full items-center gap-2 ${className}`}
      >
        <h2 className="m-0 flex flex-1 min-w-0 items-center">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
            aria-controls={controlsId}
            aria-label={toggleAriaLabel}
            title={toggleLabel}
            className="group flex w-full min-w-0 items-center gap-2 rounded-md py-1 text-left transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/35"
          >
            {coreSkeleton}
            <span
              data-a3-collapse-chevron="true"
              aria-hidden="true"
              className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[#8E8E93] transition-colors group-hover:text-[#58585E]"
            >
              {collapsed ? (
                <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.2} />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" strokeWidth={2.2} />
              )}
            </span>
          </button>
        </h2>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>
    );
  }

  return (
    <div
      data-a3-section-header="true"
      data-a3-tone={tone}
      data-a3-empty="false"
      className={`flex min-h-[24px] w-full items-center gap-2 py-1 ${className}`}
    >
      <h2 className="m-0 flex flex-1 min-w-0 items-center gap-2">{coreSkeleton}</h2>
      {rightSlot && <div className="shrink-0">{rightSlot}</div>}
    </div>
  );
}
