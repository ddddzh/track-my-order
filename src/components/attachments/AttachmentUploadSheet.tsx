import { useEffect, useState } from 'react';
import { Star, Upload } from 'lucide-react';
import type {
  AttachmentTargetType,
  CanonicalAttachmentTag,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import {
  CANONICAL_ATTACHMENT_TAGS,
  getAttachmentTagLabel,
  getAttachmentTagMeta,
  resolveReturnDropoffCodeTag,
} from '../../lib/attachmentTags';
import { formatShipmentDisplayTitle } from '../../lib/stageStyles';
import { resolveOrderMerchant } from '../../lib/google/schema';
import { todayDateString } from '../../lib/id';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';
import { ContextualAttachmentDropzone } from './ContextualAttachmentDropzone';
import {
  flushStagedAttachments,
  resolveSmartAttachmentTarget,
  useStagedAttachments,
} from './useStagedAttachments';

interface AttachmentUploadSheetProps {
  open: boolean;
  onClose: () => void;
  order: OrderRecord;
  shipments: readonly ShipmentRecord[];
  returns: readonly ReturnRecord[];
  initialTag?: CanonicalAttachmentTag;
  initialTargetType?: AttachmentTargetType;
  initialTargetId?: string;
}

const IMPORTANT_TAGS = CANONICAL_ATTACHMENT_TAGS.filter(
  (tag) => getAttachmentTagMeta(tag).isImportant,
);
const REGULAR_TAGS = CANONICAL_ATTACHMENT_TAGS.filter(
  (tag) => !getAttachmentTagMeta(tag).isImportant,
);

function AttachmentUploadTagAndTargetSections({
  selectedTag,
  onSelectTag,
  hasMultipleTargets,
  selectedTargetValue,
  onSelectTargetValue,
  order,
  merchantDisplayName,
  shipments,
  returns,
  notes,
  onNotesChange,
}: {
  selectedTag: CanonicalAttachmentTag;
  onSelectTag: (tag: CanonicalAttachmentTag) => void;
  hasMultipleTargets: boolean;
  selectedTargetValue: string;
  onSelectTargetValue: (val: string) => void;
  order: OrderRecord;
  merchantDisplayName: string;
  shipments: readonly ShipmentRecord[];
  returns: readonly ReturnRecord[];
  notes: string;
  onNotesChange: (val: string) => void;
}) {
  const { locale, dict, fmt } = useI18n();
  const a = dict.attachments;

  const renderTagPill = (tag: CanonicalAttachmentTag) => {
    const meta = getAttachmentTagMeta(tag);
    const active = selectedTag === tag;
    return (
      <button
        key={tag}
        type="button"
        onClick={() => onSelectTag(tag)}
        style={
          active
            ? {
                backgroundColor: meta.pillBg,
                color: meta.pillText,
                borderColor: meta.borderColor,
              }
            : undefined
        }
        className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition ${
          active
            ? 'shadow-xs ring-2 ring-[#007AFF]/30'
            : 'border-black/[0.07] bg-[#F2F2F7] text-[#3A3A3C] hover:bg-[#E5E5EA]'
        }`}
      >
        {meta.isImportant && <Star className="h-3 w-3 fill-current" aria-hidden="true" />}
        {getAttachmentTagLabel(tag, locale)}
      </button>
    );
  };

  return (
    <>
      <section className="ios-card space-y-3 p-3.5">
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-[#7E22CE]">
            <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            {a.groups.important}
          </div>
          <div className="flex flex-wrap gap-1.5">{IMPORTANT_TAGS.map(renderTagPill)}</div>
        </div>
        <div className="border-t border-black/[0.06] pt-3">
          <div className="mb-2 text-[12px] font-medium text-[#8E8E93]">{a.tagFieldLabel}</div>
          <div className="flex flex-wrap gap-1.5">{REGULAR_TAGS.map(renderTagPill)}</div>
        </div>
      </section>

      <section className="ios-card divide-y divide-black/[0.07] overflow-hidden">
        {hasMultipleTargets && (
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {a.targetFieldLabel}
            </label>
            <select
              value={selectedTargetValue}
              onChange={(e) => onSelectTargetValue(e.target.value)}
              className="mt-1 w-full bg-transparent text-[14px] text-[#1C1C1E] focus:outline-none"
            >
              <option value={`order:${order.order_id}`}>
                {a.scopeOrder} · {merchantDisplayName}
                {order.order_number ? ` (${order.order_number})` : ''}
              </option>
              {shipments.map((s, idx) => (
                <option key={s.shipment_id} value={`shipment:${s.shipment_id}`}>
                  {formatShipmentDisplayTitle(s, idx + 1)}
                </option>
              ))}
              {returns.map((r, idx) => (
                <option key={r.return_id} value={`return:${r.return_id}`}>
                  {fmt(a.scopeReturn, { seq: idx + 1 })} ·{' '}
                  {r.return_method === 'in_store'
                    ? dict.status.returnMethod.in_store
                    : dict.status.returnMethod.mail}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="p-3.5">
          <label className="block text-[12px] font-medium text-[#8E8E93]">
            {a.notesFieldLabel}
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            placeholder={a.notesPlaceholder}
            className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
          />
        </div>
      </section>
    </>
  );
}

export function AttachmentUploadSheet({
  open,
  onClose,
  order,
  shipments,
  returns,
  initialTag = 'order_screenshot',
  initialTargetType,
  initialTargetId,
}: AttachmentUploadSheetProps) {
  const { dict, fmt } = useI18n();
  const { entities, busyMessage, uploadAttachments } = useAppStore();
  const merchantDisplayName = resolveOrderMerchant(
    order,
    entities,
    dict.app.unknownMerchant,
  ).displayName;

  const [selectedTag, setSelectedTag] = useState<CanonicalAttachmentTag>(initialTag);
  const [targetType, setTargetType] = useState<AttachmentTargetType>(initialTargetType ?? 'order');
  const [targetId, setTargetId] = useState<string>(initialTargetId || order.order_id);
  const [notes, setNotes] = useState('');
  const staged = useStagedAttachments();
  const modalGuard = useAsyncModalGuard(
    open,
    `${order.order_id}:${initialTag}:${initialTargetType ?? ''}:${initialTargetId ?? ''}`,
  );
  const guardedClose = modalGuard.createGuardedClose(onClose);
  const isBusy = Boolean(busyMessage) || modalGuard.submitting;

  useEffect(() => {
    staged.reset();
    if (!open) return;

    setSelectedTag(initialTag);
    setNotes('');

    const hasExplicitNonOrderTarget =
      Boolean(initialTargetType && initialTargetType !== 'order') && Boolean(initialTargetId);
    if (hasExplicitNonOrderTarget) {
      setTargetType(initialTargetType!);
      setTargetId(initialTargetId!);
    } else {
      const smart = resolveSmartAttachmentTarget(
        initialTag,
        initialTargetType ?? 'order',
        initialTargetId || order.order_id,
        order.order_id,
        shipments,
        returns,
        { force: true },
      );
      setTargetType(smart.targetType);
      setTargetId(smart.targetId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTag, initialTargetType, initialTargetId, order.order_id]);

  const handleSelectTag = (nextTag: CanonicalAttachmentTag) => {
    setSelectedTag(nextTag);
    staged.retagDrafts((draft) =>
      nextTag === 'return_qr' ? resolveReturnDropoffCodeTag(draft.originalFile) : nextTag,
    );
    const smart = resolveSmartAttachmentTarget(
      nextTag,
      targetType,
      targetId,
      order.order_id,
      shipments,
      returns,
    );
    setTargetType(smart.targetType);
    setTargetId(smart.targetId);
  };

  const a = dict.attachments;
  const { drafts, hasCompressingDrafts } = staged;
  const isDropoffQrSelected = selectedTag === 'return_qr';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (drafts.length === 0 || hasCompressingDrafts) return;

    await modalGuard.runGuardedAsync(async (isCurrent) => {
      staged.setUploadError(null);
      const resolvedTargetId = targetType === 'order' ? order.order_id : targetId || order.order_id;
      const ok = await flushStagedAttachments({
        staged,
        orderId: order.order_id,
        targetType,
        targetId: resolvedTargetId,
        dateStr: todayDateString(),
        notes,
        silentSuccessToast: false,
        requireUploadedOrQueued: true,
        uploadAttachments,
      });
      if (ok && isCurrent()) onClose();
    });
  };

  return (
    <SheetModal
      open={open}
      onClose={guardedClose}
      dismissDisabled={modalGuard.submitting}
      title={a.uploadSheetTitle}
      subtitle={a.uploadSheetSub}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={modalGuard.submitting}
            onClick={guardedClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] hover:bg-black/[0.05] disabled:opacity-40"
          >
            {dict.app.cancel}
          </button>
          <button
            type="submit"
            form="attachment-upload-form"
            disabled={drafts.length === 0 || hasCompressingDrafts || isBusy}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-40 sm:flex-none"
          >
            <Upload className="h-4 w-4" />
            {drafts.length > 0
              ? staged.uploadError
                ? fmt(a.retryUploadSubmit, { count: drafts.length })
                : fmt(a.uploadSubmit, { count: drafts.length })
              : a.uploadSubmitEmpty}
          </button>
        </div>
      }
    >
      <form id="attachment-upload-form" onSubmit={handleSubmit} className="space-y-4">
        <AttachmentUploadTagAndTargetSections
          selectedTag={selectedTag}
          onSelectTag={handleSelectTag}
          hasMultipleTargets={shipments.length > 0 || returns.length > 0}
          selectedTargetValue={`${targetType}:${targetId}`}
          onSelectTargetValue={(val) => {
            const [nextType, ...rest] = val.split(':');
            setTargetType(nextType as AttachmentTargetType);
            setTargetId(rest.join(':'));
          }}
          order={order}
          merchantDisplayName={merchantDisplayName}
          shipments={shipments}
          returns={returns}
          notes={notes}
          onNotesChange={setNotes}
        />

        <ContextualAttachmentDropzone
          active={open}
          controller={staged}
          primaryTag={selectedTag}
          resolveTagForFile={isDropoffQrSelected ? resolveReturnDropoffCodeTag : undefined}
          allowPdf
          pdfAutoNote={isDropoffQrSelected}
          disabled={isBusy}
          testId="attachment-upload-sheet-dropzone"
        />
      </form>
    </SheetModal>
  );
}
