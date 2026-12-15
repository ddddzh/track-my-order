import type {
  AttachmentCategory,
  AttachmentRecord,
  AttachmentTargetType,
  CanonicalAttachmentTag,
  LegacyAttachmentCategory,
  ReturnMethod,
  ReturnStatus,
  ShipmentStatus,
} from '../types/domain';
import type { ReturnTransitionDialogKind } from './statusTransitions';
import { getDict, type Locale } from '../i18n';

export type AttachmentCompressionProfile = 'code_crisp' | 'receipt' | 'screenshot' | 'photo';

export type AttachmentTagGroup = 'order' | 'shipping' | 'return' | 'other';

export interface AttachmentTagMeta {
  tag: CanonicalAttachmentTag;
  stageOrder: string;
  fileSlug: string;
  group: AttachmentTagGroup;
  isImportant: boolean;
  defaultTargetType: AttachmentTargetType;
  compressionProfile: AttachmentCompressionProfile;
  pillBg: string;
  pillText: string;
  borderColor: string;
}

export const CANONICAL_ATTACHMENT_TAGS: readonly CanonicalAttachmentTag[] = [
  'order_screenshot',
  'shipment_proof',
  'delivery_proof',
  'received_photo',
  'return_qr',
  'return_label',
  'return_carrier_receipt',
  'return_store_receipt',
  'return_delivery_proof',
  'return_completed',
  'bank_refund',
  'other',
] as const;

export const LEGACY_ATTACHMENT_CATEGORIES: readonly LegacyAttachmentCategory[] = [
  'invoice',
  'receipt',
  'qr_code',
  'photo',
] as const;

export const ALL_ATTACHMENT_CATEGORIES: readonly AttachmentCategory[] = [
  ...CANONICAL_ATTACHMENT_TAGS,
  ...LEGACY_ATTACHMENT_CATEGORIES,
] as const;

