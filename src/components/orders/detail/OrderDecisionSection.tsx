import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ItemRecord } from '../../../types/domain';
import { DECIDE_THEME, KEPT_THEME, ZONE_RAILS } from '../../../lib/stageStyles';
import { useI18n } from '../../../i18n';
import { HairlineStrip } from '../../ui/HairlineStrip';
import { StatusActionPill } from '../../ui/StatusActionPill';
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

interface SharedDecisionRowProps extends SharedOrderItemRowActions {
  getOriginShipmentTag: (shipmentId: string) => string;
}

interface OrderFlatItemsListProps extends SharedDecisionRowProps {
  items: readonly ItemRecord[];
}

export function OrderFlatItemsList({
  items,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  getOriginShipmentTag,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
}: OrderFlatItemsListProps) {
  const { dict } = useI18n();

  return (
    <section className="space-y-2.5">
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        {items.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13px] text-[#8E8E93]">
            {dict.detail.emptyOrder}
          </div>
        ) : (
          items.map((item) => (
            <OrderDetailItemRow
              key={item.item_id}
              item={item}
              allDbItems={allDbItems}
              canEdit={canEdit}
              busy={busy}
              checked={selectedItemIds.includes(item.item_id)}
              originTag={getOriginShipmentTag(item.shipment_id)}
              showCheckbox
              showKeepButton={item.decision === 'undecided'}
              showDecisionBadge
              onToggleSelect={onToggleSelectItem}
              onSetDecision={onSetItemsDecision}
              onEditItem={onEditItem}
            />
          ))
        )}
      </div>
    </section>
  );
}

interface DeliveredToDecideCardProps extends SharedDecisionRowProps {
  deliveredToDecideItems: readonly ItemRecord[];
  onStartReturnForSelected: (itemIds: string[]) => void;
}

function DeliveredToDecideCard({
  deliveredToDecideItems,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  getOriginShipmentTag,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
  onStartReturnForSelected,
}: DeliveredToDecideCardProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;
  const selectedDecideIds = selectedItemIds.filter((id) =>
    deliveredToDecideItems.some((it) => it.item_id === id),
  );
  const decideUnitCount = deliveredToDecideItems.reduce((s, i) => s + i.quantity, 0);

  return (
    <div
      style={{
        backgroundColor: DECIDE_THEME.cardBg,
        boxShadow: HAIRLINE_CARD_SHADOW,
      }}
      className="overflow-hidden rounded-[16px]"
    >
      <div className="flex flex-col gap-2 border-b border-black/[0.05] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <HairlineStrip
          items={[
            <span className="text-[12px] font-bold text-[#1C1C1E]">{d.subToDecide}</span>,
            <span className="text-[11.5px] font-semibold tabular-nums text-[#92400E]">
              {fmt(dict.inbox.itemsCount, { count: decideUnitCount })}
            </span>,
          ]}
        />

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {selectedDecideIds.length > 0 ? (
              <StatusActionPill
                statusLabel={fmt(d.selectedBarCount, { count: selectedDecideIds.length })}
                actionLabel={d.startReturn}
                actionBg={DECIDE_THEME.pillBg}
                actionColor={DECIDE_THEME.pillText}
                disabled={busy}
                onAction={() => onStartReturnForSelected([...selectedDecideIds])}
              />
            ) : (
              <>
                <span className="text-[11px] text-[#92400E]/70">{d.decideHintSelect}</span>
                {deliveredToDecideItems.length > 1 && (
                  <StatusActionPill
                    actionLabel={d.parcelKeepAll}
                    actionBg={DECIDE_THEME.pillBg}
                    actionColor={DECIDE_THEME.pillText}
                    disabled={busy}
                    onAction={() =>
                      onSetItemsDecision(
                        deliveredToDecideItems.map((i) => i.item_id),
                        'keep',
                      )
                    }
                  />
                )}
              </>
            )}
          </div>
        )}
      </div>

      <div className="divide-y divide-black/[0.05] bg-white/75">
        {deliveredToDecideItems.map((item) => (
          <OrderDetailItemRow
            key={item.item_id}
            item={item}
            allDbItems={allDbItems}
            canEdit={canEdit}
            busy={busy}
            checked={selectedItemIds.includes(item.item_id)}
            originTag={getOriginShipmentTag(item.shipment_id)}
            showCheckbox
            showKeepButton
            onToggleSelect={onToggleSelectItem}
            onSetDecision={onSetItemsDecision}
            onEditItem={onEditItem}
          />
        ))}
      </div>
    </div>
  );
}

