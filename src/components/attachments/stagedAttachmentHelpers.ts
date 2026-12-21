import type {
  AttachmentTargetType,
  CanonicalAttachmentTag,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import {
  getAttachmentTagMeta,
  isImageFileLike,
  isPdfFileLike,
} from '../../lib/attachmentTags';
import type { UploadAttachmentItemInput } from '../../services/workspaceService';

export const MAX_IMAGE_INPUT_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_INPUT_BYTES = 15 * 1024 * 1024;

export interface StagedAttachmentDraft {
  id: string;
  originalFile: File;
  compressedFile: File;
  category: CanonicalAttachmentTag;
  originalSize: number;
  compressedSize: number;
  wasCompressed: boolean;
  previewUrl: string;
  isPdf: boolean;
  compressing: boolean;
  /** Monotonic per-draft compression generation so stale async completions are safely discarded. */
  compressionEpoch: number;
  /** True when the user explicitly toggled this specific draft's tag pill. */
  tagPinned?: boolean;
}

export interface RejectedFileSummary {
  unsupportedCount: number;
  tooLargeCount: number;
}

interface FilteredIncomingFiles {
  accepted: File[];
  rejectedUnsupportedCount: number;
  rejectedTooLargeCount: number;
}

/**
 * Pure strict validator for incoming attachment files (fixes AUD-01 `|| allowPdf` short-circuit):
 * - Rejects empty (0-byte) files.
 * - Accepts images (`isImageFileLike`) up to 25 MB raw pre-compression.
 * - Accepts PDFs (`isPdfFileLike`) ONLY when `allowPdf` is true, up to 15 MB.
 * - Rejects all other file types (.zip, .exe, .mp4, .csv, etc.).
 */
export function filterIncomingAttachmentFiles(
  incoming: ArrayLike<File> | Iterable<File>,
  options: { allowPdf?: boolean } = {},
): FilteredIncomingFiles {
  const allowPdf = Boolean(options.allowPdf);
  const accepted: File[] = [];
  let rejectedUnsupportedCount = 0;
  let rejectedTooLargeCount = 0;

  for (const file of Array.from(incoming)) {
    if (!file || file.size <= 0) {
      rejectedUnsupportedCount += 1;
      continue;
    }
    const isPdf = isPdfFileLike(file);
    if (isPdf) {
      if (!allowPdf) {
        rejectedUnsupportedCount += 1;
        continue;
      }
      if (file.size > MAX_PDF_INPUT_BYTES) {
        rejectedTooLargeCount += 1;
        continue;
      }
      accepted.push(file);
      continue;
    }

    if (!isImageFileLike(file)) {
      rejectedUnsupportedCount += 1;
      continue;
    }

    if (file.size > MAX_IMAGE_INPUT_BYTES) {
      rejectedTooLargeCount += 1;
      continue;
    }

    accepted.push(file);
  }

  return { accepted, rejectedUnsupportedCount, rejectedTooLargeCount };
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'date',
  'datetime-local',
  'file',
  'hidden',
  'image',
  'month',
  'radio',
  'range',
  'reset',
  'submit',
  'time',
  'week',
]);

/**
 * Guards global `window` clipboard paste interception so copying rich cells/HTML text from
 * Google Sheets, Excel, or emails into a text `<input>` / `<textarea>` / `contenteditable` field
 * performs normal text paste instead of hijacking it with the bitmap image representation.
 */
export function shouldIgnoreClipboardImagePaste(event: {
  target: EventTarget | null;
  clipboardData: Pick<DataTransfer, 'types' | 'getData'> | null | undefined;
}): boolean {
  const target = event.target as
    | (EventTarget & { tagName?: string; type?: string; isContentEditable?: boolean })
    | null;
  const tagName = typeof target?.tagName === 'string' ? target.tagName.toUpperCase() : '';
  const inputType = typeof target?.type === 'string' ? target.type.toLowerCase() : 'text';
  const isTextInput = tagName === 'INPUT' && !NON_TEXT_INPUT_TYPES.has(inputType);
  const isEditable =
    isTextInput ||
    tagName === 'TEXTAREA' ||
    Boolean(target?.isContentEditable);

  if (!isEditable) return false;

  const cd = event.clipboardData;
  if (!cd) return false;

  if (typeof cd.getData === 'function') {
    const plain = cd.getData('text/plain');
    if (plain && plain.length > 0) return true;
  } else if (cd.types && Array.from(cd.types).includes('text/plain')) {
    return true;
  }

  return false;
}

/**
 * Resolves a sensible default entity target for a selected attachment tag, supporting both
 * single-entity and multi-entity orders (prefers the most relevant active shipment/return).
 */
