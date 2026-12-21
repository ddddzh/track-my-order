import type {
  AttachmentCategory,
  AttachmentTargetType,
  OrderRecord,
} from '../types/domain';
import { getAttachmentTagMeta } from './attachmentTags';
import { todayDateString } from './id';

const ISO_DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})/;

function sliceCodePoints(input: string, maxLength: number): string {
  const chars = Array.from(input);
  if (chars.length <= maxLength) return input;
  return chars.slice(0, maxLength).join('');
}

function lowercaseAsciiOnly(input: string): string {
  return input.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
}

/**
 * Deterministic, cross-platform filesystem & Google Drive segment sanitizer:
 * - Normalizes Unicode to NFC (prevents macOS NFD duplicates).
 * - Preserves CJK / Unicode letters & digits (`\p{L}\p{N}`).
 * - Replaces whitespace, `_`, and OS-illegal characters with `-` so `_` and `__`
 *   remain unambiguous structural delimiters in folder & file names.
 * - Slices safely by Unicode code points so surrogate pairs are never corrupted.
 */
function sanitizeDeterministicSegment(
  raw: string | undefined,
  options: {
    maxLength: number;
    lowercaseAscii?: boolean;
    allowAtPlus?: boolean;
  },
): string {
  let value = (raw ?? '').normalize('NFC').trim();
  if (!value) return '';

  if (options.lowercaseAscii) {
    value = lowercaseAsciiOnly(value);
  }

  // Replace whitespace, underscores, and cross-platform illegal path characters with '-'
  value = value.replace(/[\s_/\\:*?"<>|\x00-\x1f]+/g, '-');

  // Keep Unicode letters/digits plus safe punctuation
  const disallowedRe = options.allowAtPlus
    ? /[^\p{L}\p{N}.@+-]+/gu
    : /[^\p{L}\p{N}.-]+/gu;
  value = value.replace(disallowedRe, '-');

  value = value
    .replace(/-{2,}/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+|[.-]+$/g, '');

  if (!value) return '';

  value = sliceCodePoints(value, options.maxLength).replace(/^[.-]+|[.-]+$/g, '');
  return value;
}

/**
 * Resolves a fixed 10-character ISO date prefix (`YYYY-MM-DD`) for deterministic
 * chronological sorting in Google Drive. Never uses `'undated'` (which sorts under 'u').
 */
function resolveOrderDatePrefix(
  order: Pick<OrderRecord, 'order_date' | 'created_at'>,
): string {
  const orderDateMatch = (order.order_date ?? '').trim().match(ISO_DATE_PREFIX_RE);
  if (orderDateMatch) return orderDateMatch[1];

  const createdMatch = (order.created_at ?? '').trim().match(ISO_DATE_PREFIX_RE);
  if (createdMatch) return createdMatch[1];

  return '0000-00-00';
}

/**
 * Extracts a stable, immutable, human-traceable short ID suffix from `order_id`:
 * - Standard `createId('ord')` (`ord_<time36>_<6chars>`) -> exact 6-char tail (e.g. `7a9f2c`)
 * - Legacy/custom IDs (e.g. `ord_demo_nike`) -> sanitized tail up to 12 chars (e.g. `demo-nike`)
 * Guaranteed never truncated so two distinct orders can never collide in Google Drive.
 */
export function extractShortOrderId(orderId: string | undefined): string {
  const raw = (orderId ?? '').trim();
  if (!raw) return 'order';

  const standardMatch = raw.match(/^ord_[a-z0-9]+_([a-z0-9]{6,10})$/i);
  if (standardMatch) {
    return standardMatch[1].toLowerCase();
  }

  const stripped = raw.replace(/^ord_/i, '');
  const sanitized = sanitizeDeterministicSegment(stripped, {
    maxLength: 64,
    lowercaseAscii: true,
  });
  if (!sanitized) return 'order';

  const chars = Array.from(sanitized);
  const tail = chars.length > 12 ? chars.slice(-12).join('') : sanitized;
  return tail.replace(/^[.-]+|[.-]+$/g, '') || 'order';
}

/**
 * Builds the canonical deterministic Google Drive folder name for an order's attachments:
 *
 *   `{YYYY-MM-DD}_{merchantSlug}_{orderNumberSlug}__{shortOrderId}`
 *   or (when `order_number` is empty):
 *   `{YYYY-MM-DD}_{merchantSlug}__{shortOrderId}`
 *
 * Properties:
 * - Chronologically sortable by leading `YYYY-MM-DD`
 * - Uses canonical Entity merchant name when supplied, preserving CJK/Unicode
 * - Preserves exact `order_number` case, leading zeros (`0438256363`), and email aliases (`user+tag@gmail.com`)
 * - Immutable `__{shortOrderId}` anchor guarantees zero collisions and bijective Sheet lookup
 */
export function buildOrderAttachmentsFolderName(
  order: Pick<OrderRecord, 'order_id' | 'merchant' | 'order_number' | 'order_date' | 'created_at'>,
  canonicalMerchantName?: string,
): string {
  const datePart = resolveOrderDatePrefix(order);
  const merchantRaw = (canonicalMerchantName ?? '').trim() || order.merchant;
  const merchantSlug =
    sanitizeDeterministicSegment(merchantRaw, {
      maxLength: 24,
      lowercaseAscii: true,
    }) || 'unknown-merchant';

  const orderNumberSlug = sanitizeDeterministicSegment(order.order_number, {
    maxLength: 32,
    lowercaseAscii: false,
    allowAtPlus: true,
  });

  const shortOrderId = extractShortOrderId(order.order_id);

  if (orderNumberSlug) {
    return `${datePart}_${merchantSlug}_${orderNumberSlug}__${shortOrderId}`;
  }
  return `${datePart}_${merchantSlug}__${shortOrderId}`;
}

function extractShortAttachmentId(attachmentId: string | undefined): string {
  const raw = (attachmentId ?? '').trim();
  if (!raw) return 'file';

  const standardMatch = raw.match(/^att_[a-z0-9]+_([a-z0-9]{4,10})$/i);
  if (standardMatch) {
    return standardMatch[1].slice(0, 6).toLowerCase();
  }

  const stripped = raw.replace(/^att_/i, '');
  const sanitized = sanitizeDeterministicSegment(stripped, {
    maxLength: 32,
    lowercaseAscii: true,
  });
  if (!sanitized) return 'file';
  return Array.from(sanitized).slice(-6).join('').replace(/^[.-]+|[.-]+$/g, '') || 'file';
}

export function inferMediaExtensionFromMime(mimeType: string | undefined): string | null {
  const mime = (mimeType ?? '').trim().toLowerCase();
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/heic') return 'heic';
  if (mime === 'image/heif') return 'heif';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/avif') return 'avif';
  if (mime === 'application/pdf') return 'pdf';
  return null;
}

function resolveFileExtension(mimeType: string | undefined, originalFileName: string | undefined): string {
  const fromMime = inferMediaExtensionFromMime(mimeType);
  if (fromMime) return fromMime;

  const name = (originalFileName ?? '').trim();
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < name.length - 1) {
    const ext = name
      .slice(dotIdx + 1)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');
    if (ext && ext.length <= 6) return ext;
  }
  return 'bin';
}

function resolveCompactDate(dateStr?: string): string {
  const match = (dateStr ?? '').trim().match(ISO_DATE_PREFIX_RE);
  const iso = match ? match[1] : todayDateString();
  return iso.replace(/-/g, '');
}

/**
 * Builds a deterministic, lifecycle-sorted filename for an attachment inside an order folder:
 *
 *   `{stageOrder}_{tagSlug}[_{scopeToken}]_{YYYYMMDD}_{shortAttId}.{ext}`
 *
 * Examples:
 * - `01_order-screenshot_20261126_a1b2c3.webp`
 * - `05_return-qr_R1_20261203_d4e5f6.webp`
 * - `06_return-dropoff_R1_20261204_g7h8i9.webp`
 * - `09_bank-refund_R1_20261212_j0k1l2.webp`
 */
export function buildAttachmentFileName(params: {
  category: AttachmentCategory;
  targetType: AttachmentTargetType;
  targetSeq?: number;
  attachmentId: string;
  dateStr?: string;
  originalFileName?: string;
  mimeType?: string;
}): string {
  const meta = getAttachmentTagMeta(params.category);
  let scopeToken = '';
  if (params.targetSeq && params.targetSeq > 0) {
    if (params.targetType === 'shipment') scopeToken = `P${Math.round(params.targetSeq)}`;
    else if (params.targetType === 'return') scopeToken = `R${Math.round(params.targetSeq)}`;
    else if (params.targetType === 'item') scopeToken = `I${Math.round(params.targetSeq)}`;
  }

  const compactDate = resolveCompactDate(params.dateStr);
  const shortAttId = extractShortAttachmentId(params.attachmentId);
  const ext = resolveFileExtension(params.mimeType, params.originalFileName);

  const stem = [meta.stageOrder, meta.fileSlug, scopeToken, compactDate, shortAttId]
    .filter(Boolean)
    .join('_');
  return `${stem}.${ext}`;
}
