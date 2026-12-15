import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AttachmentTargetType,
  CanonicalAttachmentTag,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import { compressAttachmentFile } from '../../lib/attachmentCompression';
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

export interface FilteredIncomingFiles {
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

function safeRevokeUrl(url: string | undefined): void {
  if (!url) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

export function revokeStagedDraftUrls(drafts: readonly StagedAttachmentDraft[]): void {
  for (const draft of drafts) {
    safeRevokeUrl(draft.previewUrl);
  }
}

/**
 * Pure draft retagging transition planner (clears `tagPinned` whenever `respectPinned` is false,
 * even when the resolved category happens to match, so context switches never leave stale pins).
 */
export function computeRetaggedDrafts(
  currentDrafts: readonly StagedAttachmentDraft[],
  resolveNextCategory: (draft: StagedAttachmentDraft) => CanonicalAttachmentTag,
  options?: { respectPinned?: boolean },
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
  const recompressJobs: Array<{
    id: string;
    file: File;
    category: CanonicalAttachmentTag;
    epoch: number;
  }> = [];

  const updatedDrafts = currentDrafts.map((draft) => {
    if (respectPinned && draft.tagPinned) {
      return draft;
    }
    const nextPinned = respectPinned ? draft.tagPinned : false;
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

export interface StagedAttachmentsController {
  drafts: StagedAttachmentDraft[];
  hasCompressingDrafts: boolean;
  rejectedSummary: RejectedFileSummary | null;
  uploadError: string | null;
  setUploadError: React.Dispatch<React.SetStateAction<string | null>>;
  clearRejectedSummary: () => void;
  enqueueFiles: (
    incoming: FileList | File[],
    options: {
      activeTag: CanonicalAttachmentTag;
      resolveTagForFile?: (file: File) => CanonicalAttachmentTag;
      allowPdf?: boolean;
    },
  ) => Promise<void>;
  removeDraft: (id: string) => void;
  retagDrafts: (
    resolveNextCategory: (draft: StagedAttachmentDraft) => CanonicalAttachmentTag,
    options?: { respectPinned?: boolean },
  ) => void;
  retagSingleDraft: (id: string, nextCategory: CanonicalAttachmentTag) => void;
  pruneUploadedDrafts: (uploadedDraftIds: readonly string[]) => void;
  reset: () => void;
}

/**
 * Shared staged-attachment lifecycle hook used across all 7 form/transition/upload sheets:
 * - Strict file validation + size bounds (`AUD-01`)
 * - Epoch-guarded pre-compression and automatic re-compression on tag/profile changes (`AUD-04`)
 * - Guaranteed `URL.revokeObjectURL` cleanup on removal, reset, and component unmount (`AUD-06`)
 * - Idempotent partial-failure pruning so upload retries never duplicate already-uploaded files (`AUD-03`)
 */
export function useStagedAttachments(): StagedAttachmentsController {
  const [drafts, setDrafts] = useState<StagedAttachmentDraft[]>([]);
  const [rejectedSummary, setRejectedSummary] = useState<RejectedFileSummary | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const draftsRef = useRef<StagedAttachmentDraft[]>(drafts);
  draftsRef.current = drafts;

  const latestEpochByIdRef = useRef<Map<string, number>>(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      latestEpochByIdRef.current.clear();
      revokeStagedDraftUrls(draftsRef.current);
    };
  }, []);

  const runCompressionForDraft = useCallback(
    async (draftId: string, originalFile: File, category: CanonicalAttachmentTag, epoch: number) => {
      const result = await compressAttachmentFile(originalFile, category);

      const isStillCurrent =
        mountedRef.current && latestEpochByIdRef.current.get(draftId) === epoch;
      if (!isStillCurrent) {
        return;
      }

      const nextPreviewUrl =
        result.wasCompressed &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(result.file)
          : '';

      setDrafts((prev) => {
        const current = prev.find((d) => d.id === draftId);
        if (!current || current.compressionEpoch !== epoch) {
          safeRevokeUrl(nextPreviewUrl);
          return prev;
        }
        const resolvedPreviewUrl = nextPreviewUrl || current.previewUrl;
        if (nextPreviewUrl && current.previewUrl && nextPreviewUrl !== current.previewUrl) {
          safeRevokeUrl(current.previewUrl);
        }
        return prev.map((d) =>
          d.id === draftId
            ? {
                ...d,
                compressedFile: result.file,
                compressedSize: result.compressedSize,
                wasCompressed: result.wasCompressed,
                previewUrl: resolvedPreviewUrl,
                compressing: false,
              }
            : d,
        );
      });
    },
    [],
  );

  const enqueueFiles = useCallback<StagedAttachmentsController['enqueueFiles']>(
    async (incoming, options) => {
      const { accepted, rejectedUnsupportedCount, rejectedTooLargeCount } =
        filterIncomingAttachmentFiles(incoming, { allowPdf: options.allowPdf });

      if (rejectedUnsupportedCount > 0 || rejectedTooLargeCount > 0) {
        setRejectedSummary({
          unsupportedCount: rejectedUnsupportedCount,
          tooLargeCount: rejectedTooLargeCount,
        });
      } else if (accepted.length > 0) {
        setRejectedSummary(null);
      }

      if (accepted.length === 0) return;

      setUploadError(null);

      const placeholders: StagedAttachmentDraft[] = accepted.map((file) => {
        const tag = options.resolveTagForFile ? options.resolveTagForFile(file) : options.activeTag;
        const isPdf = isPdfFileLike(file);
        const previewUrl =
          !isPdf && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(file)
            : '';
        const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const epoch = 1;
        latestEpochByIdRef.current.set(id, epoch);
        return {
          id,
          originalFile: file,
          compressedFile: file,
          category: tag,
          originalSize: file.size,
          compressedSize: file.size,
          wasCompressed: false,
          previewUrl,
          isPdf,
          compressing: !isPdf && isImageFileLike(file),
          compressionEpoch: epoch,
        };
      });

      setDrafts((prev) => [...prev, ...placeholders]);

      for (const placeholder of placeholders) {
        if (!placeholder.compressing) continue;
        await runCompressionForDraft(
          placeholder.id,
          placeholder.originalFile,
          placeholder.category,
          placeholder.compressionEpoch,
        );
      }
    },
    [runCompressionForDraft],
  );

  const removeDraft = useCallback((id: string) => {
    latestEpochByIdRef.current.delete(id);
    setDrafts((prev) => {
      const target = prev.find((d) => d.id === id);
      if (target) safeRevokeUrl(target.previewUrl);
      const next = prev.filter((d) => d.id !== id);
      if (next.length === 0) {
        setUploadError(null);
      }
      return next;
    });
  }, []);

  const retagDrafts = useCallback<StagedAttachmentsController['retagDrafts']>(
    (resolveNextCategory, options) => {
      const currentDrafts = draftsRef.current;
      if (currentDrafts.length === 0) return;

      const { updatedDrafts, recompressJobs } = computeRetaggedDrafts(
        currentDrafts,
        resolveNextCategory,
        options,
      );

      for (const job of recompressJobs) {
        latestEpochByIdRef.current.set(job.id, job.epoch);
      }

      draftsRef.current = updatedDrafts;
      setDrafts(updatedDrafts);

      if (recompressJobs.length > 0) {
        // Run Canvas re-compressions sequentially to bound peak RAM on iOS Safari PWA
        void (async () => {
          for (const job of recompressJobs) {
            await runCompressionForDraft(job.id, job.file, job.category, job.epoch);
          }
        })();
      }
    },
    [runCompressionForDraft],
  );

  const retagSingleDraft = useCallback(
    (id: string, nextCategory: CanonicalAttachmentTag) => {
      const currentDrafts = draftsRef.current;
      const target = currentDrafts.find((d) => d.id === id);
      if (!target || target.category === nextCategory) return;

      const prevProfile = getAttachmentTagMeta(target.category).compressionProfile;
      const nextProfile = getAttachmentTagMeta(nextCategory).compressionProfile;
      const needsRecompress = !target.isPdf && (prevProfile !== nextProfile || target.compressing);
      const nextEpoch = needsRecompress ? target.compressionEpoch + 1 : target.compressionEpoch;

      if (needsRecompress) {
        latestEpochByIdRef.current.set(id, nextEpoch);
      }

      const updatedDrafts = currentDrafts.map((d) =>
        d.id === id
          ? {
              ...d,
              category: nextCategory,
              tagPinned: true,
              compressing: needsRecompress ? true : d.compressing,
              compressionEpoch: nextEpoch,
            }
          : d,
      );

      draftsRef.current = updatedDrafts;
      setDrafts(updatedDrafts);

      if (needsRecompress) {
        void runCompressionForDraft(id, target.originalFile, nextCategory, nextEpoch);
      }
    },
    [runCompressionForDraft],
  );

  const pruneUploadedDrafts = useCallback((uploadedDraftIds: readonly string[]) => {
    if (uploadedDraftIds.length === 0) return;
    const idSet = new Set(uploadedDraftIds);
    for (const id of idSet) {
      latestEpochByIdRef.current.delete(id);
    }
    setDrafts((prev) => {
      for (const d of prev) {
        if (idSet.has(d.id)) {
          safeRevokeUrl(d.previewUrl);
        }
      }
      return prev.filter((d) => !idSet.has(d.id));
    });
  }, []);

  const reset = useCallback(() => {
    latestEpochByIdRef.current.clear();
    setDrafts((prev) => {
      revokeStagedDraftUrls(prev);
      return [];
    });
    setRejectedSummary(null);
    setUploadError(null);
  }, []);

  const clearRejectedSummary = useCallback(() => {
    setRejectedSummary(null);
  }, []);

  const hasCompressingDrafts = drafts.some((d) => d.compressing);

  return {
    drafts,
    hasCompressingDrafts,
    rejectedSummary,
    uploadError,
    setUploadError,
    clearRejectedSummary,
    enqueueFiles,
    removeDraft,
    retagDrafts,
    retagSingleDraft,
    pruneUploadedDrafts,
    reset,
  };
}
