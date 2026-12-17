import { cleanPlaceholder, detectCarrier, normalizeTrackingUrl } from './carrier';

export interface ParsedShippingBarcode {
  trackingNumber: string;
  carrier: string;
  trackingUrl?: string;
  rawBarcode: string;
  confidence: number;
}

const GS_CHAR = '\x1d';
const POSTAL_ROUTING_ONLY_RE = /^420\d{5}(\d{4})?$/;

/**
 * Validates the standard GS1 / USPS IMpb Modulo-10 check digit (alternating 3, 1 weights
 * from right to left across all digits preceding the final check digit).
 */
function passesMod10Weighted31(digits: string): boolean {
  if (!/^\d{18,34}$/.test(digits)) return false;
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 2; i >= 0; i -= 1) {
    sum += (digits.charCodeAt(i) - 48) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === digits.charCodeAt(digits.length - 1) - 48;
}

/**
 * Validates the standard UPS `1Z` 18-character Modulo-10 check digit.
 */
function passesUps1ZCheckDigit(code: string): boolean {
  if (!/^1Z[A-Z0-9]{16}$/.test(code)) return false;
  let sum = 0;
  for (let i = 2; i < 17; i += 1) {
    const ch = code.charCodeAt(i);
    const val = ch >= 48 && ch <= 57 ? ch - 48 : (ch - 65 + 2) % 10;
    const posFromPayloadStart = i - 2; // 0-based; odd positions (1, 3, ...) get x2
    sum += posFromPayloadStart % 2 === 1 ? val * 2 : val;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === code.charCodeAt(17) - 48;
}

/**
 * Validates FedEx 12-digit Express/Ground Modulo-11 (`1, 7, 3` right-to-left => `3, 1, 7` left-to-right).
 */
function passesFedEx12CheckDigit(digits: string): boolean {
  if (!/^\d{12}$/.test(digits)) return false;
  const weights = [3, 1, 7, 3, 1, 7, 3, 1, 7, 3, 1];
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    sum += (digits.charCodeAt(i) - 48) * weights[i];
  }
  const rem = sum % 11;
  const expected = rem === 10 ? 0 : rem;
  return expected === digits.charCodeAt(11) - 48;
}

/**
 * Strips the GS1-128 `420 + 5/9-digit Ship-To ZIP` routing prefix from a USPS Intelligent Mail
 * Package Barcode (IMpb) so the returned tracking number matches the human-readable 20-26 digit
 * `91/92/93/94/95...` tracking number expected by `tools.usps.com`.
 */
export function stripUspsRoutingPrefix(rawInput: string): string {
  const withoutSymbology = rawInput.trim().replace(/^\][A-Za-z]\d/, '');

  if (withoutSymbology.includes(GS_CHAR)) {
    const parts = withoutSymbology
      .split(GS_CHAR)
      .map((p) => p.replace(/\s+/g, ''))
      .filter(Boolean);
    if (parts.length >= 2 && /^420\d{5,9}$/.test(parts[0]) && /^9[1-5]\d{18,24}$/.test(parts[1])) {
      return parts[1];
    }
  }

  const digits = withoutSymbology.replace(/[\x00-\x1f\x7f\s-]+/g, '');
  if (!/^420\d{25,35}$/.test(digits)) {
    return digits;
  }

  const afterZip9 = digits.slice(12);
  const afterZip5 = digits.slice(8);
  const zip9LooksImpb = /^9[1-5]\d{18,24}$/.test(afterZip9);
  const zip5LooksImpb = /^9[1-5]\d{18,24}$/.test(afterZip5);

  if (zip9LooksImpb && passesMod10Weighted31(afterZip9)) {
    return afterZip9;
  }
  if (zip5LooksImpb && passesMod10Weighted31(afterZip5)) {
    return afterZip5;
  }
  if (zip9LooksImpb && afterZip9.length === 22 && !/^9[1-5]/.test(afterZip5)) {
    return afterZip9;
  }
  if (zip5LooksImpb) {
    return afterZip5;
  }
  if (zip9LooksImpb) {
    return afterZip9;
  }
  return digits;
}

