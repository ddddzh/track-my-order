import { Package, Pencil, Store, Trash2 } from 'lucide-react';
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
import { HairlineBox, HairlineStrip } from '../../ui/HairlineStrip';
import { StatusActionPill } from '../../ui/StatusActionPill';
import { ReturnProofStrip } from '../../attachments/AttachmentListSection';
import {
  OrderDetailItemRow,
  OrderTimelineZone,
  type SharedOrderItemRowActions,
} from './OrderDetailItemRow';
import {
  HAIRLINE_CARD_SHADOW,
  type DetailStatusSlot,
  type OrderDetailLifecycleGroups,
} from './orderDetailLifecycle';

interface SharedReturnItemRowProps extends SharedOrderItemRowActions {
  getOriginShipmentTag: (shipmentId: string) => string;
}

interface UnfiledReturnsCardProps extends SharedReturnItemRowProps {
  unfiledReturnItems: readonly ItemRecord[];
  onCreateReturnForUnfiled: (itemIds: string[]) => void;
}

function UnfiledReturnsCard({
  unfiledReturnItems,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  getOriginShipmentTag,
  onCreateReturnForUnfiled,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
}: UnfiledReturnsCardProps) {
  const { dict } = useI18n();
  const d = dict.detail;

  return (
    <div
      style={{
        backgroundColor: RETURN_STAGE_THEMES.pending.cardBg,
        boxShadow: HAIRLINE_CARD_SHADOW,
      }}
      className="overflow-hidden rounded-[16px]"
    >
      <div className="flex flex-col gap-1.5 border-b border-black/[0.05] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-[12px] font-semibold text-[#6B21A8]">{d.unfiledReturnsHeader}</span>
        {canEdit && (
          <StatusActionPill
            statusLabel={dict.status.returnStatus.pending}
            actionLabel={d.createReturnRecord}
            actionBg={RETURN_STAGE_THEMES.pending.pillBg}
            actionColor={RETURN_STAGE_THEMES.pending.pillText}
            disabled={busy}
            onAction={() => onCreateReturnForUnfiled(unfiledReturnItems.map((i) => i.item_id))}
          />
        )}
      </div>
      <div className="divide-y divide-black/[0.05] bg-white/75">
        {unfiledReturnItems.map((item) => (
          <OrderDetailItemRow
            key={item.item_id}
            item={item}
            allDbItems={allDbItems}
            canEdit={canEdit}
            busy={busy}
            checked={selectedItemIds.includes(item.item_id)}
            originTag={getOriginShipmentTag(item.shipment_id)}
            showUndoButton
            onToggleSelect={onToggleSelectItem}
            onSetDecision={onSetItemsDecision}
            onEditItem={onEditItem}
          />
        ))}
      </div>
    </div>
  );
}

interface ReturnGroupCardProps extends SharedReturnItemRowProps {
  ret: ReturnRecord;
  seq: number;
  boundItems: readonly ItemRecord[];
  carrierName: string;
  attachments: readonly AttachmentRecord[];
  highlightedKey: string | null;
  onTriggerReturnNextAction: (ret: ReturnRecord) => void;
  onEditReturn: (ret: ReturnRecord) => void;
  onDeleteReturn: (returnId: string) => void;
  onPreviewAttachment: (attachmentId: string) => void;
  onQuickUploadReturnProof: (returnId: string, presetTag: CanonicalAttachmentTag) => void;
}

