import { CreditCard, Mail, Store } from 'lucide-react';
import type {
  AttachmentRecord,
  CanonicalAttachmentTag,
  ItemRecord,
  ReturnRecord,
} from '../../../types/domain';
import { formatUsd } from '../../../lib/id';
import { isReturnSettled } from '../../../lib/statusEngine';
import { getReturnNextAction } from '../../../lib/statusTransitions';
import { RETURN_STAGE_THEMES, ZONE_RAILS } from '../../../lib/stageStyles';
import { useI18n } from '../../../i18n';
import { TrackingLinkWithCopy } from '../../ui/TrackingLinkWithCopy';
import { HairlineStrip } from '../../ui/HairlineStrip';
import { StatusActionPill } from '../../ui/StatusActionPill';
import { ReturnProofStrip } from '../../attachments/AttachmentListSection';
import { OrderDetailItemRow } from './OrderDetailItemRow';
import { HAIRLINE_CARD_SHADOW } from './orderDetailLifecycle';

interface ReturnDetailFocusCardProps {
  ret: ReturnRecord;
  seq: number;
  returnItems: readonly ItemRecord[];
  allItems: readonly ItemRecord[];
  returnAttachments: readonly AttachmentRecord[];
  cardDisplayName: string;
  carrierDisplayName: string;
  canEdit: boolean;
  busyMessage: string | null;
  onNextAction: () => void;
  onEditItem: (item: ItemRecord) => void;
  onPreviewAttachment: (attachmentId: string) => void;
  onQuickUpload: (presetTag: CanonicalAttachmentTag) => void;
}

export function ReturnDetailFocusCard({
  ret,
  seq,
  returnItems,
  allItems,
  returnAttachments,
  cardDisplayName,
  carrierDisplayName,
  canEdit,
  busyMessage,
  onNextAction,
  onEditItem,
  onPreviewAttachment,
  onQuickUpload,
}: ReturnDetailFocusCardProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;
  const theme = RETURN_STAGE_THEMES[ret.status];
  const settled = isReturnSettled(ret);
  const nextAction = getReturnNextAction(ret);
  const totalUnits = returnItems.reduce((sum, i) => sum + i.quantity, 0);
  const isInStore = ret.return_method === 'in_store';

  const milestoneDates = [
    { label: dict.forms.ret.dateRequested, value: ret.requested_date },
    { label: dict.forms.ret.datePacked, value: ret.packed_date },
    { label: dict.forms.ret.dateShipped, value: ret.ship_date },
    { label: dict.forms.ret.dateDelivered, value: ret.deliver_date },
    { label: dict.forms.ret.dateCompleted, value: ret.completed_date },
    { label: dict.forms.ret.dateRefunded, value: ret.refunded_date },
  ].filter((m) => Boolean(m.value));

  return (
    <section
      style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
      className="overflow-hidden rounded-[16px]"
    >
      <div className="space-y-2.5 px-4 py-3.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <HairlineStrip
            items={[
              <span className="font-mono text-[12px] font-bold text-[#1C1C1E]">R{seq}</span>,
              <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1C1C1E]">
                {isInStore ? (
                  <Store className="h-3.5 w-3.5 text-[#5B21B6]" />
                ) : (
                  <Mail className="h-3.5 w-3.5 text-[#5B21B6]" />
                )}
                {isInStore ? dict.status.returnMethod.in_store : dict.status.returnMethod.mail}
              </span>,
              <span className="text-[12px] font-bold tabular-nums text-[#1C1C1E]">
                {ret.refund_amount !== null
                  ? formatUsd(ret.refund_amount)
                  : dict.inbox.returnTbdAmount}
              </span>,
            ]}
          />

          <StatusActionPill
            statusLabel={dict.status.returnStatus[ret.status]}
            actionLabel={canEdit && nextAction ? dict.transitions.ret[nextAction.labelKey] : null}
            actionBg={theme.pillBg}
            actionColor={theme.pillText}
            settled={settled}
            disabled={Boolean(busyMessage)}
            onAction={canEdit && nextAction ? onNextAction : undefined}
          />
        </div>

        <div className="flex items-center gap-1.5 text-[12px] text-[#6E6E73]">
          <CreditCard className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
          <span>{cardDisplayName}</span>
          {totalUnits > 0 && <span>· {fmt(dict.inbox.itemsCount, { count: totalUnits })}</span>}
        </div>

        {!isInStore && (ret.tracking_number || ret.tracking_url) && (
          <TrackingLinkWithCopy
            carrier={carrierDisplayName}
            trackingNumber={ret.tracking_number}
            trackingUrl={ret.tracking_url}
            linkColor={ZONE_RAILS.returns.accent}
          />
        )}

        {ret.rma_number && (
          <p className="text-[12px] text-[#6E6E73]">
            {isInStore ? d.storeReceiptLabel : d.rmaLabel}
            <span className="font-mono text-[#1C1C1E]">{ret.rma_number}</span>
          </p>
        )}

        {milestoneDates.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-0.5 text-[11px] tabular-nums text-[#6E6E73]">
            {milestoneDates.map((m) => (
              <span key={m.label} className="rounded-lg bg-white/65 px-2 py-0.5">
                {m.label}: <strong className="text-[#1C1C1E]">{m.value}</strong>
              </span>
            ))}
          </div>
        )}

        {ret.notes && (
          <p className="rounded-xl bg-white/65 px-3 py-2 text-[12px] text-[#48484A]">{ret.notes}</p>
        )}

        <ReturnProofStrip
          ret={ret}
          attachments={returnAttachments}
          canEdit={canEdit}
          onPreview={(att) => onPreviewAttachment(att.attachment_id)}
          onQuickUpload={onQuickUpload}
        />
      </div>

      <div className="divide-y divide-black/[0.05] border-t border-black/[0.05] bg-white/75">
        {returnItems.length === 0 ? (
          <div className="px-4 py-6 text-center text-[13px] text-[#8E8E93]">
            {d.noItemsInReturn}
          </div>
        ) : (
          returnItems.map((item) => (
            <OrderDetailItemRow
              key={item.item_id}
              item={item}
              allDbItems={allItems}
              canEdit={canEdit}
              busy={Boolean(busyMessage)}
              checked={false}
              onToggleSelect={() => {}}
              onSetDecision={() => {}}
              onEditItem={onEditItem}
            />
          ))
        )}
      </div>
    </section>
  );
}
