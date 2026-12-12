import type { ReturnStatus, ShipmentRecord, ShipmentStatus } from '../types/domain';
import type { S5aTier } from './returnWindow';

export interface StageSurfaceTheme {
  cardBg: string;
  pillBg: string;
  pillText: string;
  accentText: string;
}

export const ZONE_RAILS = {
  fulfillment: { rail: '#2563EB', accent: '#1D4ED8' },
  delivered: { rail: '#D97706', accent: '#B45309' },
  returns: { rail: '#6D28D9', accent: '#5B21B6' },
} as const;

export const UNSHIPPED_THEME: StageSurfaceTheme = {
  cardBg: '#EBEBF0',
  pillBg: '#DFDFE6',
  pillText: '#52525B',
  accentText: '#1D4ED8',
};

export const SHIPMENT_STAGE_THEMES: Record<ShipmentStatus, StageSurfaceTheme> = {
  pending: {
    cardBg: '#E0F2FE',
    pillBg: '#BAE6FD',
    pillText: '#0369A1',
    accentText: '#1D4ED8',
  },
  shipped: {
    cardBg: '#DBEAFE',
    pillBg: '#BFDBFE',
    pillText: '#1D4ED8',
    accentText: '#1D4ED8',
  },
  delivered: {
    cardBg: '#E6E6EB',
    pillBg: '#D6D6DE',
    pillText: '#48484A',
    accentText: '#48484A',
  },
};

export const DECIDE_THEME: StageSurfaceTheme = {
  cardBg: '#FEF3C7',
  pillBg: '#FDE68A',
  pillText: '#92400E',
  accentText: '#B45309',
};

export const KEPT_THEME: StageSurfaceTheme = {
  cardBg: '#E6E6EB',
  pillBg: '#D6D6DE',
  pillText: '#48484A',
  accentText: '#48484A',
};

export const RETURN_STAGE_THEMES: Record<ReturnStatus, StageSurfaceTheme> = {
  pending: {
    cardBg: '#FAF5FF',
    pillBg: '#F3E8FF',
    pillText: '#7E22CE',
    accentText: '#5B21B6',
  },
  requested: {
    cardBg: '#F3E8FF',
    pillBg: '#E9D5FF',
    pillText: '#6B21A8',
    accentText: '#5B21B6',
  },
  packed: {
    cardBg: '#EDE9FE',
    pillBg: '#DDD6FE',
    pillText: '#5B21B6',
    accentText: '#5B21B6',
  },
  shipped: {
    cardBg: '#E0E7FF',
    pillBg: '#C7D2FE',
    pillText: '#4338CA',
    accentText: '#5B21B6',
  },
  delivered: {
    cardBg: '#DDD6FE',
    pillBg: '#C4B5FD',
    pillText: '#3730A3',
    accentText: '#5B21B6',
  },
  return_completed: {
    cardBg: '#C7D2FE',
    pillBg: '#A5B4FC',
    pillText: '#312E81',
    accentText: '#5B21B6',
  },
  refunded: {
    cardBg: '#E6E6EB',
    pillBg: '#D6D6DE',
    pillText: '#48484A',
    accentText: '#48484A',
  },
};

// ============================================================================
// Unified Groups 1–5 Design Palette (Single Source of Truth)
// ============================================================================

/** S3d future unreached step opacity on dot-rails */
export const S3D_FUTURE_OPACITY = 0.22;

/**
 * Converts a 6-digit hex color (e.g. `#2563EB`) to `rgba(r, g, b, alpha)`.
 * Used to compute exact S3d 22% opacity future step colors.
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return hex;
  }
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export type StepperPaletteKey =
  | 'delivery_ordered'
  | 'delivery_in_transit'
  | 'return_dropoff_pending_request'
  | 'return_dropoff_requested'
  | 'return_dropoff_packed'
  | 'return_dropoff_pending_return'
  | 'return_processing_in_transit'
  | 'return_processing_delivered'
  | 'return_processing_processed'
  | 'return_processing_pending_refund';

export interface StepperStageStyle {
  /** S2a active soft pastel fill (borderless flat status tag, zero drop shadow) */
  tagBg: string;
  /** S2a active deep semantic text */
  tagText: string;
  /** Solid semantic dot & reached rail color */
  dotColor: string;
  /** S3d 22% opacity of this future step's stage color */
  futureColor: string;
  /** Channel icon monochrome/semantic tint */
  iconColor: string;
}

