import { Check, Pencil } from 'lucide-react';
import type {
  ItemDecision,
  ItemRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../../types/domain';
import { formatUsd } from '../../../lib/id';
import { resolveItemImageUrl } from '../../../lib/itemImage';
import { getShipmentNextAction } from '../../../lib/statusTransitions';
import {
  DECIDE_THEME,
  SHIPMENT_STAGE_THEMES,
  ZONE_RAILS,
} from '../../../lib/stageStyles';
import { useI18n } from '../../../i18n';
import { ItemThumbnail } from '../../ui/ItemThumbnail';
import { TrackingLinkWithCopy } from '../../ui/TrackingLinkWithCopy';
import { HairlineStrip } from '../../ui/HairlineStrip';
import { StatusActionPill } from '../../ui/StatusActionPill';
import { ItemDecisionBadge } from '../StatusBadge';

const HAIRLINE_CARD_SHADOW =
  '0 0 0 0.5px rgba(60, 60, 67, 0.10), 0 1px 2px rgba(0, 0, 0, 0.03)';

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
            const thumbUrl = resolveItemImageUrl(item, allItems);
            const isUndecided = item.decision === 'undecided';
            const checked = selectedItemIds.includes(item.item_id);

            return (
              <div key={item.item_id} className="flex items-start gap-2.5 px-3.5 py-2.5">
                {canDecideItems && isUndecided && (
                  <button
                    type="button"
                    onClick={() => onToggleSelectItem(item.item_id)}
                    aria-label={item.name}
                    className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition ${
                      checked
                        ? 'border-[#B45309] bg-[#B45309] text-white'
                        : 'border-[#C7C7CC] bg-white hover:border-[#B45309]/60'
                    }`}
                  >
                    {checked && <Check className="h-3 w-3 stroke-[3]" />}
                  </button>
                )}

                <ItemThumbnail imageUrl={thumbUrl} alt={item.name} size="md" />

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[13.5px] font-semibold leading-snug text-[#1C1C1E]">
                      {item.name}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {canDecideItems && isUndecided && (
                        <button
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => void onSetItemsDecision([item.item_id], 'keep')}
                          className="shrink-0 rounded-full bg-[#FDE68A]/75 px-2.5 py-0.5 text-[11px] font-semibold text-[#92400E] transition hover:bg-[#FDE68A]"
                        >
                          {dict.status.decision.keep}
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => onEditItem(item)}
                          className="rounded-md p-1 text-[#8E8E93] hover:bg-black/[0.05] hover:text-[#1C1C1E]"
                          title={d.editItemTooltip}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <HairlineStrip
                      items={[
                        item.variant.trim() && (
                          <span className="text-[#52525B]">{item.variant.trim()}</span>
                        ),
                        item.sku.trim() && (
                          <span className="font-mono text-[#6E6E73]">{item.sku.trim()}</span>
                        ),
                        item.size.trim() && (
                          <span className="font-semibold text-[#1C1C1E]">{item.size.trim()}</span>
                        ),
                        item.quantity > 1 && (
                          <span className="font-semibold text-[#1D4ED8]">×{item.quantity}</span>
                        ),
                        item.unit_price !== null && (
                          <span className="tabular-nums text-[#6E6E73]">
                            {formatUsd(item.unit_price)}
                          </span>
                        ),
                      ]}
                    />
                    {!isUndecided && <ItemDecisionBadge decision={item.decision} />}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
