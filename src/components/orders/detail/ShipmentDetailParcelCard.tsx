import type {
  ItemDecision,
  ItemRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../../types/domain';
import { getShipmentNextAction } from '../../../lib/statusTransitions';
import {
  DECIDE_THEME,
  SHIPMENT_STAGE_THEMES,
  ZONE_RAILS,
} from '../../../lib/stageStyles';
import { useI18n } from '../../../i18n';
import { TrackingLinkWithCopy } from '../../ui/TrackingLinkWithCopy';
import { HairlineStrip } from '../../ui/HairlineStrip';
import { StatusActionPill } from '../../ui/StatusActionPill';
import { OrderDetailItemRow } from './OrderDetailItemRow';
import { HAIRLINE_CARD_SHADOW } from './orderDetailLifecycle';

interface ShipmentDetailParcelCardProps {
  shipment: ShipmentRecord;
  carrierName?: string;
  seq: number;
  parcelItems: readonly ItemRecord[];
  allItems: readonly ItemRecord[];
  canEdit: boolean;
  busyMessage: string | null;
  selectedItemIds: readonly string[];
  onToggleSelectItem: (itemId: string) => void;
  onClearSelectedItems: () => void;
  onOpenTransition: (target: Extract<ShipmentStatus, 'shipped' | 'delivered'>) => void;
  onStartReturnForSelected: (itemIds: string[]) => void;
  onSetItemsDecision: (itemIds: string[], decision: ItemDecision) => Promise<void>;
  onEditItem: (item: ItemRecord) => void;
}

export function ShipmentDetailParcelCard({
  shipment,
  carrierName,
  seq,
  parcelItems,
  allItems,
  canEdit,
  busyMessage,
  selectedItemIds,
  onToggleSelectItem,
  onClearSelectedItems,
  onOpenTransition,
  onStartReturnForSelected,
  onSetItemsDecision,
  onEditItem,
}: ShipmentDetailParcelCardProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;
  const theme = SHIPMENT_STAGE_THEMES[shipment.status];
  const nextAction = getShipmentNextAction(shipment.status);
  const totalUnits = parcelItems.reduce((sum, i) => sum + i.quantity, 0);
  const undecidedItems = parcelItems.filter((i) => i.decision === 'undecided');
  const canDecideItems = shipment.status === 'delivered' && canEdit;

  return (
    <section
      style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
      className="overflow-hidden rounded-[16px]"
    >
      <div className="space-y-2.5 px-4 py-3.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <HairlineStrip
            items={[
              <span className="font-mono text-[11.5px] font-bold text-[#1C1C1E]">#{seq}</span>,
              totalUnits > 0 && (
                <span className="text-[11.5px] tabular-nums text-[#52525B]">
                  {fmt(dict.inbox.itemsCount, { count: totalUnits })}
                </span>
              ),
              shipment.ship_date && (
                <span className="text-[11.5px] tabular-nums text-[#52525B]">
                  {fmt(d.shipDateShort, { date: shipment.ship_date })}
                </span>
              ),
              shipment.deliver_date && (
                <span className="text-[11.5px] tabular-nums text-[#1C1C1E]">
                  {fmt(d.deliverDateShort, { date: shipment.deliver_date })}
                </span>
              ),
            ]}
          />

          <StatusActionPill
            statusLabel={dict.status.shipment[shipment.status]}
            actionLabel={
              canEdit && nextAction ? dict.transitions.shipment[nextAction.labelKey] : null
            }
            actionBg={theme.pillBg}
            actionColor={theme.pillText}
            settled={shipment.status === 'delivered'}
            disabled={Boolean(busyMessage)}
            onAction={
              canEdit && nextAction
                ? () =>
                    onOpenTransition(
                      nextAction.nextStatus as Extract<ShipmentStatus, 'shipped' | 'delivered'>,
                    )
                : undefined
            }
          />
        </div>

        <TrackingLinkWithCopy
          carrier={carrierName ?? shipment.carrier}
          trackingNumber={shipment.tracking_number}
          trackingUrl={shipment.tracking_url}
          linkColor={ZONE_RAILS.fulfillment.accent}
        />

        {shipment.notes && (
          <p className="rounded-xl bg-white/65 px-3 py-2 text-[12px] text-[#48484A]">
            {shipment.notes}
          </p>
        )}
      </div>

      <div className="divide-y divide-black/[0.05] border-t border-black/[0.05] bg-white/75">
        {canDecideItems && (selectedItemIds.length > 0 || undecidedItems.length > 1) && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FEF3C7]/60 px-3.5 py-2">
            <span className="text-[11.5px] font-semibold text-[#92400E]">
              {selectedItemIds.length > 0
                ? fmt(d.selectedBarCount, { count: selectedItemIds.length })
                : d.decideHintSelect}
            </span>
            {selectedItemIds.length > 0 ? (
              <div className="flex items-center gap-2">
                <StatusActionPill
                  statusLabel={fmt(d.selectedBarCount, { count: selectedItemIds.length })}
                  actionLabel={d.startReturn}
                  actionBg={DECIDE_THEME.pillBg}
                  actionColor={DECIDE_THEME.pillText}
                  disabled={Boolean(busyMessage)}
                  onAction={() => {
                    onStartReturnForSelected([...selectedItemIds]);
                    onClearSelectedItems();
                  }}
                />
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={async () => {
                    await onSetItemsDecision([...selectedItemIds], 'keep');
                    onClearSelectedItems();
                  }}
                  className="text-[12px] font-semibold text-[#B45309] hover:underline"
                >
                  {d.keepSelected}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() =>
                  void onSetItemsDecision(
                    undecidedItems.map((i) => i.item_id),
                    'keep',
                  )
                }
                className="text-[12px] font-semibold text-[#B45309] hover:underline"
              >
                {d.parcelKeepAll}
              </button>
            )}
          </div>
        )}

        {parcelItems.length === 0 ? (
          <div className="px-4 py-6 text-center text-[13px] text-[#8E8E93]">
            {d.noItemsInParcel}
          </div>
        ) : (
          parcelItems.map((item) => {
            const isUndecided = item.decision === 'undecided';
            return (
              <OrderDetailItemRow
                key={item.item_id}
                item={item}
                allDbItems={allItems}
                canEdit={canEdit}
                busy={Boolean(busyMessage)}
                checked={selectedItemIds.includes(item.item_id)}
                showCheckbox={canDecideItems && isUndecided}
                showKeepButton={canDecideItems && isUndecided}
                showDecisionBadge={!isUndecided}
                onToggleSelect={onToggleSelectItem}
                onSetDecision={(ids, dec) => void onSetItemsDecision(ids, dec)}
                onEditItem={onEditItem}
              />
            );
          })
        )}
      </div>
    </section>
  );
}