function makeStepperStyle(
  tagBg: string,
  tagText: string,
  dotColor: string,
  iconColor: string = dotColor,
): StepperStageStyle {
  return {
    tagBg,
    tagText,
    dotColor,
    futureColor: hexToRgba(dotColor, S3D_FUTURE_OPACITY),
    iconColor,
  };
}

/**
 * Single source of truth for S2a active flat status tags, S3d 22% future step dots/rails,
 * and unified Return purple (Drop-off) / indigo (Processing) across BOTH Mail & In-Store (S1).
 */
export const STEPPER_STAGE_STYLES: Record<StepperPaletteKey, StepperStageStyle> = {
  // Deliveries (2-step): Ordered -> In Transit
  delivery_ordered: makeStepperStyle('#E0F2FE', '#0369A1', '#0284C7', '#0369A1'),
  delivery_in_transit: makeStepperStyle('#DBEAFE', '#1D4ED8', '#2563EB', '#2563EB'),

  // Return Drop-off — Mail (3-step) & In-Store S1 (1-step): Unified Return Purple
  return_dropoff_pending_request: makeStepperStyle('#F3E8FF', '#7E22CE', '#9333EA', '#7E22CE'),
  return_dropoff_requested: makeStepperStyle('#F3E8FF', '#6B21A8', '#7E22CE', '#7E22CE'),
  return_dropoff_packed: makeStepperStyle('#EDE9FE', '#5B21B6', '#6D28D9', '#6D28D9'),
  return_dropoff_pending_return: makeStepperStyle('#F3E8FF', '#7E22CE', '#7E22CE', '#7E22CE'),

  // Return Processing — Mail (3-step) & In-Store S1 (1-step): Unified Return Indigo
  return_processing_in_transit: makeStepperStyle('#E0E7FF', '#4338CA', '#4F46E5', '#4338CA'),
  return_processing_delivered: makeStepperStyle('#E0E7FF', '#3730A3', '#4338CA', '#4338CA'),
  return_processing_processed: makeStepperStyle('#C7D2FE', '#312E81', '#3730A3', '#3730A3'),
  return_processing_pending_refund: makeStepperStyle('#E0E7FF', '#4338CA', '#4338CA', '#4338CA'),
};

export function getStepperStageStyle(key: StepperPaletteKey): StepperStageStyle {
  return STEPPER_STAGE_STYLES[key];
}

export type CompletedOutcomeKey =
  | 'keep_all'
  | 'mail_return'
  | 'in_store_return'
  | 'mixed_return'
  | 'cancelled';

export interface FlatTagStyle {
  bg: string;
  text: string;
}

/** Terminal flat outcome tags for Completed orders (0-step, no dot rail, borderless, zero shadow) */
export const COMPLETED_OUTCOME_STYLES: Record<CompletedOutcomeKey, FlatTagStyle> = {
  keep_all: { bg: '#DCFCE7', text: '#15803D' },
  mail_return: { bg: '#F3E8FF', text: '#7E22CE' },
  in_store_return: { bg: '#F3E8FF', text: '#7E22CE' },
  mixed_return: { bg: '#E0E7FF', text: '#4338CA' },
  cancelled: { bg: '#FEE2E2', text: '#B91C1C' },
};

export type SectionHeaderTone =
  | 'deliveries'
  | 'unshipped'
  | 'in_transit'
  | 'keep_or_return'
  | 'expiring_soon'
  | 'return_dropoff'
  | 'return_processing'
  | 'completed'
  | 'needs_review'
  | 'empty';

export interface SectionHeaderPillStyle {
  bg: string;
  text: string;
  iconColor: string;
}

/** A3 section header typography tokens */
export const SECTION_HEADER_TYPOGRAPHY = {
  fontSize: '12px',
  fontWeight: 600,
  color: '#58585E',
  letterSpacing: '0.08em',
  textTransform: 'uppercase' as const,
} as const;

