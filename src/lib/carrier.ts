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

function parseHttpUrl(candidate: string): URL | null {
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function hostMatchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/**
 * Strips dangerous explicit URI schemes (`javascript:`, `data:`, `vbscript:`, `file:`, etc.)
 * from raw Google Sheet `tracking_url` cells while preserving valid `http(s)://` URLs and
 * bare carrier hostnames (`fedex.com/...`).
 */
export function sanitizeTrackingUrlCell(rawUrl: string | null | undefined): string {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return '';
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return '';
    }
    return parseHttpUrl(trimmed) ? trimmed : '';
  }
  return trimmed;
}

/**
 * Normalizes a tracking URL so bare hostnames like "fedex.com/fedextrack/..."
 * resolve cleanly over `https://` while strictly rejecting `javascript:`, `data:`,
 * or any non-`http(s)` URI scheme.
 */
export function normalizeTrackingUrl(rawUrl: string | null | undefined): string {
  const cleaned = cleanPlaceholder(rawUrl);
  if (!cleaned) return '';
  if (/^https?:\/\//i.test(cleaned)) {
    return parseHttpUrl(cleaned) ? cleaned : '';
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(cleaned)) {
    const withHttps = `https://${cleaned}`;
    return parseHttpUrl(withHttps) ? withHttps : '';
  }
  return '';
}

const CARRIER_DOMAINS: ReadonlyArray<readonly [string, string]> = [
  ['dhlglobalmail.com', 'DHL'],
  ['dhl.com', 'DHL'],
  ['usps.com', 'USPS'],
  ['fedex.com', 'FedEx'],
  ['ups.com', 'UPS'],
  ['ontrac.com', 'OnTrac'],
  ['lasership.com', 'LaserShip'],
];

/**
 * Offline client-side carrier detection (zero network requests to carrier sites).
 */
export function detectCarrier(trackingNumber: string, trackingUrl?: string): string {
  const normalizedUrl = normalizeTrackingUrl(trackingUrl);
  if (normalizedUrl) {
    const parsed = parseHttpUrl(normalizedUrl);
    if (parsed) {
      const host = parsed.hostname.toLowerCase();
      for (const [domain, carrierName] of CARRIER_DOMAINS) {
        if (hostMatchesDomain(host, domain)) {
          return carrierName;
        }
      }
    }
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
