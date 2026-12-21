import { useEffect, useState } from 'react';
import type { AttachmentRecord, CanonicalAttachmentTag } from '../../types/domain';
import { getExternalAttachmentOpenUrl } from '../../lib/attachmentPreview';
import {
  isImageFileLike,
  isPdfFileLike,
  isReturnQrCategory,
  normalizeAttachmentCategory,
} from '../../lib/attachmentTags';
import { useI18n } from '../../i18n';
import { isPendingQueuedAttachment, useAppStore } from '../../store/useAppStore';
import { useModalStackRegistration } from '../ui/SheetModal';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';
import {
  LightboxMediaViewport,
  LightboxMetaEditor,
  LightboxTopBar,
  useLightboxPreviewSource,
} from './AttachmentLightboxParts';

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
  const { dict } = useI18n();
  const { busyMessage, updateAttachment, deleteAttachment } = useAppStore();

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

  const { previewSrc, loadingPreview, previewFailed, setPreviewFailed } = useLightboxPreviewSource({
    attId,
    driveFileId,
    isImage,
    workspaceMode,
  });
  const modalGuard = useAsyncModalGuard(Boolean(attachment), attId);
  const guardedClose = modalGuard.createGuardedClose(onClose);
  const isActionBusy = Boolean(busyMessage) || modalGuard.submitting;

  useEffect(() => {
    setEditingMeta(false);
    setConfirmDelete(false);
    if (!attachment) return;
    setDraftTag(normalizeAttachmentCategory(attachment.category));
    setDraftNotes(attachment.notes ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attId]);

  useModalStackRegistration(Boolean(attachment), guardedClose);

  if (!attachment) return null;

  const a = dict.attachments;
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
      if (updated && isCurrent()) setEditingMeta(false);
    });
  };

  const handleConfirmDelete = async () => {
    const targetAttachmentId = attachment.attachment_id;
    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const ok = await deleteAttachment(targetAttachmentId);
      if (ok && isCurrent()) onClose();
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={attachment.file_name}
      data-testid="attachment-lightbox"
      className="fixed inset-0 z-[80] flex flex-col bg-black/85 backdrop-blur-md"
      onClick={guardedClose}
    >
      <LightboxTopBar
        attachment={attachment}
        targetLabel={targetLabel}
        isPendingLocal={isPendingLocal}
        externalUrl={externalUrl}
        canEdit={canEdit}
        isActionBusy={isActionBusy}
        submitting={modalGuard.submitting}
        editingMeta={editingMeta}
        confirmDelete={confirmDelete}
        onToggleEditMeta={() => {
          setConfirmDelete(false);
          setEditingMeta((v) => !v);
        }}
        onToggleConfirmDelete={() => {
          setEditingMeta(false);
          setConfirmDelete((v) => !v);
        }}
        onClose={guardedClose}
      />

      <div
        className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto px-4 pb-6"
        onClick={(e) => e.stopPropagation()}
      >
        <LightboxMediaViewport
          attachment={attachment}
          isImage={isImage}
          isPdf={isPdf}
          isQrMode={isQrMode}
          loadingPreview={loadingPreview}
          previewSrc={previewSrc}
          previewFailed={previewFailed}
          externalUrl={externalUrl}
          onImageError={() => setPreviewFailed(true)}
        />

        <div className="mt-3 max-w-lg text-center">
          <div className="break-all font-mono text-[11.5px] text-white/75">
            {attachment.file_name}
          </div>
          {attachment.notes && !editingMeta && (
            <p className="mt-1 text-[13px] text-white/95">{attachment.notes}</p>
          )}
        </div>

        {editingMeta && canEdit && (
          <LightboxMetaEditor
            draftTag={draftTag}
            onSelectTag={setDraftTag}
            draftNotes={draftNotes}
            onNotesChange={setDraftNotes}
            isActionBusy={isActionBusy}
            onCancel={() => setEditingMeta(false)}
            onSubmit={handleSaveMeta}
          />
        )}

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