export const ATTACHMENT_TAG_META: Record<CanonicalAttachmentTag, AttachmentTagMeta> = {
  order_screenshot: {
    tag: 'order_screenshot',
    stageOrder: '01',
    fileSlug: 'order-screenshot',
    group: 'order',
    isImportant: false,
    defaultTargetType: 'order',
    compressionProfile: 'screenshot',
    pillBg: '#E2E8F0',
    pillText: '#334155',
    borderColor: 'rgba(51, 65, 85, 0.16)',
  },
  shipment_proof: {
    tag: 'shipment_proof',
    stageOrder: '02',
    fileSlug: 'shipment-proof',
    group: 'shipping',
    isImportant: false,
    defaultTargetType: 'shipment',
    compressionProfile: 'screenshot',
    pillBg: '#DBEAFE',
    pillText: '#1D4ED8',
    borderColor: 'rgba(29, 78, 216, 0.16)',
  },
  delivery_proof: {
    tag: 'delivery_proof',
    stageOrder: '03',
    fileSlug: 'delivery-proof',
    group: 'shipping',
    isImportant: false,
    defaultTargetType: 'shipment',
    compressionProfile: 'screenshot',
    pillBg: '#E0F2FE',
    pillText: '#0369A1',
    borderColor: 'rgba(3, 105, 161, 0.16)',
  },
  received_photo: {
    tag: 'received_photo',
    stageOrder: '04',
    fileSlug: 'received-photo',
    group: 'shipping',
    isImportant: false,
    defaultTargetType: 'shipment',
    compressionProfile: 'photo',
    pillBg: '#FEF3C7',
    pillText: '#92400E',
    borderColor: 'rgba(146, 64, 14, 0.16)',
  },
  return_qr: {
    tag: 'return_qr',
    stageOrder: '05',
    fileSlug: 'return-qr',
    group: 'return',
    isImportant: true,
    defaultTargetType: 'return',
    compressionProfile: 'code_crisp',
    pillBg: '#F3E8FF',
    pillText: '#7E22CE',
    borderColor: 'rgba(126, 34, 206, 0.24)',
  },
  return_label: {
    tag: 'return_label',
    stageOrder: '05',
    fileSlug: 'return-label',
    group: 'return',
    isImportant: true,
    defaultTargetType: 'return',
    compressionProfile: 'code_crisp',
    pillBg: '#EDE9FE',
    pillText: '#5B21B6',
    borderColor: 'rgba(91, 33, 182, 0.24)',
  },
  return_carrier_receipt: {
    tag: 'return_carrier_receipt',
    stageOrder: '06',
    fileSlug: 'return-carrier-receipt',
    group: 'return',
    isImportant: true,
    defaultTargetType: 'return',
    compressionProfile: 'receipt',
    pillBg: '#FFE4E6',
    pillText: '#BE123C',
    borderColor: 'rgba(190, 18, 60, 0.22)',
  },
  return_store_receipt: {
    tag: 'return_store_receipt',
    stageOrder: '06',
    fileSlug: 'return-store-receipt',
    group: 'return',
    isImportant: true,
    defaultTargetType: 'return',
    compressionProfile: 'receipt',
    pillBg: '#FCE7F3',
    pillText: '#9D174D',
    borderColor: 'rgba(157, 23, 77, 0.22)',
  },
  return_delivery_proof: {
    tag: 'return_delivery_proof',
    stageOrder: '07',
    fileSlug: 'return-delivery-proof',
    group: 'return',
    isImportant: false,
    defaultTargetType: 'return',
    compressionProfile: 'screenshot',
    pillBg: '#E0E7FF',
    pillText: '#3730A3',
    borderColor: 'rgba(55, 48, 163, 0.16)',
  },
  return_completed: {
    tag: 'return_completed',
    stageOrder: '08',
    fileSlug: 'return-completed',
    group: 'return',
    isImportant: false,
    defaultTargetType: 'return',
    compressionProfile: 'screenshot',
    pillBg: '#C7D2FE',
    pillText: '#312E81',
    borderColor: 'rgba(49, 46, 129, 0.16)',
  },
  bank_refund: {
    tag: 'bank_refund',
    stageOrder: '09',
    fileSlug: 'bank-refund',
    group: 'return',
    isImportant: false,
    defaultTargetType: 'return',
    compressionProfile: 'screenshot',
    pillBg: '#DCFCE7',
    pillText: '#15803D',
    borderColor: 'rgba(21, 128, 61, 0.18)',
  },
  other: {
    tag: 'other',
    stageOrder: '99',
    fileSlug: 'other',
    group: 'other',
    isImportant: false,
    defaultTargetType: 'order',
    compressionProfile: 'screenshot',
    pillBg: '#F2F2F7',
    pillText: '#6E6E73',
    borderColor: 'rgba(60, 60, 67, 0.14)',
  },
};

const CANONICAL_SET = new Set<string>(CANONICAL_ATTACHMENT_TAGS);

const LEGACY_TO_CANONICAL: Record<LegacyAttachmentCategory, CanonicalAttachmentTag> = {
  qr_code: 'return_qr',
  invoice: 'order_screenshot',
  receipt: 'return_carrier_receipt',
  photo: 'received_photo',
};

export function isLegacyAttachmentCategory(
  category: AttachmentCategory | string | undefined,
): category is LegacyAttachmentCategory {
  return (
    category === 'invoice' ||
    category === 'receipt' ||
    category === 'qr_code' ||
    category === 'photo'
  );
}

/**
 * Maps any valid canonical or legacy category string to its CanonicalAttachmentTag
 * for compression profiles, stage ordering, priority flags, and deterministic naming.
 */
export function normalizeAttachmentCategory(
  category: AttachmentCategory | string | undefined,
): CanonicalAttachmentTag {
  const clean = (category ?? '').trim();
  if (CANONICAL_SET.has(clean)) {
    return clean as CanonicalAttachmentTag;
  }
  if (isLegacyAttachmentCategory(clean)) {
    return LEGACY_TO_CANONICAL[clean];
  }
  return 'other';
}

