import { ChevronDown, ChevronUp, Pencil, Trash2 } from 'lucide-react';
import type { AttachmentRecord, ItemRecord, ShipmentRecord } from '../../../types/domain';
import { getCustomShipmentLabel, SHIPMENT_STAGE_THEMES } from '../../../lib/stageStyles';
import { useI18n } from '../../../i18n';
import { TrackingLinkWithCopy } from '../../ui/TrackingLinkWithCopy';
import { HairlineStrip } from '../../ui/HairlineStrip';
import { shouldActivateRowClick, shouldActivateRowKeyDown } from '../../ui/RowChevronU2b';
import { ShipmentProofStrip } from '../../attachments/AttachmentListSection';
import { OrderDetailItemRow, type SharedOrderItemRowActions } from './OrderDetailItemRow';
import { HAIRLINE_CARD_SHADOW } from './orderDetailLifecycle';

interface DeliveredShipmentExpandedBodyProps extends SharedOrderItemRowActions {
  shipment: ShipmentRecord;
  parcelItems: readonly ItemRecord[];
  shipmentAttachments: readonly AttachmentRecord[];
  onPreviewAttachment: (attachmentId: string) => void;
}

function DeliveredShipmentExpandedBody({
  shipment,
  parcelItems,
  shipmentAttachments,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
  onPreviewAttachment,
}: DeliveredShipmentExpandedBodyProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;
  const showMetaStrip = Boolean(
    shipment.ship_date || shipment.deliver_date || shipmentAttachments.length > 0,
  );

  return (
    <div className="divide-y divide-black/[0.05] border-t border-black/[0.05] bg-white/75">
      {showMetaStrip && (
        <div className="bg-[#FAFAFC]/80 px-3.5 py-2 text-[11px]">
          {(shipment.ship_date || shipment.deliver_date) && (
            <HairlineStrip
              items={[
                shipment.ship_date && (
                  <span className="tabular-nums text-[#52525B]">
                    {fmt(d.shipDateShort, { date: shipment.ship_date })}
                  </span>
                ),
                shipment.deliver_date && (
                  <span className="tabular-nums text-[#1C1C1E]">
                    {fmt(d.deliverDateShort, { date: shipment.deliver_date })}
                  </span>
                ),
              ]}
            />
          )}
          <ShipmentProofStrip
            attachments={shipmentAttachments}
            onPreview={(att) => onPreviewAttachment(att.attachment_id)}
          />
        </div>
      )}
      {parcelItems.length === 0 ? (
        <div className="px-3.5 py-3 text-[12px] text-[#8E8E93]">{d.noItemsInParcel}</div>
      ) : (
        parcelItems.map((item) => (
          <OrderDetailItemRow
            key={item.item_id}
            item={item}
            allDbItems={allDbItems}
            canEdit={canEdit}
            busy={busy}
            checked={selectedItemIds.includes(item.item_id)}
            showDecisionBadge
            compact
            onToggleSelect={onToggleSelectItem}
            onSetDecision={onSetItemsDecision}
            onEditItem={onEditItem}
          />
        ))
      )}
    </div>
  );
}

interface DeliveredShipmentCardProps extends SharedOrderItemRowActions {
  shipment: ShipmentRecord;
  seq: number;
  parcelItems: readonly ItemRecord[];
  carrierName: string;
  expanded: boolean;
  attachments: readonly AttachmentRecord[];
  highlightedKey: string | null;
  onToggleExpand: (shipmentId: string) => void;
  onEditShipment: (shipment: ShipmentRecord) => void;
  onDeleteShipment: (shipmentId: string) => void;
  onPreviewAttachment: (attachmentId: string) => void;
}

export function DeliveredShipmentCard({
  shipment,
  seq,
  parcelItems,
  carrierName,
  expanded,
  attachments,
  highlightedKey,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
  onToggleExpand,
  onEditShipment,
  onDeleteShipment,
  onPreviewAttachment,
}: DeliveredShipmentCardProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;
  const theme = SHIPMENT_STAGE_THEMES.delivered;
  const customLabel = getCustomShipmentLabel(shipment);
  const totalUnits = parcelItems.reduce(
    (sum, i) => sum + Math.max(1, Number(i.quantity) || 1),
    0,
  );
  const focusKey = `shipment:${shipment.shipment_id}`;
  const isHighlighted = highlightedKey === focusKey;
  const shipmentAttachments = attachments.filter(
    (a) => a.target_type === 'shipment' && a.target_id === shipment.shipment_id,
  );

  return (
    <div
      data-focus-key={focusKey}
      style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
      className={`overflow-hidden rounded-[16px] transition-shadow duration-300 ${
        isHighlighted ? 'ring-2 ring-[#2563EB] ring-offset-2 ring-offset-[#F2F2F7]' : ''
      }`}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={(e) => {
          if (shouldActivateRowClick(e)) {
            onToggleExpand(shipment.shipment_id);
          }
        }}
        onKeyDown={(e) => {
          if (shouldActivateRowKeyDown(e)) {
            e.preventDefault();
            onToggleExpand(shipment.shipment_id);
          }
        }}
        className="flex cursor-pointer flex-col gap-2 px-3.5 py-2.5 transition hover:bg-black/[0.025] sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 flex-1">
          <TrackingLinkWithCopy
            seq={seq}
            customLabel={customLabel}
            carrier={carrierName}
            trackingNumber={shipment.tracking_number}
            trackingUrl={shipment.tracking_url}
            linkColor="#3A3A3C"
            compact
          />
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
          <HairlineStrip
            items={[
              <span className="whitespace-nowrap text-[11px] font-semibold text-[#3A3A3C]">
                ✓ {dict.status.shipment.delivered}
              </span>,
              totalUnits > 0 && (
                <span className="whitespace-nowrap text-[11px] tabular-nums text-[#52525B]">
                  {fmt(dict.inbox.itemsCount, { count: totalUnits })}
                </span>
              ),
            ]}
          />
          <div className="hairline-box inline-flex shrink-0 items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13]">
            {canEdit && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditShipment(shipment);
                  }}
                  className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-[#1C1C1E] disabled:opacity-45"
                  title={d.editParcelTooltip}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteShipment(shipment.shipment_id);
                  }}
                  className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-[#FF3B30]/10 hover:text-[#FF3B30] disabled:opacity-45"
                  title={d.deleteParcelTooltip}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <span className="inline-flex items-center px-1.5 py-1 text-[#6E6E73]">
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </span>
          </div>
        </div>
      </div>

      {expanded && (
        <DeliveredShipmentExpandedBody
          shipment={shipment}
          parcelItems={parcelItems}
          shipmentAttachments={shipmentAttachments}
          allDbItems={allDbItems}
          canEdit={canEdit}
          busy={busy}
          selectedItemIds={selectedItemIds}
          onToggleSelectItem={onToggleSelectItem}
          onSetItemsDecision={onSetItemsDecision}
          onEditItem={onEditItem}
          onPreviewAttachment={onPreviewAttachment}
        />
      )}
    </div>
  );
}
