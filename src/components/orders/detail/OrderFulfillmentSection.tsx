import { Pencil, Trash2 } from 'lucide-react';
import type {
  AttachmentRecord,
  ItemRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../../types/domain';
import { getShipmentNextAction } from '../../../lib/statusTransitions';
import {
  getCustomShipmentLabel,
  SHIPMENT_STAGE_THEMES,
  UNSHIPPED_THEME,
  ZONE_RAILS,
} from '../../../lib/stageStyles';
import { useI18n } from '../../../i18n';
import { TrackingLinkWithCopy } from '../../ui/TrackingLinkWithCopy';
import { HairlineBox, HairlineStrip } from '../../ui/HairlineStrip';
import { StatusActionPill } from '../../ui/StatusActionPill';
import { ShipmentProofStrip } from '../../attachments/AttachmentListSection';
import { DeliveredShipmentCard } from './DeliveredShipmentCard';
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

interface UnshippedItemsCardProps extends SharedOrderItemRowActions {
  unshippedItems: readonly ItemRecord[];
  unassignedUnshippedUnits: number;
  onAddShipmentForUnshipped: (itemIds: string[]) => void;
}

function UnshippedItemsCard({
  unshippedItems,
  unassignedUnshippedUnits,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
  onAddShipmentForUnshipped,
}: UnshippedItemsCardProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;

  return (
    <div
      style={{
        backgroundColor: UNSHIPPED_THEME.cardBg,
        boxShadow: HAIRLINE_CARD_SHADOW,
      }}
      className="overflow-hidden rounded-[16px]"
    >
      <div className="flex flex-col gap-1.5 border-b border-black/[0.05] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <HairlineStrip
          items={[
            <span className="text-[12px] font-bold text-[#1C1C1E]">{d.subUnshipped}</span>,
            <span className="text-[11.5px] font-medium tabular-nums text-[#52525B]">
              {fmt(dict.inbox.itemsCount, { count: unassignedUnshippedUnits })}
            </span>,
          ]}
        />
        {canEdit && (
          <StatusActionPill
            actionLabel={d.addShipment}
            actionBg={SHIPMENT_STAGE_THEMES.shipped.pillBg}
            actionColor={SHIPMENT_STAGE_THEMES.shipped.pillText}
            disabled={busy}
            onAction={() => onAddShipmentForUnshipped(unshippedItems.map((i) => i.item_id))}
          />
        )}
      </div>
      <div className="divide-y divide-black/[0.05] bg-white/75">
        {unshippedItems.map((item) => (
          <OrderDetailItemRow
            key={item.item_id}
            item={item}
            allDbItems={allDbItems}
            canEdit={canEdit}
            busy={busy}
            checked={selectedItemIds.includes(item.item_id)}
            onToggleSelect={onToggleSelectItem}
            onSetDecision={onSetItemsDecision}
            onEditItem={onEditItem}
          />
        ))}
      </div>
    </div>
  );
}

interface ActiveShipmentCardProps extends SharedOrderItemRowActions {
  shipment: ShipmentRecord;
  seq: number;
  groupItems: readonly ItemRecord[];
  carrierName: string;
  attachments: readonly AttachmentRecord[];
  highlightedKey: string | null;
  onTriggerTransition: (
    shipment: ShipmentRecord,
    targetStatus: Extract<ShipmentStatus, 'shipped' | 'delivered'>,
  ) => void;
  onEditShipment: (shipment: ShipmentRecord) => void;
  onDeleteShipment: (shipmentId: string) => void;
  onPreviewAttachment: (attachmentId: string) => void;
}

function ActiveShipmentCard({
  shipment,
  seq,
  groupItems,
  carrierName,
  attachments,
  highlightedKey,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
  onTriggerTransition,
  onEditShipment,
  onDeleteShipment,
  onPreviewAttachment,
}: ActiveShipmentCardProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;
  const theme = SHIPMENT_STAGE_THEMES[shipment.status];
  const nextAction = getShipmentNextAction(shipment.status);
  const customLabel = getCustomShipmentLabel(shipment);
  const focusKey = `shipment:${shipment.shipment_id}`;
  const isHighlighted = highlightedKey === focusKey;

  return (
    <div
      data-focus-key={focusKey}
      style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
      className={`overflow-hidden rounded-[16px] transition-shadow duration-300 ${
        isHighlighted ? 'ring-2 ring-[#2563EB] ring-offset-2 ring-offset-[#F2F2F7]' : ''
      }`}
    >
      <div className="border-b border-black/[0.05] px-3.5 py-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <TrackingLinkWithCopy
              seq={seq}
              customLabel={customLabel}
              carrier={carrierName}
              trackingNumber={shipment.tracking_number}
              trackingUrl={shipment.tracking_url}
              linkColor={theme.accentText}
              compact
            />
            {shipment.ship_date && (
              <HairlineBox>
                <span className="text-[11px] tabular-nums text-[#52525B]">
                  {fmt(d.shipDateShort, { date: shipment.ship_date })}
                </span>
              </HairlineBox>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
            <StatusActionPill
              statusLabel={dict.status.shipment[shipment.status]}
              actionLabel={
                canEdit && nextAction ? dict.transitions.shipment[nextAction.labelKey] : null
              }
              actionBg={theme.pillBg}
              actionColor={theme.pillText}
              disabled={busy}
              onAction={
                canEdit && nextAction
                  ? () =>
                      onTriggerTransition(
                        shipment,
                        nextAction.nextStatus as Extract<ShipmentStatus, 'shipped' | 'delivered'>,
                      )
                  : undefined
              }
            />
            {canEdit && (
              <div className="hairline-box inline-flex shrink-0 items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onEditShipment(shipment)}
                  className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-black/[0.05] hover:text-[#1C1C1E] disabled:opacity-45"
                  title={d.editParcelTooltip}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDeleteShipment(shipment.shipment_id)}
                  className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-[#FF3B30]/10 hover:text-[#FF3B30] disabled:opacity-45"
                  title={d.deleteParcelTooltip}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
        <ShipmentProofStrip
          attachments={attachments.filter(
            (a) => a.target_type === 'shipment' && a.target_id === shipment.shipment_id,
          )}
          onPreview={(att) => onPreviewAttachment(att.attachment_id)}
        />
      </div>

      {groupItems.length > 0 && (
        <div className="divide-y divide-black/[0.05] bg-white/75">
          {groupItems.map((item) => (
            <OrderDetailItemRow
              key={item.item_id}
              item={item}
              allDbItems={allDbItems}
              canEdit={canEdit}
              busy={busy}
              checked={selectedItemIds.includes(item.item_id)}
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

interface OrderFulfillmentZoneProps extends SharedOrderItemRowActions {
  lifecycleGroups: OrderDetailLifecycleGroups;
  slots: DetailStatusSlot[];
  attachments: readonly AttachmentRecord[];
  expandedDeliveredIds: Record<string, boolean>;
  highlightedKey: string | null;
  getCanonicalShipmentCarrier: (shipment: ShipmentRecord) => string;
  onAddShipmentForUnshipped: (itemIds: string[]) => void;
  onTriggerShipmentTransition: (
    shipment: ShipmentRecord,
    targetStatus: Extract<ShipmentStatus, 'shipped' | 'delivered'>,
  ) => void;
  onToggleDeliveredExpand: (shipmentId: string) => void;
  onEditShipment: (shipment: ShipmentRecord) => void;
  onDeleteShipment: (shipmentId: string) => void;
  onPreviewAttachment: (attachmentId: string) => void;
}

export function OrderFulfillmentZone({
  lifecycleGroups,
  slots,
  attachments,
  expandedDeliveredIds,
  highlightedKey,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  getCanonicalShipmentCarrier,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
  onAddShipmentForUnshipped,
  onTriggerShipmentTransition,
  onToggleDeliveredExpand,
  onEditShipment,
  onDeleteShipment,
  onPreviewAttachment,
}: OrderFulfillmentZoneProps) {
  const { dict } = useI18n();
  const hasFulfillmentZone =
    lifecycleGroups.unshippedItems.length > 0 ||
    lifecycleGroups.activeShipments.length > 0 ||
    lifecycleGroups.deliveredShipments.length > 0;

  if (!hasFulfillmentZone) return null;

  const sharedItemProps = {
    allDbItems,
    canEdit,
    busy,
    selectedItemIds,
    onToggleSelectItem,
    onSetItemsDecision,
    onEditItem,
  };

  return (
    <OrderTimelineZone
      title={dict.detail.zoneFulfillment}
      railColor={ZONE_RAILS.fulfillment.rail}
      slots={slots}
    >
      {lifecycleGroups.unshippedItems.length > 0 && (
        <UnshippedItemsCard
          unshippedItems={lifecycleGroups.unshippedItems}
          unassignedUnshippedUnits={lifecycleGroups.unassignedUnshippedUnits}
          onAddShipmentForUnshipped={onAddShipmentForUnshipped}
          {...sharedItemProps}
        />
      )}

      {lifecycleGroups.activeShipments.map(({ shipment, seq, items: gItems }) => (
        <ActiveShipmentCard
          key={shipment.shipment_id}
          shipment={shipment}
          seq={seq}
          groupItems={gItems}
          carrierName={getCanonicalShipmentCarrier(shipment)}
          attachments={attachments}
          highlightedKey={highlightedKey}
          onTriggerTransition={onTriggerShipmentTransition}
          onEditShipment={onEditShipment}
          onDeleteShipment={onDeleteShipment}
          onPreviewAttachment={onPreviewAttachment}
          {...sharedItemProps}
        />
      ))}

      {lifecycleGroups.deliveredShipments.map(({ shipment, seq, items: pItems }) => (
        <DeliveredShipmentCard
          key={shipment.shipment_id}
          shipment={shipment}
          seq={seq}
          parcelItems={pItems}
          carrierName={getCanonicalShipmentCarrier(shipment)}
          expanded={Boolean(expandedDeliveredIds[shipment.shipment_id])}
          attachments={attachments}
          highlightedKey={highlightedKey}
          onToggleExpand={onToggleDeliveredExpand}
          onEditShipment={onEditShipment}
          onDeleteShipment={onDeleteShipment}
          onPreviewAttachment={onPreviewAttachment}
          {...sharedItemProps}
        />
      ))}
    </OrderTimelineZone>
  );
}
