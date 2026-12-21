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
} from '../../lib/attachmentTags';
import { useI18n } from '../../i18n';

export function useLightboxPreviewSource(params: {
  attId: string;
  driveFileId: string;
  isImage: boolean;
  workspaceMode: 'google' | 'memory';
}) {
  const { attId, driveFileId, isImage, workspaceMode } = params;
  const [previewSrc, setPreviewSrc] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [authEpoch, setAuthEpoch] = useState<number>(() => getMediaAuthEpoch());

  useEffect(() => subscribeMediaAuthEpoch((nextEpoch) => setAuthEpoch(nextEpoch)), []);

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
    if (retainedKey) retainAttachmentPreviewKey(retainedKey);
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
      if (retainedKey) releaseAttachmentPreviewKey(retainedKey);
    };
  }, [attId, driveFileId, isImage, workspaceMode, authEpoch]);

  return { previewSrc, loadingPreview, previewFailed, setPreviewFailed };
}

export function LightboxTopBar({
  attachment,
  targetLabel,
  isPendingLocal,
  externalUrl,
  canEdit,
  isActionBusy,
  submitting,
  editingMeta,
  confirmDelete,
  onToggleEditMeta,
  onToggleConfirmDelete,
  onClose,
}: {
  attachment: AttachmentRecord;
  targetLabel?: string;
  isPendingLocal: boolean;
  externalUrl: string;
  canEdit: boolean;
  isActionBusy: boolean;
  submitting: boolean;
  editingMeta: boolean;
  confirmDelete: boolean;
  onToggleEditMeta: () => void;
  onToggleConfirmDelete: () => void;
  onClose: () => void;
}) {
  const { locale, dict } = useI18n();
  const a = dict.attachments;
  const tagMeta = getAttachmentTagMeta(attachment.category);
  const tagLabel = getAttachmentTagLabel(attachment.category, locale);

  return (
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
                onClick={onToggleEditMeta}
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
              onClick={onToggleConfirmDelete}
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
          disabled={submitting}
          onClick={onClose}
          aria-label={dict.app.close}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-45"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

export function LightboxMediaViewport({
  attachment,
  isImage,
  isPdf,
  isQrMode,
  loadingPreview,
  previewSrc,
  previewFailed,
  externalUrl,
  onImageError,
}: {
  attachment: AttachmentRecord;
  isImage: boolean;
  isPdf: boolean;
  isQrMode: boolean;
  loadingPreview: boolean;
  previewSrc: string;
  previewFailed: boolean;
  externalUrl: string;
  onImageError: () => void;
}) {
  const { dict } = useI18n();
  const a = dict.attachments;

  return (
    <>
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
              onError={onImageError}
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
    </>
  );
}

export function LightboxMetaEditor({
  draftTag,
  onSelectTag,
  draftNotes,
  onNotesChange,
  isActionBusy,
  onCancel,
  onSubmit,
}: {
  draftTag: CanonicalAttachmentTag;
  onSelectTag: (tag: CanonicalAttachmentTag) => void;
  draftNotes: string;
  onNotesChange: (next: string) => void;
  isActionBusy: boolean;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  const { locale, dict } = useI18n();
  const a = dict.attachments;

  return (
    <form
      onSubmit={onSubmit}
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
              onClick={() => onSelectTag(tag)}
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
        onChange={(e) => onNotesChange(e.target.value)}
        placeholder={a.notesPlaceholder}
        className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[13px] text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
      />
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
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
  );
}