function tryParseCarrierUrlBarcode(rawTrimmed: string): ParsedShippingBarcode | null {
  if (!/^(https?:\/\/|[a-z0-9.-]+\.(com|net|org)\/)/i.test(rawTrimmed)) {
    return null;
  }
  const normalizedUrl = normalizeTrackingUrl(rawTrimmed);
  const carrierFromUrl = detectCarrier('', normalizedUrl);
  if (!carrierFromUrl) return null;

  try {
    const parsed = new URL(normalizedUrl);
    const queryKeys = [
      'tLabels',
      'tracknum',
      'trackNums',
      'trknbr',
      'tracking-id',
      'tracking_id',
      'number',
    ];
    for (const key of queryKeys) {
      const val = parsed.searchParams.get(key);
      if (val && val.trim()) {
        const inner = parseShippingBarcode(val.trim());
        const trackingNumber = inner ? inner.trackingNumber : val.trim().replace(/\s+/g, '');
        return {
          trackingNumber,
          carrier: inner?.carrier || carrierFromUrl,
          trackingUrl: normalizedUrl,
          rawBarcode: rawTrimmed,
          confidence: 95,
        };
      }
    }
    const segs = parsed.pathname.split('/').filter(Boolean);
    const tail = segs[segs.length - 1] ?? '';
    const innerTail = parseShippingBarcode(tail);
    if (innerTail) {
      return {
        ...innerTail,
        carrier: carrierFromUrl,
        trackingUrl: normalizedUrl,
        rawBarcode: rawTrimmed,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function parseFedExOrRegionalBarcode(
  compact: string,
  cleanedRaw: string,
): ParsedShippingBarcode | null {
  // FedEx 34-digit linear 1D barcode -> last 12 digits; 32-digit / 22-digit Ground `96` -> last 15 digits
  if (/^\d{34}$/.test(compact) && !compact.startsWith('420')) {
    const tail12 = compact.slice(22);
    return {
      trackingNumber: tail12,
      carrier: 'FedEx',
      rawBarcode: cleanedRaw,
      confidence: passesFedEx12CheckDigit(tail12) ? 97 : 86,
    };
  }

  if (/^96\d{30}$/.test(compact)) {
    const tail12 = compact.slice(20);
    const trackingNumber = passesFedEx12CheckDigit(tail12) ? tail12 : compact.slice(17);
    return {
      trackingNumber,
      carrier: 'FedEx',
      rawBarcode: cleanedRaw,
      confidence: 88,
    };
  }

  if (/^96\d{20}$/.test(compact)) {
    return {
      trackingNumber: compact.slice(7),
      carrier: 'FedEx',
      rawBarcode: cleanedRaw,
      confidence: 86,
    };
  }

  // DHL eCommerce / Express, OnTrac, LaserShip
  if (/^(GM\d{14,20}|LX\d{9}[A-Z]{2}|JD\d{18}|JJD\d{16,20})$/.test(compact)) {
    return {
      trackingNumber: compact,
      carrier: 'DHL',
      rawBarcode: cleanedRaw,
      confidence: 90,
    };
  }

  if (/^[CD]\d{14}$/.test(compact)) {
    return {
      trackingNumber: compact,
      carrier: 'OnTrac',
      rawBarcode: cleanedRaw,
      confidence: 90,
    };
  }

  if (/^1LS[A-Z0-9]{12,18}$/.test(compact)) {
    return {
      trackingNumber: compact,
      carrier: 'LaserShip',
      rawBarcode: cleanedRaw,
      confidence: 90,
    };
  }

  // Direct FedEx 12, 15, or 20-digit tracking barcode
  if (/^(\d{12}|\d{15}|\d{20})$/.test(compact)) {
    return {
      trackingNumber: compact,
      carrier: 'FedEx',
      rawBarcode: cleanedRaw,
      confidence: compact.length === 12 && passesFedEx12CheckDigit(compact) ? 92 : 78,
    };
  }

  return null;
}

/**
 * Parses a raw 1D/2D barcode payload scanned from a physical shipping label into a clean,
 * human-readable carrier tracking number (rejecting postal ZIP-only routing barcodes and
 * stripping GS1-128 `420+ZIP` or FedEx 34-digit routing headers).
 */
export function parseShippingBarcode(rawInput: string | null | undefined): ParsedShippingBarcode | null {
  const cleanedRaw = cleanPlaceholder(rawInput);
  if (!cleanedRaw) return null;

  const urlMatch = tryParseCarrierUrlBarcode(cleanedRaw);
  if (urlMatch) return urlMatch;

  const withoutSymbology = cleanedRaw.replace(/^\][A-Za-z]\d/, '').trim();
  const compact = withoutSymbology
    .replace(/[\x00-\x1f\x7f\s-]+/g, '')
    .toUpperCase();

  // Reject short 8-digit / 12-digit GS1 `420 + ZIP` postal routing barcodes (printed on upper-left of UPS/USPS labels)
  if (!compact || POSTAL_ROUTING_ONLY_RE.test(compact)) {
    return null;
  }

  // 1. UPS 1Z (18 alphanumeric chars)
  const upsMatch = compact.match(/1Z[A-Z0-9]{16}/);
  if (upsMatch) {
    const trackingNumber = upsMatch[0];
    return {
      trackingNumber,
      carrier: 'UPS',
      rawBarcode: cleanedRaw,
      confidence: passesUps1ZCheckDigit(trackingNumber) ? 100 : 90,
    };
  }

  // 2. USPS GS1-128 (`420 + ZIP + IMpb`) or direct IMpb (`91..95` 20-26 digits) or S10 (`XX123456789US`)
  if (/^420\d{25,35}$/.test(compact) || withoutSymbology.includes(GS_CHAR)) {
    const stripped = stripUspsRoutingPrefix(withoutSymbology).toUpperCase();
    if (/^9[1-5]\d{18,24}$/.test(stripped)) {
      return {
        trackingNumber: stripped,
        carrier: 'USPS',
        rawBarcode: cleanedRaw,
        confidence: passesMod10Weighted31(stripped) ? 98 : 88,
      };
    }
    if (/^420\d{22,26}$/.test(compact)) {
      return {
        trackingNumber: compact,
        carrier: 'DHL',
        rawBarcode: cleanedRaw,
        confidence: 82,
      };
    }
  }

  if (/^(9[1-5]\d{19,24}|[A-Z]{2}\d{9}US)$/.test(compact)) {
    return {
      trackingNumber: compact,
      carrier: 'USPS',
      rawBarcode: cleanedRaw,
      confidence: passesMod10Weighted31(compact) ? 96 : 88,
    };
  }

  return parseFedExOrRegionalBarcode(compact, cleanedRaw);
}

/**
 * Ranks multiple decoded barcodes from a multi-barcode shipping label (e.g. postal routing
 * barcode + carrier master barcode) and returns the highest-confidence carrier tracking barcode.
 */
export function selectBestShippingBarcode(
  rawCandidates: readonly string[],
): ParsedShippingBarcode | null {
  let best: ParsedShippingBarcode | null = null;
  for (const raw of rawCandidates) {
    const parsed = parseShippingBarcode(raw);
    if (!parsed) continue;
    if (!best || parsed.confidence > best.confidence) {
      best = parsed;
    }
  }
  return best;
}