/** A3 section header soft semantic count pill & monochrome icon tints */
export const SECTION_HEADER_PILL_STYLES: Record<SectionHeaderTone, SectionHeaderPillStyle> = {
  expiring_soon: { bg: '#FEE2E2', text: '#B91C1C', iconColor: '#DC2626' },
  keep_or_return: { bg: '#FEF3C7', text: '#92400E', iconColor: '#D97706' },
  return_dropoff: { bg: '#F3E8FF', text: '#7E22CE', iconColor: '#7E22CE' },
  return_processing: { bg: '#E0E7FF', text: '#4338CA', iconColor: '#4338CA' },
  deliveries: { bg: '#DBEAFE', text: '#1D4ED8', iconColor: '#2563EB' },
  in_transit: { bg: '#DBEAFE', text: '#1D4ED8', iconColor: '#2563EB' },
  unshipped: { bg: '#E2E8F0', text: '#334155', iconColor: '#64748B' },
  completed: { bg: '#DCFCE7', text: '#15803D', iconColor: '#16A34A' },
  needs_review: { bg: '#FEF3C7', text: '#B45309', iconColor: '#D97706' },
  empty: { bg: '#F2F3F6', text: '#A1A1AA', iconColor: '#A1A1AA' },
};

export type UnitBreakdownKind =
  | 'pending'
  | 'return'
  | 'in_transit'
  | 'unshipped'
  | 'keep'
  | 'refunded';

export interface UnitChipStyle {
  bg: string;
  labelColor: string;
  countColor: string;
  emphasis: 'accent' | 'quiet';
}

/**
 * C1 unit breakdown chip palette:
 * - Attention/active states (`pending`, `return`, `in_transit`, `unshipped`) use soft pastel fill + bold semantic count
 * - Settled states (`keep`, `refunded`) recede to quiet light gray (`#F2F3F6`)
 */
export const UNIT_CHIP_STYLES: Record<UnitBreakdownKind, UnitChipStyle> = {
  pending: {
    bg: '#FEF3C7',
    labelColor: '#92400E',
    countColor: '#92400E',
    emphasis: 'accent',
  },
  return: {
    bg: '#F3E8FF',
    labelColor: '#6B21A8',
    countColor: '#6B21A8',
    emphasis: 'accent',
  },
  in_transit: {
    bg: '#DBEAFE',
    labelColor: '#1D4ED8',
    countColor: '#1D4ED8',
    emphasis: 'accent',
  },
  unshipped: {
    bg: '#E2E8F0',
    labelColor: '#334155',
    countColor: '#334155',
    emphasis: 'accent',
  },
  keep: {
    bg: '#F2F3F6',
    labelColor: '#71717A',
    countColor: '#52525B',
    emphasis: 'quiet',
  },
  refunded: {
    bg: '#F2F3F6',
    labelColor: '#71717A',
    countColor: '#52525B',
    emphasis: 'quiet',
  },
};

export type QuickActionTone = 'green' | 'blue' | 'purple' | 'indigo';

export interface QuickActionButtonStyle {
  bg: string;
  hoverBg: string;
  color: string;
  border: string;
  boxShadow: string;
  activeBoxShadow: string;
}

/**
 * B5-4 tactile light-pastel quick action button tokens:
 * Rounded rectangle (`rounded-[8px]`), pure text (no icon, no `→` prefix),
 * translucent 1px tonal border + top inner white highlight + 1.5px tonal bottom relief lip.
 */
