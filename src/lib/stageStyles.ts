import type { ReturnStatus, ShipmentRecord, ShipmentStatus } from '../types/domain';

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
