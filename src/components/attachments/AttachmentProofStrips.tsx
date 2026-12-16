import { useMemo } from 'react';
import { FileText, Plus, QrCode, Receipt } from 'lucide-react';
import type {
  AttachmentRecord,
  CanonicalAttachmentTag,
  ReturnRecord,
} from '../../types/domain';
import {
  getAttachmentTagLabel,
  getAttachmentTagMeta,
  isImportantAttachmentCategory,
  isReturnQrCategory,
  normalizeAttachmentCategory,
  sortAttachmentsByLifecycle,
} from '../../lib/attachmentTags';
import { useI18n } from '../../i18n';

interface ReturnProofStripProps {
  ret: ReturnRecord;
  attachments: readonly AttachmentRecord[];
  canEdit: boolean;
  onPreview: (attachment: AttachmentRecord) => void;
  onQuickUpload?: (presetTag: CanonicalAttachmentTag) => void;
}

function resolveSuggestedReturnProofTag(params: {
  ret: ReturnRecord;
  canEdit: boolean;
  hasQuickUpload: boolean;
  hasQrOrLabel: boolean;
  hasReceipt: boolean;
}): CanonicalAttachmentTag | null {
  const { ret, canEdit, hasQuickUpload, hasQrOrLabel, hasReceipt } = params;
  if (!canEdit || !hasQuickUpload) return null;

  const isPreDropoff =
    ret.status === 'pending' || ret.status === 'requested' || ret.status === 'packed';
  if (isPreDropoff && !hasQrOrLabel) {
    return 'return_qr';
  }
  const isMailInTransitOrDone =
    ret.return_method === 'mail' &&
    (ret.status === 'shipped' || ret.status === 'delivered' || ret.status === 'return_completed');
  if (isMailInTransitOrDone && !hasReceipt) {
    return 'return_carrier_receipt';
  }
  if (ret.return_method === 'in_store' && ret.status === 'return_completed' && !hasReceipt) {
    return 'return_store_receipt';
  }
  return null;
}

/**
 * High-priority proof strip rendered directly inside Return cards & ReturnDetailSheet:
 * - Surfaces `return_qr` (Drop-off QR Code) with a prominent 1-tap scanner-ready button
 * - Surfaces `return_label`, `return_carrier_receipt`, and `return_store_receipt` right inline
 * - Offers contextual 1-tap quick upload when a key proof for the current stage is missing
 */
export function ReturnProofStrip({
  ret,
  attachments,
  canEdit,
  onPreview,
  onQuickUpload,
}: ReturnProofStripProps) {
  const { locale, dict, fmt } = useI18n();
  const a = dict.attachments;

  const sorted = useMemo(() => sortAttachmentsByLifecycle(attachments), [attachments]);

  const qrAttachments = sorted.filter((att) => isReturnQrCategory(att.category));
  const labelAttachments = sorted.filter(
    (att) => normalizeAttachmentCategory(att.category) === 'return_label',
  );
  const receiptAttachments = sorted.filter((att) => {
    const c = normalizeAttachmentCategory(att.category);
    return c === 'return_carrier_receipt' || c === 'return_store_receipt';
  });
  const otherAttachments = sorted.filter((att) => !isImportantAttachmentCategory(att.category));

  const suggestedUploadTag = resolveSuggestedReturnProofTag({
    ret,
    canEdit,
    hasQuickUpload: Boolean(onQuickUpload),
    hasQrOrLabel: qrAttachments.length > 0 || labelAttachments.length > 0,
    hasReceipt: receiptAttachments.length > 0,
  });

  if (sorted.length === 0 && !suggestedUploadTag) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
      {qrAttachments.map((att, idx) => (
        <button
          key={att.attachment_id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPreview(att);
          }}
          className="inline-flex items-center gap-1 rounded-full bg-[#7E22CE] px-2.5 py-1 text-[11.5px] font-semibold text-white shadow-xs transition hover:bg-[#6B21A8] active:scale-95"
        >
          <QrCode className="h-3.5 w-3.5" />
          {qrAttachments.length > 1 ? `${a.showQrQuickBtn} #${idx + 1}` : a.showQrQuickBtn}
        </button>
      ))}

      {labelAttachments.map((att, idx) => (
        <button
          key={att.attachment_id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPreview(att);
          }}
          className="inline-flex items-center gap-1 rounded-full bg-[#EDE9FE] px-2.5 py-1 text-[11.5px] font-semibold text-[#5B21B6] ring-1 ring-[#5B21B6]/20 transition hover:bg-[#DDD6FE] active:scale-95"
        >
          <FileText className="h-3 w-3" />
          {labelAttachments.length > 1
            ? `${a.viewReturnLabelBtn} #${idx + 1}`
            : a.viewReturnLabelBtn}
        </button>
      ))}

      {receiptAttachments.map((att, idx) => {
        const isStore = normalizeAttachmentCategory(att.category) === 'return_store_receipt';
        const baseLabel = isStore ? a.storeReceiptPill : a.carrierReceiptPill;
        return (
          <button
            key={att.attachment_id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPreview(att);
            }}
            className="inline-flex items-center gap-1 rounded-full bg-[#FFE4E6] px-2.5 py-1 text-[11.5px] font-semibold text-[#BE123C] ring-1 ring-[#BE123C]/20 transition hover:bg-[#FECDD3] active:scale-95"
          >
            <Receipt className="h-3 w-3" />
            {receiptAttachments.length > 1 ? `${baseLabel} #${idx + 1}` : baseLabel}
          </button>
        );
      })}

      {otherAttachments.map((att) => {
        const meta = getAttachmentTagMeta(att.category);
        return (
          <button
            key={att.attachment_id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPreview(att);
            }}
            style={{ backgroundColor: meta.pillBg, color: meta.pillText }}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition hover:opacity-85 active:scale-95"
          >
            {getAttachmentTagLabel(att.category, locale)}
          </button>
        );
      })}

      {suggestedUploadTag && onQuickUpload && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onQuickUpload(suggestedUploadTag);
          }}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#6D28D9]/40 bg-white/70 px-2.5 py-0.5 text-[11px] font-semibold text-[#5B21B6] transition hover:bg-white active:scale-95"
        >
          <Plus className="h-3 w-3" />
          {fmt(a.quickAddTagBtn, { tag: getAttachmentTagLabel(suggestedUploadTag, locale) })}
        </button>
      )}
    </div>
  );
}

interface ShipmentProofStripProps {
  attachments: readonly AttachmentRecord[];
  onPreview: (attachment: AttachmentRecord) => void;
}

export function ShipmentProofStrip({ attachments, onPreview }: ShipmentProofStripProps) {
  const { locale } = useI18n();
  const sorted = useMemo(() => sortAttachmentsByLifecycle(attachments), [attachments]);
  if (sorted.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      {sorted.map((att) => {
        const meta = getAttachmentTagMeta(att.category);
        return (
          <button
            key={att.attachment_id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPreview(att);
            }}
            style={{ backgroundColor: meta.pillBg, color: meta.pillText }}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition hover:opacity-85 active:scale-95"
          >
            {getAttachmentTagLabel(att.category, locale)}
          </button>
        );
      })}
    </div>
  );
}
