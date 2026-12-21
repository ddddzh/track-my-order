import { useEffect, useState } from 'react';
import {
  Check,
  ExternalLink,
  FileText,
  Loader2,
  Pencil,
  QrCode,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { AttachmentRecord, CanonicalAttachmentTag } from '../../types/domain';
import { formatFileSize } from '../../lib/attachmentCompression';
import {
  getExternalAttachmentOpenUrl,
  getMediaAuthEpoch,
  makeAttachmentPreviewKey,
  releaseAttachmentPreviewKey,
  resolveInlineImagePreviewUrl,
  retainAttachmentPreviewKey,
  subscribeMediaAuthEpoch,
} from '../../lib/attachmentPreview';
import {
  CANONICAL_ATTACHMENT_TAGS,
  getAttachmentTagLabel,
  getAttachmentTagMeta,
  isImageFileLike,
  isPdfFileLike,
  isReturnQrCategory,
  normalizeAttachmentCategory,
} from '../../lib/attachmentTags';
import { useI18n } from '../../i18n';
import { isPendingQueuedAttachment, useAppStore } from '../../store/useAppStore';
import { useModalStackRegistration } from '../ui/SheetModal';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';

interface AttachmentLightboxProps {
  attachment: AttachmentRecord | null;
  onClose: () => void;
  canEdit: boolean;
  workspaceMode: 'google' | 'memory';
  targetLabel?: string;
}

export function AttachmentLightbox({
  attachment,
  onClose,
  canEdit,
  workspaceMode,
  targetLabel,
}: AttachmentLightboxProps) {
  const { locale, dict } = useI18n();
  const { busyMessage, updateAttachment, deleteAttachment } = useAppStore();

  const [previewSrc, setPreviewSrc] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [authEpoch, setAuthEpoch] = useState<number>(() => getMediaAuthEpoch());

  useEffect(() => {
    return subscribeMediaAuthEpoch((nextEpoch) => setAuthEpoch(nextEpoch));
  }, []);

  const [editingMeta, setEditingMeta] = useState(false);
  const [draftTag, setDraftTag] = useState<CanonicalAttachmentTag>('other');
  const [draftNotes, setDraftNotes] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const attId = attachment?.attachment_id ?? '';
  const driveFileId = attachment?.drive_file_id ?? '';
  const isPdf = attachment
    ? isPdfFileLike({ type: attachment.mime_type, name: attachment.file_name })
    : false;
  const isImage = attachment
    ? !isPdf && isImageFileLike({ type: attachment.mime_type, name: attachment.file_name })
    : false;
  const modalGuard = useAsyncModalGuard(Boolean(attachment), attId);
  const guardedClose = modalGuard.createGuardedClose(onClose);
  const isActionBusy = Boolean(busyMessage) || modalGuard.submitting;

  useEffect(() => {
    setEditingMeta(false);
    setConfirmDelete(false);
    if (!attachment) return;
    setDraftTag(normalizeAttachmentCategory(attachment.category));
    setDraftNotes(attachment.notes ?? '');
    // Only reset draft form state when switching to a different attachment ID
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attId]);

  useEffect(() => {
    if (!attId || !isImage) {
      setPreviewSrc('');
      setLoadingPreview(false);
      setPreviewFailed(false);
      return;
    }

    let cancelled = false;
    const retainedKey =
      workspaceMode === 'google' &&
      driveFileId &&
      !driveFileId.startsWith('mem_') &&
      !driveFileId.startsWith('pending_blob:')
        ? makeAttachmentPreviewKey(driveFileId)
        : '';
    if (retainedKey) {
      retainAttachmentPreviewKey(retainedKey);
    }
    setLoadingPreview(true);
    setPreviewFailed(false);
    void resolveInlineImagePreviewUrl(driveFileId, { workspaceMode, size: 'full' })
      .then((url) => {
        if (cancelled) return;
        setPreviewSrc(url ?? '');
        setPreviewFailed(!url);
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
      if (retainedKey) {
        releaseAttachmentPreviewKey(retainedKey);
      }
    };
  }, [attId, driveFileId, isImage, workspaceMode, authEpoch]);

  // Register Lightbox on the shared SheetModal LIFO stack so Escape closes only the Lightbox
  useModalStackRegistration(Boolean(attachment), guardedClose);

  if (!attachment) return null;

  const a = dict.attachments;
  const tagMeta = getAttachmentTagMeta(attachment.category);
  const tagLabel = getAttachmentTagLabel(attachment.category, locale);
  const isQrMode = isImage && isReturnQrCategory(attachment.category);
  const isPendingLocal = isPendingQueuedAttachment(attachment);
  const externalUrl = isPendingLocal
    ? ''
    : getExternalAttachmentOpenUrl(
        attachment.drive_file_id,
        attachment.web_view_link,
        workspaceMode,
      );

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAttachmentId = attachment.attachment_id;
    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const updated = await updateAttachment(targetAttachmentId, {
        category: draftTag,
        notes: draftNotes,
      });
      if (updated && isCurrent()) {
        setEditingMeta(false);
      }
    });
  };

  const handleConfirmDelete = async () => {
    const targetAttachmentId = attachment.attachment_id;
    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const ok = await deleteAttachment(targetAttachmentId);
      if (ok && isCurrent()) {
        onClose();
      }
    });
  };

  return (
    <div
      role="dialog" aria-modal="true" aria-label={attachment.file_name}
      data-testid="attachment-lightbox"
      className="fixed inset-0 z-[80] flex flex-col bg-black/85 backdrop-blur-md"
      onClick={guardedClose}
    >
      {/* Top Bar */}
      <div
        className="flex items-center justify-between gap-3 px-4 py-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            style={{ backgroundColor: tagMeta.pillBg, color: tagMeta.pillText }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold"
          >
            {tagMeta.isImportant && <Star className="h-3 w-3 fill-current" />}
            {tagLabel}
          </span>
          {isPendingLocal && (
            <span className="rounded-full bg-[#FF9500]/25 px-2.5 py-0.5 text-[11.5px] font-semibold text-[#FFD60A]">
              {dict.sync.pendingBadge}
            </span>
          )}
          {targetLabel && (
            <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11.5px] font-medium text-white/90">
              {targetLabel}
            </span>
          )}
          <span className="text-[11.5px] tabular-nums text-white/70">
            {formatFileSize(attachment.file_size)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {externalUrl && (
            <a
              href={externalUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-white/25"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{dict.app.openInDrive}</span>
            </a>
          )}
          {canEdit && (
            <>
              {!isPendingLocal && (
                <button
                  type="button"
                  disabled={isActionBusy}
                  onClick={() => {
                    setConfirmDelete(false);
                    setEditingMeta((v) => !v);
                  }}
                  aria-label={a.lightboxEditTag}
                  title={a.lightboxEditTag}
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                    editingMeta ? 'bg-[#007AFF] text-white' : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  <Pencil className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                disabled={isActionBusy}
                onClick={() => {
                  setEditingMeta(false);
                  setConfirmDelete((v) => !v);
                }}
                aria-label={dict.app.delete}
                title={dict.app.delete}
                className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                  confirmDelete
                    ? 'bg-[#FF3B30] text-white'
                    : 'bg-white/15 text-white hover:bg-[#FF3B30]/80'
                }`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            disabled={modalGuard.submitting}
            onClick={guardedClose}
            aria-label={dict.app.close}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-45"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Center Content */}
      <div
        className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto px-4 pb-6"
        onClick={(e) => e.stopPropagation()}
      >
        {isQrMode && (
          <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[12px] font-medium text-white">
            <QrCode className="h-3.5 w-3.5 text-[#E9D5FF]" />
            {a.lightboxQrBanner}
          </div>
        )}

        {isImage ? (
          loadingPreview ? (
            <div className="flex flex-col items-center gap-2 text-white/80">
              <Loader2 className="h-7 w-7 animate-spin" />
              <span className="text-[13px]">{dict.app.loading}</span>
            </div>
          ) : previewSrc && !previewFailed ? (
            <div
              className={
                isQrMode
                  ? 'rounded-3xl bg-white p-5 shadow-2xl ring-4 ring-white/90'
                  : 'overflow-hidden rounded-2xl bg-white/95 shadow-2xl'
              }
            >
              <img
                src={previewSrc}
                alt={attachment.file_name}
                onError={() => setPreviewFailed(true)}
                className={
                  isQrMode
                    ? 'max-h-[68vh] max-w-[84vw] rounded-xl object-contain'
                    : 'max-h-[72vh] max-w-[92vw] object-contain'
                }
              />
            </div>
          ) : (
            <div className="max-w-sm rounded-2xl bg-white/10 p-6 text-center text-white">
              <p className="text-[13.5px] text-white/85">{a.lightboxPreviewUnavailable}</p>
              {externalUrl && (
                <a
                  href={externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-4 py-2 text-[13px] font-semibold text-white"
                >
                  <ExternalLink className="h-4 w-4" />
                  {dict.app.openInDrive}
                </a>
              )}
            </div>
          )
        ) : (
          <div className="max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FF3B30]/10 text-[#FF3B30]">
              <FileText className="h-7 w-7" />
            </div>
            <div className="mt-3 break-all font-mono text-[13px] font-semibold text-[#1C1C1E]">
              {attachment.file_name}
            </div>
            <p className="mt-1.5 text-[12.5px] text-[#6E6E73]">
              {isPdf ? a.lightboxPdfNotice : a.lightboxPreviewUnavailable}
            </p>
            {externalUrl && (
              <a
                href={externalUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#0066D6]"
              >
                <ExternalLink className="h-4 w-4" />
                {dict.app.openInDrive}
              </a>
            )}
          </div>
        )}

        {/* Filename + Notes footer */}
        <div className="mt-3 max-w-lg text-center">
          <div className="break-all font-mono text-[11.5px] text-white/75">
            {attachment.file_name}
          </div>
          {attachment.notes && !editingMeta && (
            <p className="mt-1 text-[13px] text-white/95">{attachment.notes}</p>
          )}
        </div>

        {/* Inline Edit Tag & Note Panel */}
        {editingMeta && canEdit && (
          <form
            onSubmit={handleSaveMeta}
            className="mt-4 w-full max-w-lg space-y-3 rounded-2xl bg-white p-4 text-[#1C1C1E] shadow-2xl"
          >
            <div className="text-[12px] font-semibold text-[#6E6E73]">{a.lightboxEditTag}</div>
            <div className="flex flex-wrap gap-1.5">
              {CANONICAL_ATTACHMENT_TAGS.map((tag) => {
                const meta = getAttachmentTagMeta(tag);
                const selected = draftTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setDraftTag(tag)}
                    style={
                      selected
                        ? {
                            backgroundColor: meta.pillBg,
                            color: meta.pillText,
                            borderColor: meta.borderColor,
                          }
                        : undefined
                    }
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${
                      selected
                        ? 'ring-2 ring-[#007AFF]/35'
                        : 'border-black/[0.08] bg-[#F2F2F7] text-[#48484A] hover:bg-[#E5E5EA]'
                    }`}
                  >
                    {meta.isImportant && <Star className="h-2.5 w-2.5 fill-current" />}
                    {getAttachmentTagLabel(tag, locale)}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={draftNotes}
              onChange={(e) => setDraftNotes(e.target.value)}
              placeholder={a.notesPlaceholder}
              className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[13px] text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingMeta(false)}
                className="rounded-xl px-3 py-1.5 text-[13px] font-medium text-[#6E6E73] hover:bg-black/[0.05]"
              >
                {dict.app.cancel}
              </button>
              <button
                type="submit"
                disabled={isActionBusy}
                className="inline-flex items-center gap-1 rounded-xl bg-[#007AFF] px-4 py-1.5 text-[13px] font-semibold text-white hover:bg-[#0066D6] disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5" />
                {a.lightboxSaveMeta}
              </button>
            </div>
          </form>
        )}

        {/* Inline Delete Confirmation */}
        {confirmDelete && canEdit && (
          <div className="mt-4 flex w-full max-w-lg flex-col gap-3 rounded-2xl bg-white p-4 text-[#1C1C1E] shadow-2xl sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[13px] font-medium text-[#D70015]">{a.lightboxDeleteConfirm}</p>
            <div className="flex shrink-0 items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-xl bg-[#F2F2F7] px-3 py-1.5 text-[12.5px] font-medium text-[#3A3A3C]"
              >
                {dict.app.cancel}
              </button>
              <button
                type="button"
                disabled={isActionBusy}
                onClick={handleConfirmDelete}
                className="rounded-xl bg-[#FF3B30] px-3.5 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-45"
              >
                {dict.app.confirmDelete}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