export function resolveSmartAttachmentTarget(
  tag: CanonicalAttachmentTag,
  currentTargetType: AttachmentTargetType,
  currentTargetId: string,
  orderId: string,
  shipments: readonly ShipmentRecord[],
  returns: readonly ReturnRecord[],
  options?: { force?: boolean },
): { targetType: AttachmentTargetType; targetId: string } {
  const meta = getAttachmentTagMeta(tag);
  if (meta.defaultTargetType === 'order') {
    if (options?.force || currentTargetType !== 'order') {
      return { targetType: 'order', targetId: orderId };
    }
    return { targetType: currentTargetType, targetId: currentTargetId || orderId };
  }

  if (meta.defaultTargetType === 'shipment') {
    if ((options?.force || currentTargetType !== 'shipment') && shipments.length > 0) {
      const active =
        shipments.find((s) => s.status !== 'delivered') ?? shipments[shipments.length - 1];
      return { targetType: 'shipment', targetId: active.shipment_id };
    }
    if (shipments.length === 0 && currentTargetType === 'return') {
      return { targetType: 'order', targetId: orderId };
    }
    return { targetType: currentTargetType, targetId: currentTargetId || orderId };
  }

  if (meta.defaultTargetType === 'return') {
    if ((options?.force || currentTargetType !== 'return') && returns.length > 0) {
      const active = returns.find((r) => r.status !== 'refunded') ?? returns[returns.length - 1];
      return { targetType: 'return', targetId: active.return_id };
    }
    if (returns.length === 0 && currentTargetType === 'shipment') {
      return { targetType: 'order', targetId: orderId };
    }
    return { targetType: currentTargetType, targetId: currentTargetId || orderId };
  }

  return { targetType: currentTargetType, targetId: currentTargetId || orderId };
}

/**
 * Pure draft retagging transition planner (clears `tagPinned` whenever `respectPinned` is false,
 * even when the resolved category happens to match, so context switches never leave stale pins).
 */
export function computeRetaggedDrafts(
  currentDrafts: readonly StagedAttachmentDraft[],
  resolveNextCategory: (draft: StagedAttachmentDraft) => CanonicalAttachmentTag,
  options?: { respectPinned?: boolean; onlyDraftId?: string; pinMatched?: boolean },
): {
  updatedDrafts: StagedAttachmentDraft[];
  recompressJobs: Array<{
    id: string;
    file: File;
    category: CanonicalAttachmentTag;
    epoch: number;
  }>;
} {
  const respectPinned = Boolean(options?.respectPinned);
  const onlyDraftId = options?.onlyDraftId;
  const pinMatched = Boolean(options?.pinMatched);
  const recompressJobs: Array<{
    id: string;
    file: File;
    category: CanonicalAttachmentTag;
    epoch: number;
  }> = [];

  const updatedDrafts = currentDrafts.map((draft) => {
    if (onlyDraftId && draft.id !== onlyDraftId) {
      return draft;
    }
    if (respectPinned && draft.tagPinned) {
      return draft;
    }
    const nextPinned = pinMatched ? true : respectPinned ? draft.tagPinned : false;
    const nextCategory = resolveNextCategory(draft);
    if (nextCategory === draft.category) {
      return nextPinned === draft.tagPinned ? draft : { ...draft, tagPinned: nextPinned };
    }
    const prevProfile = getAttachmentTagMeta(draft.category).compressionProfile;
    const nextProfile = getAttachmentTagMeta(nextCategory).compressionProfile;
    const needsRecompress = !draft.isPdf && (prevProfile !== nextProfile || draft.compressing);

    if (!needsRecompress) {
      return { ...draft, category: nextCategory, tagPinned: nextPinned };
    }

    const nextEpoch = draft.compressionEpoch + 1;
    recompressJobs.push({
      id: draft.id,
      file: draft.originalFile,
      category: nextCategory,
      epoch: nextEpoch,
    });
    return {
      ...draft,
      category: nextCategory,
      tagPinned: nextPinned,
      compressing: true,
      compressionEpoch: nextEpoch,
    };
  });

  return { updatedDrafts, recompressJobs };
}

export function stagedDraftsToUploadItems(
  drafts: readonly StagedAttachmentDraft[],
  targetType: AttachmentTargetType,
  targetId: string,
  options?: { dateStr?: string; notes?: string },
): UploadAttachmentItemInput[] {
  return drafts.map((draft) => ({
    clientDraftId: draft.id,
    file: draft.originalFile,
    precompressedFile: draft.compressing ? undefined : draft.compressedFile,
    targetType,
    targetId,
    category: draft.category,
    dateStr: options?.dateStr,
    notes: options?.notes,
  }));
}
