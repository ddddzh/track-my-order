type IdPrefix = 'ord' | 'itm' | 'shp' | 'ret' | 'att' | 'ent_mer' | 'ent_car' | 'ent_crd';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

function randomChars(length: number): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let result = '';
  for (let i = 0; i < length; i++) {
    result += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return result;
}

/**
 * Generates a collision-resistant, time-ordered human-readable short ID.
 * Example: ord_m4k9x2_7a9f2c
 */
export function createId(prefix: IdPrefix): string {
  const timePart = Date.now().toString(36);
  return `${prefix}_${timePart}_${randomChars(6)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function formatLocalIsoDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function todayDateString(): string {
  return formatLocalIsoDate();
}

export function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export function groupByOrderId<T extends { order_id: string }>(
  records: readonly T[],
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const rec of records) {
    const bucket = map.get(rec.order_id);
    if (bucket) {
      bucket.push(rec);
    } else {
      map.set(rec.order_id, [rec]);
    }
  }
  return map;
}

export function formatUsd(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return '—';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}