function ReturnGroupCard({
  ret,
  seq,
  boundItems,
  carrierName,
  attachments,
  highlightedKey,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  getOriginShipmentTag,
  onTriggerReturnNextAction,
  onEditReturn,
  onDeleteReturn,
  onPreviewAttachment,
  onQuickUploadReturnProof,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
}: ReturnGroupCardProps) {
  const { dict } = useI18n();
  const d = dict.detail;
  const settled = isReturnSettled(ret);
  const theme = RETURN_STAGE_THEMES[ret.status];
  const nextAction = getReturnNextAction(ret);
  const focusKey = `return:${ret.return_id}`;
  const isHighlighted = highlightedKey === focusKey;
  const latestDate =
    ret.refunded_date || ret.completed_date || ret.deliver_date || ret.ship_date || '';
  const isInStore = ret.return_method === 'in_store';
  const showMailTracking =
    ret.return_method === 'mail' && Boolean(ret.tracking_number || ret.tracking_url);

  return (
    <div
      data-focus-key={focusKey}
      style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
      className={`overflow-hidden rounded-[16px] transition-shadow duration-300 ${
        isHighlighted ? 'ring-2 ring-[#6D28D9] ring-offset-2 ring-offset-[#F2F2F7]' : ''
      }`}
    >
      <div className="space-y-1.5 border-b border-black/[0.05] px-3.5 py-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-[12px]">
            <HairlineStrip
              items={[
                <span className="font-mono text-[11.5px] font-bold text-[#1C1C1E]">R{seq}</span>,
                <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#1C1C1E]">
                  {isInStore ? (
                    <Store className="h-3.5 w-3.5 text-[#5B21B6]" />
                  ) : (
                    <Package className="h-3.5 w-3.5 text-[#5B21B6]" />
                  )}
                  {isInStore ? dict.status.returnMethod.in_store : dict.status.returnMethod.mail}
                </span>,
                <span className="text-[11.5px] font-semibold tabular-nums text-[#3A3A3C]">
                  {ret.refund_amount !== null
                    ? formatUsd(ret.refund_amount)
                    : dict.inbox.returnTbdAmount}
                </span>,
              ]}
            />
            {showMailTracking && (
              <TrackingLinkWithCopy
                carrier={carrierName}
                trackingNumber={ret.tracking_number}
                trackingUrl={ret.tracking_url}
                linkColor={ZONE_RAILS.returns.accent}
                compact
              />
            )}
            {latestDate && (
              <HairlineBox>
                <span className="text-[11px] tabular-nums text-[#52525B]">{latestDate}</span>
              </HairlineBox>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
            <StatusActionPill
              statusLabel={dict.status.returnStatus[ret.status]}
              actionLabel={canEdit && nextAction ? dict.transitions.ret[nextAction.labelKey] : null}
              actionBg={theme.pillBg}
              actionColor={theme.pillText}
              settled={settled}
              disabled={busy}
              onAction={canEdit && nextAction ? () => onTriggerReturnNextAction(ret) : undefined}
            />
            {canEdit && (
              <div className="hairline-box inline-flex shrink-0 items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onEditReturn(ret)}
                  className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-black/[0.05] hover:text-[#1C1C1E] disabled:opacity-45"
                  title={d.editReturnTooltip}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDeleteReturn(ret.return_id)}
                  className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-[#FF3B30]/10 hover:text-[#FF3B30] disabled:opacity-45"
                  title={d.deleteReturnTooltip}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {ret.rma_number && (
          <div className="text-[11px]">
            <HairlineBox>
              <span className="text-[#6E6E73]">
                {isInStore ? d.storeReceiptLabel : d.rmaLabel}
              </span>
              <span className="ml-1 font-mono text-[#1C1C1E]">{ret.rma_number}</span>
            </HairlineBox>
          </div>
        )}

        <ReturnProofStrip
          ret={ret}
          attachments={attachments.filter(
            (a) => a.target_type === 'return' && a.target_id === ret.return_id,
          )}
          canEdit={canEdit}
          onPreview={(att) => onPreviewAttachment(att.attachment_id)}
          onQuickUpload={(presetTag) => onQuickUploadReturnProof(ret.return_id, presetTag)}
        />
      </div>

      {boundItems.length > 0 && (
        <div className="divide-y divide-black/[0.05] bg-white/75">
          {boundItems.map((item) => (
            <OrderDetailItemRow
              key={item.item_id}
              item={item}
              allDbItems={allDbItems}
              canEdit={canEdit}
              busy={busy}
              checked={selectedItemIds.includes(item.item_id)}
              originTag={getOriginShipmentTag(item.shipment_id)}
              onToggleSelect={onToggleSelectItem}
              onSetDecision={onSetItemsDecision}
              onEditItem={onEditItem}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface OrderReturnsZoneProps extends SharedReturnItemRowProps {
  lifecycleGroups: OrderDetailLifecycleGroups;
  slots: DetailStatusSlot[];
  attachments: readonly AttachmentRecord[];
  highlightedKey: string | null;
  getCanonicalReturnCarrier: (ret: ReturnRecord) => string;
  onCreateReturnForUnfiled: (itemIds: string[]) => void;
  onTriggerReturnNextAction: (ret: ReturnRecord) => void;
  onEditReturn: (ret: ReturnRecord) => void;
  onDeleteReturn: (returnId: string) => void;
  onPreviewAttachment: (attachmentId: string) => void;
  onQuickUploadReturnProof: (returnId: string, presetTag: CanonicalAttachmentTag) => void;
}

export function OrderReturnsZone({
  lifecycleGroups,
  slots,
  attachments,
  highlightedKey,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  getOriginShipmentTag,
  getCanonicalReturnCarrier,
  onCreateReturnForUnfiled,
  onTriggerReturnNextAction,
  onEditReturn,
  onDeleteReturn,
  onPreviewAttachment,
  onQuickUploadReturnProof,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
}: OrderReturnsZoneProps) {
  const { dict } = useI18n();
  const hasReturnsZone =
    lifecycleGroups.unfiledReturnItems.length > 0 ||
    lifecycleGroups.activeReturnGroups.length > 0 ||
    lifecycleGroups.settledReturnGroups.length > 0;

  if (!hasReturnsZone) return null;

  const sharedRowProps = {
    allDbItems,
    canEdit,
    busy,
    selectedItemIds,
    getOriginShipmentTag,
    onToggleSelectItem,
    onSetItemsDecision,
    onEditItem,
  };

  const allReturnGroups = [
    ...lifecycleGroups.activeReturnGroups,
    ...lifecycleGroups.settledReturnGroups,
  ];

  return (
    <OrderTimelineZone
      title={dict.detail.zoneReturns}
      railColor={ZONE_RAILS.returns.rail}
      slots={slots}
    >
      {lifecycleGroups.unfiledReturnItems.length > 0 && (
        <UnfiledReturnsCard
          unfiledReturnItems={lifecycleGroups.unfiledReturnItems}
          onCreateReturnForUnfiled={onCreateReturnForUnfiled}
          {...sharedRowProps}
        />
      )}

      {allReturnGroups.map(({ ret, seq, items: rItems }) => (
        <ReturnGroupCard
          key={ret.return_id}
          ret={ret}
          seq={seq}
          boundItems={rItems}
          carrierName={getCanonicalReturnCarrier(ret)}
          attachments={attachments}
          highlightedKey={highlightedKey}
          onTriggerReturnNextAction={onTriggerReturnNextAction}
          onEditReturn={onEditReturn}
          onDeleteReturn={onDeleteReturn}
          onPreviewAttachment={onPreviewAttachment}
          onQuickUploadReturnProof={onQuickUploadReturnProof}
          {...sharedRowProps}
        />
      ))}
    </OrderTimelineZone>
  );
}
