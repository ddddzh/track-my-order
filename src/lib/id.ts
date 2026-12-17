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

export function todayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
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