export function getAttachmentTagMeta(
  category: AttachmentCategory | string | undefined,
): AttachmentTagMeta {
  return ATTACHMENT_TAG_META[normalizeAttachmentCategory(category)];
}

export function isImportantAttachmentCategory(
  category: AttachmentCategory | string | undefined,
): boolean {
  return getAttachmentTagMeta(category).isImportant;
}

export function isReturnQrCategory(
  category: AttachmentCategory | string | undefined,
): boolean {
  const canonical = normalizeAttachmentCategory(category);
  return canonical === 'return_qr';
}

export function getAttachmentTagLabel(
  category: AttachmentCategory | string | undefined,
  locale?: Locale,
): string {
  const dict = getDict(locale);
  const clean = (category ?? '').trim() as AttachmentCategory;
  const labels = dict.attachments.tags;
  if (clean && Object.prototype.hasOwnProperty.call(labels, clean)) {
    return labels[clean];
  }
  return labels.other;
}

export function isPdfFileLike(file: { type?: string; name?: string }): boolean {
  const mime = (file.type ?? '').trim().toLowerCase();
  if (mime === 'application/pdf' || mime.endsWith('/pdf')) return true;
  return /\.pdf$/i.test((file.name ?? '').trim());
}

export function isImageFileLike(file: { type?: string; name?: string }): boolean {
  const mime = (file.type ?? '').trim().toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|heic|heif|gif|bmp|avif)$/i.test((file.name ?? '').trim());
}

/**
 * Resolves the smart auto-tag when uploading during Return creation / Request stage:
 * PDF files auto-tag as `return_label`, images/other auto-tag as `return_qr`.
 */
export function resolveReturnDropoffCodeTag(
  file?: { type?: string; name?: string } | null,
): CanonicalAttachmentTag {
  if (file && isPdfFileLike(file)) return 'return_label';
  return 'return_qr';
}

export function getDefaultTagForShipmentStatus(status: ShipmentStatus): CanonicalAttachmentTag {
  return status === 'delivered' ? 'delivery_proof' : 'shipment_proof';
}

export function getDefaultTagForReturnForm(
  method: ReturnMethod,
  status: ReturnStatus,
  file?: { type?: string; name?: string } | null,
): CanonicalAttachmentTag {
  if (status === 'refunded') return 'bank_refund';
  if (status === 'return_completed') {
    return method === 'in_store' ? 'return_store_receipt' : 'return_completed';
  }
  if (status === 'delivered') return 'return_delivery_proof';
  if (status === 'shipped') return 'return_carrier_receipt';
  return resolveReturnDropoffCodeTag(file);
}

export function getDefaultTagForReturnTransition(
  dialogKind: Exclude<ReturnTransitionDialogKind, 'none'>,
  file?: { type?: string; name?: string } | null,
): CanonicalAttachmentTag {
  switch (dialogKind) {
    case 'requested':
      return resolveReturnDropoffCodeTag(file);
    case 'shipped':
      return 'return_carrier_receipt';
    case 'delivered':
      return 'return_delivery_proof';
    case 'return_completed':
      return 'return_completed';
    case 'in_store_completed':
      return 'return_store_receipt';
    case 'refunded':
      return 'bank_refund';
  }
}

/**
 * Sorts attachments cleanly by lifecycle stage (`01` -> `99`), then by creation timestamp
 * (earliest first within a stage, falling back to `attachment_id`).
 */
export function sortAttachmentsByLifecycle(
  attachments: readonly AttachmentRecord[],
): AttachmentRecord[] {
  return [...attachments].sort((a, b) => {
    const orderA = getAttachmentTagMeta(a.category).stageOrder;
    const orderB = getAttachmentTagMeta(b.category).stageOrder;
    if (orderA !== orderB) return orderA.localeCompare(orderB);
    const timeA = a.created_at || '';
    const timeB = b.created_at || '';
    if (timeA !== timeB) return timeA.localeCompare(timeB);
    return a.attachment_id.localeCompare(b.attachment_id);
  });
}
