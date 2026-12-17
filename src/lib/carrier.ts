interface ResolvedTracking {
  carrier: string;
  trackingNumber: string;
  url: string | null;
  urlSource: 'custom' | 'synthesized' | 'none';
}

const PLACEHOLDER_VALUES = new Set(['', '?', '-', 'n/a', 'na', 'none', 'tbd']);

export function cleanPlaceholder(value: string | null | undefined): string {
  const trimmed = (value ?? '').trim();
  if (PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) {
    return '';
  }
  return trimmed;
}

/**
 * Normalizes a tracking URL so bare hostnames like "fedex.com/fedextrack/..."
 * never resolve as broken relative links on GitHub Pages.
 */
export function normalizeTrackingUrl(rawUrl: string | null | undefined): string {
  const cleaned = cleanPlaceholder(rawUrl);
  if (!cleaned) return '';
  if (/^https?:\/\//i.test(cleaned)) {
    return cleaned;
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(cleaned)) {
    return `https://${cleaned}`;
  }
  return cleaned;
}

/**
 * Offline client-side carrier detection (zero network requests to carrier sites).
 */
export function detectCarrier(trackingNumber: string, trackingUrl?: string): string {
  const normalizedUrl = normalizeTrackingUrl(trackingUrl).toLowerCase();
  if (normalizedUrl) {
    if (normalizedUrl.includes('dhlglobalmail.com') || normalizedUrl.includes('dhl.com')) {
      return 'DHL';
    }
    if (normalizedUrl.includes('usps.com')) return 'USPS';
    if (normalizedUrl.includes('fedex.com')) return 'FedEx';
    if (normalizedUrl.includes('ups.com')) return 'UPS';
    if (normalizedUrl.includes('ontrac.com')) return 'OnTrac';
    if (normalizedUrl.includes('lasership.com')) return 'LaserShip';
  }

  const num = cleanPlaceholder(trackingNumber).replace(/\s+/g, '');
  if (!num) return '';

  // UPS: 1Z + 16 alphanumeric chars
  if (/^1Z[A-Z0-9]{16}$/i.test(num)) {
    return 'UPS';
  }

  // USPS Intelligent Mail Package Barcode (20-26 digits starting with 91..95, or 420+ZIP+IMpb)
  if (/^(9[12345]\d{19,24}|420\d{27,35}|[A-Z]{2}\d{9}US)$/i.test(num)) {
    return 'USPS';
  }

  // DHL eCommerce / Express prefixes
  if (/^(GM\d{14,20}|LX\d{9}[A-Z]{2}|JD\d{18}|420\d{22,26})$/i.test(num)) {
    return 'DHL';
  }

  // FedEx: 12, 15, or 20 digits, or raw 22/32/34-digit FedEx 1D / Ground 96 barcode
  if (/^(\d{12}|\d{15}|\d{20}|96\d{20}|96\d{30}|\d{34})$/.test(num) && !num.startsWith('420')) {
    return 'FedEx';
  }

  // OnTrac: C or D + 14 digits
  if (/^[CD]\d{14}$/i.test(num)) {
    return 'OnTrac';
  }

  // LaserShip: 1LS + alphanumeric
  if (/^1LS[A-Z0-9]{12,18}$/i.test(num)) {
    return 'LaserShip';
  }

  return '';
}

function normalizeTrackNumForUrl(carrier: string, num: string): string {
  if (carrier === 'USPS' && /^420\d{25,35}$/.test(num)) {
    const after9 = num.slice(12);
    const after5 = num.slice(8);
    if (/^9[1-5]\d{19,24}$/.test(after5)) return after5;
    if (/^9[1-5]\d{19,24}$/.test(after9)) return after9;
  }
  if (carrier === 'FEDEX' && /^\d{34}$/.test(num) && !num.startsWith('420')) {
    return num.slice(22);
  }
  return num;
}

function synthesizeTrackingUrl(carrier: string, trackingNumber: string): string | null {
  const rawNum = cleanPlaceholder(trackingNumber).replace(/\s+/g, '');
  if (!rawNum) return null;

  const normalizedCarrier = (carrier || detectCarrier(rawNum)).toUpperCase();
  const num = normalizeTrackNumForUrl(normalizedCarrier, rawNum);
  const encoded = encodeURIComponent(num);

  switch (normalizedCarrier) {
    case 'USPS':
      return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encoded}`;
    case 'FEDEX':
      return `https://www.fedex.com/fedextrack/?trknbr=${encoded}`;
    case 'UPS':
      return `https://www.ups.com/track?tracknum=${encoded}`;
    case 'DHL':
      return `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${encoded}`;
    case 'ONTRAC':
      return `https://www.ontrac.com/tracking/?number=${encoded}`;
    default:
      return null;
  }
}

export function resolveTracking(input: {
  carrier?: string;
  trackingNumber?: string;
  trackingUrl?: string;
}): ResolvedTracking {
  const trackingNumber = cleanPlaceholder(input.trackingNumber);
  const customUrl = normalizeTrackingUrl(input.trackingUrl);
  const carrier = cleanPlaceholder(input.carrier) || detectCarrier(trackingNumber, customUrl);

  if (customUrl) {
    return {
      carrier,
      trackingNumber,
      url: customUrl,
      urlSource: 'custom',
    };
  }

  const synthesized = synthesizeTrackingUrl(carrier, trackingNumber);
  if (synthesized) {
    return {
      carrier,
      trackingNumber,
      url: synthesized,
      urlSource: 'synthesized',
    };
  }

  return {
    carrier,
    trackingNumber,
    url: null,
    urlSource: 'none',
  };
}
