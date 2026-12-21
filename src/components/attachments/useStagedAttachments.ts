import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AttachmentTargetType,
  CanonicalAttachmentTag,
} from '../../types/domain';
import { compressAttachmentFile } from '../../lib/attachmentCompression';
import {
  isImageFileLike,
  isPdfFileLike,
} from '../../lib/attachmentTags';
import type { UploadAttachmentItemInput } from '../../services/workspaceService';
import {
  computeRetaggedDrafts,
  filterIncomingAttachmentFiles,
  MAX_IMAGE_INPUT_BYTES,
  MAX_PDF_INPUT_BYTES,
  resolveSmartAttachmentTarget,
  shouldIgnoreClipboardImagePaste,
  stagedDraftsToUploadItems,
  type RejectedFileSummary,
  type StagedAttachmentDraft,
} from './stagedAttachmentHelpers';

export {
  computeRetaggedDrafts,
  filterIncomingAttachmentFiles,
  MAX_IMAGE_INPUT_BYTES,
  MAX_PDF_INPUT_BYTES,
  resolveSmartAttachmentTarget,
  shouldIgnoreClipboardImagePaste,
  type StagedAttachmentDraft,
};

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

function revokeStagedDraftUrls(drafts: readonly StagedAttachmentDraft[]): void {
  for (const draft of drafts) {
    safeRevokeUrl(draft.previewUrl);
  }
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
 * Shared post-mutation attachment submit helper used across all 6 form and status-transition sheets:
 * converts staged drafts into upload items, runs `uploadAttachments(..., { silentSuccessToast: true })`,
 * prunes uploaded drafts on partial failure, formats retry errors, or resets staged drafts on full success.
 */
export async function flushStagedAttachments(params: {
  staged: Pick<
    StagedAttachmentsController,
    'drafts' | 'pruneUploadedDrafts' | 'setUploadError' | 'reset'
  >;
  orderId: string;
  targetType: AttachmentTargetType;
  targetId: string;
  dateStr?: string;
  notes?: string;
  silentSuccessToast?: boolean;
  requireUploadedOrQueued?: boolean;
  uploadAttachments: (
    orderId: string,
    items: readonly UploadAttachmentItemInput[],
    options?: { silentSuccessToast?: boolean },
  ) => Promise<{
    uploaded?: readonly unknown[];
    uploadedDraftIds: string[];
    queuedCount?: number;
    failed: Array<{ fileName: string; reason: string }>;
  }>;
  formatRetryHint?: (failedCount: number) => string;
}): Promise<boolean> {
  const {
    staged,
    orderId,
    targetType,
    targetId,
    dateStr,
    notes,
    silentSuccessToast = true,
    requireUploadedOrQueued = false,
    uploadAttachments,
    formatRetryHint,
  } = params;

  if (staged.drafts.length === 0) {
    return true;
  }

  const uploadItems = stagedDraftsToUploadItems(staged.drafts, targetType, targetId, {
    dateStr,
    notes,
  });
  const res = await uploadAttachments(
    orderId,
    uploadItems,
    silentSuccessToast ? { silentSuccessToast: true } : undefined,
  );
  if (res.uploadedDraftIds.length > 0) {
    staged.pruneUploadedDrafts(res.uploadedDraftIds);
  }
  if (res.failed.length > 0) {
    const detail = res.failed.map((item) => `${item.fileName}: ${item.reason}`).join(' · ');
    staged.setUploadError(
      formatRetryHint ? `${formatRetryHint(res.failed.length)} (${detail})` : detail,
    );
    return false;
  }
  if (
    requireUploadedOrQueued &&
    (res.uploaded?.length ?? 0) === 0 &&
    (res.queuedCount ?? 0) === 0
  ) {
    return false;
  }
  staged.reset();
  return true;
}

function useTrackedPreviewUrls() {
  const allocatedUrlsRef = useRef<Set<string>>(new Set());

  const allocateTrackedUrl = useCallback((blob: Blob): string => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return '';
    const url = URL.createObjectURL(blob);
    if (url) allocatedUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeTrackedUrl = useCallback((url: string | undefined): void => {
    if (!url) return;
    allocatedUrlsRef.current.delete(url);
    safeRevokeUrl(url);
  }, []);

  const revokeAllTrackedUrls = useCallback((extraDrafts?: readonly StagedAttachmentDraft[]) => {
    if (extraDrafts) revokeStagedDraftUrls(extraDrafts);
    for (const url of allocatedUrlsRef.current) safeRevokeUrl(url);
    allocatedUrlsRef.current.clear();
  }, []);

  return { allocateTrackedUrl, revokeTrackedUrl, revokeAllTrackedUrls };
}

function resolveNextRejectedSummary(
  prev: RejectedFileSummary | null,
  acceptedCount: number,
  rejectedUnsupportedCount: number,
  rejectedTooLargeCount: number,
): RejectedFileSummary | null {
  if (rejectedUnsupportedCount > 0 || rejectedTooLargeCount > 0) {
    return {
      unsupportedCount: rejectedUnsupportedCount,
      tooLargeCount: rejectedTooLargeCount,
    };
  }
  return acceptedCount > 0 ? null : prev;
}

function pruneDraftsByIds(
  prev: StagedAttachmentDraft[],
  idSet: ReadonlySet<string>,
  revokeTrackedUrl: (url: string | undefined) => void,
): StagedAttachmentDraft[] {
  for (const d of prev) {
    if (idSet.has(d.id)) revokeTrackedUrl(d.previewUrl);
  }
  return prev.filter((d) => !idSet.has(d.id));
}

function buildStagedPlaceholders(
  accepted: readonly File[],
  options: {
    activeTag: CanonicalAttachmentTag;
    resolveTagForFile?: (file: File) => CanonicalAttachmentTag;
  },
  allocateTrackedUrl: (blob: Blob) => string,
  epochMap: Map<string, number>,
): StagedAttachmentDraft[] {
  return accepted.map((file) => {
    const tag = options.resolveTagForFile ? options.resolveTagForFile(file) : options.activeTag;
    const isPdf = isPdfFileLike(file);
    const previewUrl = !isPdf ? allocateTrackedUrl(file) : '';
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const epoch = 1;
    epochMap.set(id, epoch);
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
}

function applyCompressionResultToDrafts(
  prev: StagedAttachmentDraft[],
  params: {
    draftId: string;
    epoch: number;
    result: Awaited<ReturnType<typeof compressAttachmentFile>>;
    nextPreviewUrl: string;
    revokeTrackedUrl: (url: string | undefined) => void;
  },
): StagedAttachmentDraft[] {
  const { draftId, epoch, result, nextPreviewUrl, revokeTrackedUrl } = params;
  const current = prev.find((d) => d.id === draftId);
  if (!current || current.compressionEpoch !== epoch) {
    revokeTrackedUrl(nextPreviewUrl);
    return prev;
  }
  const resolvedPreviewUrl = nextPreviewUrl || current.previewUrl;
  if (nextPreviewUrl && current.previewUrl && nextPreviewUrl !== current.previewUrl) {
    revokeTrackedUrl(current.previewUrl);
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

  const { allocateTrackedUrl, revokeTrackedUrl, revokeAllTrackedUrls } = useTrackedPreviewUrls();
  const latestEpochByIdRef = useRef<Map<string, number>>(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const epochMap = latestEpochByIdRef.current;
    return () => {
      mountedRef.current = false;
      epochMap.clear();
      revokeAllTrackedUrls(draftsRef.current);
    };
  }, [revokeAllTrackedUrls]);

  const runCompressionForDraft = useCallback(
    async (draftId: string, originalFile: File, category: CanonicalAttachmentTag, epoch: number) => {
      const result = await compressAttachmentFile(originalFile, category);
      if (!mountedRef.current || latestEpochByIdRef.current.get(draftId) !== epoch) return;
      const nextPreviewUrl = result.wasCompressed ? allocateTrackedUrl(result.file) : '';
      setDrafts((prev) =>
        applyCompressionResultToDrafts(prev, { draftId, epoch, result, nextPreviewUrl, revokeTrackedUrl }),
      );
    },
    [allocateTrackedUrl, revokeTrackedUrl],
  );

  const enqueueFiles = useCallback<StagedAttachmentsController['enqueueFiles']>(
    async (incoming, options) => {
      const { accepted, rejectedUnsupportedCount, rejectedTooLargeCount } =
        filterIncomingAttachmentFiles(incoming, { allowPdf: options.allowPdf });
      setRejectedSummary((prev) =>
        resolveNextRejectedSummary(prev, accepted.length, rejectedUnsupportedCount, rejectedTooLargeCount),
      );
      if (accepted.length === 0) return;

      setUploadError(null);
      const placeholders = buildStagedPlaceholders(accepted, options, allocateTrackedUrl, latestEpochByIdRef.current);
      setDrafts((prev) => {
        const next = [...prev, ...placeholders];
        draftsRef.current = next;
        return next;
      });
      for (const p of placeholders) {
        if (p.compressing) await runCompressionForDraft(p.id, p.originalFile, p.category, p.compressionEpoch);
      }
    },
    [allocateTrackedUrl, runCompressionForDraft],
  );

  const removeDraft = useCallback(
    (id: string) => {
      latestEpochByIdRef.current.delete(id);
      const willBeEmpty = draftsRef.current.every((d) => d.id === id);
      setDrafts((prev) => {
        const next = pruneDraftsByIds(prev, new Set([id]), revokeTrackedUrl);
        draftsRef.current = next;
        return next;
      });
      if (willBeEmpty) setUploadError(null);
    },
    [revokeTrackedUrl],
  );

  const applyRetaggedDraftsResult = useCallback(
    (res: ReturnType<typeof computeRetaggedDrafts>) => {
      for (const job of res.recompressJobs) {
        latestEpochByIdRef.current.set(job.id, job.epoch);
      }
      draftsRef.current = res.updatedDrafts;
      setDrafts(res.updatedDrafts);
      if (res.recompressJobs.length > 0) {
        void (async () => {
          for (const job of res.recompressJobs) {
            await runCompressionForDraft(job.id, job.file, job.category, job.epoch);
          }
        })();
      }
    },
    [runCompressionForDraft],
  );

  const retagDrafts = useCallback<StagedAttachmentsController['retagDrafts']>(
    (resolveNextCategory, options) => {
      if (draftsRef.current.length === 0) return;
      applyRetaggedDraftsResult(
        computeRetaggedDrafts(draftsRef.current, resolveNextCategory, options),
      );
    },
    [applyRetaggedDraftsResult],
  );

  const retagSingleDraft = useCallback(
    (id: string, nextCategory: CanonicalAttachmentTag) => {
      const target = draftsRef.current.find((d) => d.id === id);
      if (!target || target.category === nextCategory) return;
      applyRetaggedDraftsResult(
        computeRetaggedDrafts(draftsRef.current, () => nextCategory, {
          onlyDraftId: id,
          pinMatched: true,
        }),
      );
    },
    [applyRetaggedDraftsResult],
  );

  const pruneUploadedDrafts = useCallback(
    (uploadedDraftIds: readonly string[]) => {
      if (uploadedDraftIds.length === 0) return;
      const idSet = new Set(uploadedDraftIds);
      for (const id of idSet) latestEpochByIdRef.current.delete(id);
      setDrafts((prev) => {
        const next = pruneDraftsByIds(prev, idSet, revokeTrackedUrl);
        draftsRef.current = next;
        return next;
      });
    },
    [revokeTrackedUrl],
  );

  const reset = useCallback(() => {
    latestEpochByIdRef.current.clear();
    const snapshotToRevoke = draftsRef.current;
    draftsRef.current = [];
    revokeAllTrackedUrls(snapshotToRevoke);
    setDrafts((prev) => {
      revokeStagedDraftUrls(prev);
      return [];
    });
    setRejectedSummary(null);
    setUploadError(null);
  }, [revokeAllTrackedUrls]);

  const clearRejectedSummary = useCallback(() => setRejectedSummary(null), []);

  return {
    drafts,
    hasCompressingDrafts: drafts.some((d) => d.compressing),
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