interface KeptItemsCardProps extends SharedDecisionRowProps {
  keptItems: readonly ItemRecord[];
  keepUnits: number;
  keptExpanded: boolean;
  onToggleKeptExpanded: () => void;
}

function KeptItemsCard({
  keptItems,
  keepUnits,
  keptExpanded,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  getOriginShipmentTag,
  onToggleKeptExpanded,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
}: KeptItemsCardProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;

  return (
    <div
      style={{
        backgroundColor: KEPT_THEME.cardBg,
        boxShadow: HAIRLINE_CARD_SHADOW,
      }}
      className="overflow-hidden rounded-[16px]"
    >
      <button
        type="button"
        onClick={onToggleKeptExpanded}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-[12px] font-semibold text-[#48484A] hover:bg-black/[0.025]"
      >
        <span>✓ {fmt(d.groupKept, { units: keepUnits })}</span>
        {keptExpanded ? (
          <ChevronUp className="h-4 w-4 text-[#8E8E93]" />
        ) : (
          <ChevronDown className="h-4 w-4 text-[#8E8E93]" />
        )}
      </button>
      {keptExpanded && (
        <div className="divide-y divide-black/[0.05] border-t border-black/[0.05] bg-white/75">
          {keptItems.map((item) => (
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
      )}
    </div>
  );
}

interface OrderDeliveredZoneProps extends SharedDecisionRowProps {
  lifecycleGroups: OrderDetailLifecycleGroups;
  slots: DetailStatusSlot[];
  keepUnits: number;
  keptExpanded: boolean;
  onToggleKeptExpanded: () => void;
  onStartReturnForSelected: (itemIds: string[]) => void;
}

export function OrderDeliveredZone({
  lifecycleGroups,
  slots,
  keepUnits,
  keptExpanded,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  getOriginShipmentTag,
  onToggleKeptExpanded,
  onStartReturnForSelected,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
}: OrderDeliveredZoneProps) {
  const { dict } = useI18n();
  const hasDeliveredZone =
    lifecycleGroups.deliveredToDecideItems.length > 0 || lifecycleGroups.keptItems.length > 0;

  if (!hasDeliveredZone) return null;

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

  return (
    <OrderTimelineZone
      title={dict.detail.zoneDelivered}
      railColor={ZONE_RAILS.delivered.rail}
      slots={slots}
    >
      {lifecycleGroups.deliveredToDecideItems.length > 0 && (
        <DeliveredToDecideCard
          deliveredToDecideItems={lifecycleGroups.deliveredToDecideItems}
          onStartReturnForSelected={onStartReturnForSelected}
          {...sharedRowProps}
        />
      )}

      {lifecycleGroups.keptItems.length > 0 && (
        <KeptItemsCard
          keptItems={lifecycleGroups.keptItems}
          keepUnits={keepUnits}
          keptExpanded={keptExpanded}
          onToggleKeptExpanded={onToggleKeptExpanded}
          {...sharedRowProps}
        />
      )}
    </OrderTimelineZone>
  );
}

interface OrderCancelledSectionProps extends SharedOrderItemRowActions {
  cancelledItems: readonly ItemRecord[];
}

export function OrderCancelledSection({
  cancelledItems,
  allDbItems,
  canEdit,
  busy,
  selectedItemIds,
  onToggleSelectItem,
  onSetItemsDecision,
  onEditItem,
}: OrderCancelledSectionProps) {
  const { dict, fmt } = useI18n();
  if (cancelledItems.length === 0) return null;

  return (
    <section className="space-y-2 pl-5">
      <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#8E8E93]">
        {fmt(dict.detail.groupCancelled, { count: cancelledItems.length })}
      </h4>
      <div
        style={{ backgroundColor: '#EFEFF4', boxShadow: HAIRLINE_CARD_SHADOW }}
        className="divide-y divide-black/[0.05] overflow-hidden rounded-[16px] opacity-80"
      >
        {cancelledItems.map((item) => (
          <OrderDetailItemRow
            key={item.item_id}
            item={item}
            allDbItems={allDbItems}
            canEdit={canEdit}
            busy={busy}
            checked={selectedItemIds.includes(item.item_id)}
            showUndoButton
            onToggleSelect={onToggleSelectItem}
            onSetDecision={onSetItemsDecision}
            onEditItem={onEditItem}
          />
        ))}
      </div>
    </section>
  );
}