export const QUICK_ACTION_BUTTON_STYLES: Record<QuickActionTone, QuickActionButtonStyle> = {
  green: {
    bg: '#DCFCE7',
    hoverBg: '#BBF7D0',
    color: '#15803D',
    border: '1px solid rgba(21,128,61,0.14)',
    boxShadow:
      'inset 0 1px 0 rgba(255,255,255,0.65), 0 1.5px 0 rgba(21,128,61,0.22), 0 2px 4px rgba(0,0,0,0.04)',
    activeBoxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), 0 0.5px 0 rgba(21,128,61,0.22)',
  },
  blue: {
    bg: '#DBEAFE',
    hoverBg: '#BFDBFE',
    color: '#1D4ED8',
    border: '1px solid rgba(29,78,216,0.14)',
    boxShadow:
      'inset 0 1px 0 rgba(255,255,255,0.65), 0 1.5px 0 rgba(29,78,216,0.22), 0 2px 4px rgba(0,0,0,0.04)',
    activeBoxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), 0 0.5px 0 rgba(29,78,216,0.22)',
  },
  purple: {
    bg: '#EDE9FE',
    hoverBg: '#DDD6FE',
    color: '#5B21B6',
    border: '1px solid rgba(91,33,182,0.14)',
    boxShadow:
      'inset 0 1px 0 rgba(255,255,255,0.65), 0 1.5px 0 rgba(91,33,182,0.22), 0 2px 4px rgba(0,0,0,0.04)',
    activeBoxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), 0 0.5px 0 rgba(91,33,182,0.22)',
  },
  indigo: {
    bg: '#E0E7FF',
    hoverBg: '#C7D2FE',
    color: '#3730A3',
    border: '1px solid rgba(55,48,163,0.14)',
    boxShadow:
      'inset 0 1px 0 rgba(255,255,255,0.65), 0 1.5px 0 rgba(55,48,163,0.22), 0 2px 4px rgba(0,0,0,0.04)',
    activeBoxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), 0 0.5px 0 rgba(55,48,163,0.22)',
  },
};

export function getReturnActionTone(status: ReturnStatus): QuickActionTone {
  return status === 'pending' || status === 'requested' || status === 'packed'
    ? 'purple'
    : 'indigo';
}

export interface S5aCountdownStyle {
  bg: string;
  text: string;
  iconColor: string;
  hasCapsule: boolean;
}

/**
 * S5a return countdown styles:
 * - `plenty` (>10d): soft green plain text + thin clock icon, NO background capsule
 * - `urgent` (1–10d): amber soft capsule
 * - `expired` (<=0d): red soft capsule
 */
export const S5A_COUNTDOWN_STYLES: Record<S5aTier, S5aCountdownStyle> = {
  plenty: {
    bg: 'transparent',
    text: '#15803D',
    iconColor: '#16A34A',
    hasCapsule: false,
  },
  urgent: {
    bg: '#FEF3C7',
    text: '#B45309',
    iconColor: '#D97706',
    hasCapsule: true,
  },
  expired: {
    bg: '#FEE2E2',
    text: '#B91C1C',
    iconColor: '#DC2626',
    hasCapsule: true,
  },
};

/**
 * Returns true for empty or legacy auto-generated generic names like "Shipment 1", "Parcel 2".
 */
export function isGenericShipmentLabel(label: string | undefined): boolean {
  const trimmed = (label ?? '').trim();
  if (!trimmed) return true;
  return /^(shipment|parcel|包裹)\s*#?\d+$/i.test(trimmed);
}

/**
 * Returns the user's custom shipment label if meaningful, or '' when auto mode applies.
 */
export function getCustomShipmentLabel(shipment: Pick<ShipmentRecord, 'label'>): string {
  return isGenericShipmentLabel(shipment.label) ? '' : shipment.label.trim();
}

/**
 * Compact display title for a shipment (e.g. "#2 · UPS 1ZYW..." or "#2 · Custom Name").
 */
export function formatShipmentDisplayTitle(
  shipment: Pick<ShipmentRecord, 'label' | 'carrier' | 'tracking_number'>,
  seqNumber?: number,
): string {
  const prefix = seqNumber !== undefined ? `#${seqNumber}` : '';
  const custom = getCustomShipmentLabel(shipment);
  if (custom) {
    return prefix ? `${prefix} ${custom}` : custom;
  }
  const carrierAndTrack = [shipment.carrier, shipment.tracking_number].filter(Boolean).join(' ');
  if (carrierAndTrack) {
    return prefix ? `${prefix} · ${carrierAndTrack}` : carrierAndTrack;
  }
  return prefix || shipment.label || 'Parcel';
}
