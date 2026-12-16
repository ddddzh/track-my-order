import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { OrderRecord, ReturnRecord, ShipmentRecord } from '../../types/domain';
import type { ReturnTransitionDialogKind } from '../../lib/statusTransitions';
import { buildEntityMap, resolveOrderMerchant } from '../../lib/google/schema';
import {
  buildActionInbox,
  INBOX_SECTION_ORDER,
  type InboxSectionKey,
} from '../../lib/statusEngine';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { buildCanonicalOrderTitle } from './OrdersView';
import { lazyComponent } from '../ui/LazyBoundary';
import { SectionHeaderA3 } from '../ui/SectionHeaderA3';
import { InboxSectionBody } from './inbox/InboxSectionCards';

const RefundConfirmSheet = lazyComponent(() =>
  import('../forms/RefundConfirmSheet').then((m) => m.RefundConfirmSheet),
);
const ShipmentTransitionSheet = lazyComponent(() =>
  import('../forms/ShipmentTransitionSheet').then((m) => m.ShipmentTransitionSheet),
);
const ReturnTransitionSheet = lazyComponent(() =>
  import('../forms/ReturnTransitionSheet').then((m) => m.ReturnTransitionSheet),
);
const ShipmentFormSheet = lazyComponent(() =>
  import('../forms/ShipmentFormSheet').then((m) => m.ShipmentFormSheet),
);
const ReturnFormSheet = lazyComponent(() =>
  import('../forms/ReturnFormSheet').then((m) => m.ReturnFormSheet),
);
import {
  getInboxViewSessionState,
  resetInboxViewSessionState,
  toggleInboxInTransitExpanded,
  toggleInboxSectionCollapsed,
} from './inbox/inboxSessionState';
import {
  buildInboxLookups,
  dispatchInboxActionEffect,
  resolveExpiringSoonQuickAction,
  resolveInboxRowTracking,
  resolveInTransitQuickAction,
  resolveKeepOrReturnQuickAction,
  resolveMobileButtonLayout,
  resolveParcelScopedUnitChips,
  resolveReturnDropoffQuickAction,
  resolveReturnProcessingQuickAction,
  resolveReturnScopedUnitChips,
  resolveUnshippedQuickAction,
  type InboxActionEffect,
  type InboxActionHandlers,
  type InboxLookups,
} from './inbox/inboxQuickActions';

export {
  dispatchInboxActionEffect,
  getInboxViewSessionState,
  resetInboxViewSessionState,
  resolveExpiringSoonQuickAction,
  resolveInboxRowTracking,
  resolveInTransitQuickAction,
  resolveKeepOrReturnQuickAction,
  resolveMobileButtonLayout,
  resolveParcelScopedUnitChips,
  resolveReturnDropoffQuickAction,
  resolveReturnProcessingQuickAction,
  resolveReturnScopedUnitChips,
  resolveUnshippedQuickAction,
  toggleInboxInTransitExpanded,
  toggleInboxSectionCollapsed,
  type InboxActionHandlers,
};

interface InboxViewProps {
  /** Optional initial collapsed map for Inbox sections (overrides persisted session state when explicitly provided). */
  initialCollapsedSections?: Partial<Record<InboxSectionKey, boolean>>;
  /** Optional initial expanded state for In Transit >5 fold (overrides persisted session state when explicitly provided). */
  initialInTransitExpanded?: boolean;
  /** Optional reference timestamp in ms for deterministic return window & S5a countdown. */
  nowMs?: number;
}

function useInboxModalSheets(workspaceId: string) {
  const [shipmentTransition, setShipmentTransition] = useState<{
    shipment: ShipmentRecord;
    targetStatus: 'shipped' | 'delivered';
    orderTitle: string;
  } | null>(null);
  const [returnTransition, setReturnTransition] = useState<{
    ret: ReturnRecord;
    dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
    orderTitle: string;
  } | null>(null);
  const [confirmRefund, setConfirmRefund] = useState<{
    order: OrderRecord;
    ret: ReturnRecord;
    orderTitle: string;
  } | null>(null);
  const [createShipmentOrder, setCreateShipmentOrder] = useState<{
    orderId: string;
    preselectedItemIds: string[];
  } | null>(null);
  const [createReturnOrder, setCreateReturnOrder] = useState<{
    order: OrderRecord;
    preselectedItemIds: string[];
  } | null>(null);

  const prevWsRef = useRef(workspaceId);
  useEffect(() => {
    if (prevWsRef.current === workspaceId) return;
    prevWsRef.current = workspaceId;
    setShipmentTransition(null);
    setReturnTransition(null);
    setConfirmRefund(null);
    setCreateShipmentOrder(null);
    setCreateReturnOrder(null);
  }, [workspaceId]);

  return {
    shipmentTransition,
    setShipmentTransition,
    returnTransition,
    setReturnTransition,
    confirmRefund,
    setConfirmRefund,
    createShipmentOrder,
    setCreateShipmentOrder,
    createReturnOrder,
    setCreateReturnOrder,
  };
}

function InboxTransitionModals({
  modals,
  lookups,
}: {
  modals: ReturnType<typeof useInboxModalSheets>;
  lookups: InboxLookups;
}) {
  const activeReturnFormOrder = modals.createReturnOrder
    ? lookups.orderById.get(modals.createReturnOrder.order.order_id) ??
      modals.createReturnOrder.order
    : null;

  return (
    <>
      {modals.shipmentTransition && (
        <ShipmentTransitionSheet
          open={Boolean(modals.shipmentTransition)}
          onClose={() => modals.setShipmentTransition(null)}
          shipment={modals.shipmentTransition.shipment}
          targetStatus={modals.shipmentTransition.targetStatus}
          orderTitle={modals.shipmentTransition.orderTitle}
        />
      )}

      {modals.returnTransition && (
        <ReturnTransitionSheet
          open={Boolean(modals.returnTransition)}
          onClose={() => modals.setReturnTransition(null)}
          ret={modals.returnTransition.ret}
          dialogKind={modals.returnTransition.dialogKind}
          orderTitle={modals.returnTransition.orderTitle}
        />
      )}

      {modals.confirmRefund && (
        <RefundConfirmSheet
          open={Boolean(modals.confirmRefund)}
          onClose={() => modals.setConfirmRefund(null)}
          order={modals.confirmRefund.order}
          ret={modals.confirmRefund.ret}
          orderTitle={modals.confirmRefund.orderTitle}
        />
      )}

      {modals.createShipmentOrder && (
        <ShipmentFormSheet
          open={Boolean(modals.createShipmentOrder)}
          onClose={() => modals.setCreateShipmentOrder(null)}
          orderId={modals.createShipmentOrder.orderId}
          orderItems={lookups.itemsByOrder.get(modals.createShipmentOrder.orderId) ?? []}
          existingShipmentsCount={
            (lookups.shipmentsByOrder.get(modals.createShipmentOrder.orderId) ?? []).length
          }
          preselectedItemIds={modals.createShipmentOrder.preselectedItemIds}
        />
      )}

      {modals.createReturnOrder && activeReturnFormOrder && (
        <ReturnFormSheet
          open={Boolean(modals.createReturnOrder)}
          onClose={() => modals.setCreateReturnOrder(null)}
          order={activeReturnFormOrder}
          orderItems={lookups.itemsByOrder.get(activeReturnFormOrder.order_id) ?? []}
          preselectedItemIds={modals.createReturnOrder.preselectedItemIds}
        />
      )}
    </>
  );
}

export function InboxView({
  initialCollapsedSections,
  initialInTransitExpanded,
  nowMs,
}: InboxViewProps) {
  const { locale, dict } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    openOrderDetail,
    openShipmentDetail,
    openReturnDetail,
    setNewOrderSheetOpen,
    updateReturnStatus,
    setItemsDecision,
  } = useAppStore();

  const workspaceId = activeWorkspace?.id ?? '';
  const savedSession = workspaceId ? getInboxViewSessionState(workspaceId) : undefined;

  const [collapsedSections, setCollapsedSections] = useState<
    Partial<Record<InboxSectionKey, boolean>>
  >(() => initialCollapsedSections ?? savedSession?.collapsedSections ?? {});
  const [inTransitExpanded, setInTransitExpanded] = useState<boolean>(
    () => initialInTransitExpanded ?? savedSession?.inTransitExpanded ?? false,
  );

  const modals = useInboxModalSheets(workspaceId);

  const prevWorkspaceIdRef = useRef(workspaceId);
  useEffect(() => {
    if (prevWorkspaceIdRef.current === workspaceId) return;
    prevWorkspaceIdRef.current = workspaceId;
    const next = workspaceId ? getInboxViewSessionState(workspaceId) : undefined;
    setCollapsedSections(next?.collapsedSections ?? {});
    setInTransitExpanded(next?.inTransitExpanded ?? false);
  }, [workspaceId]);

  const entityMap = useMemo(() => buildEntityMap(snapshot?.entities ?? []), [snapshot?.entities]);
  const inbox = useMemo(
    () =>
      snapshot
        ? buildActionInbox(
            snapshot.orders,
            snapshot.items,
            snapshot.shipments,
            snapshot.returns,
            nowMs ?? Date.now(),
            locale,
            snapshot.entities,
          )
        : null,
    [snapshot, locale, nowMs],
  );
  const lookups = useMemo(() => buildInboxLookups(snapshot), [snapshot]);

  if (!activeWorkspace || !snapshot || !inbox) return null;

  const canEdit = activeWorkspace.canEdit;
  const isBusy = Boolean(busyMessage);

  const getOrderTitle = (order: OrderRecord) => {
    const merchantGroup = resolveOrderMerchant(order, entityMap, dict.app.unknownMerchant);
    return buildCanonicalOrderTitle(
      order,
      lookups.itemsByOrder.get(order.order_id) ?? [],
      merchantGroup,
    );
  };

  const executeActionEffect = (effect: InboxActionEffect) => {
    dispatchInboxActionEffect(
      effect,
      {
        setItemsDecision: (itemIds, decision) => void setItemsDecision(itemIds, decision),
        updateReturnStatus: (returnId, nextStatus, options) =>
          void updateReturnStatus(returnId, nextStatus, options),
        openCreateReturn: modals.setCreateReturnOrder,
        openCreateShipment: modals.setCreateShipmentOrder,
        openShipmentTransition: modals.setShipmentTransition,
        openReturnTransition: modals.setReturnTransition,
        openConfirmRefund: modals.setConfirmRefund,
      },
      { canEdit, isBusy },
    );
  };

  const sectionCounts: Record<InboxSectionKey, number> = {
    expiring_soon: inbox.sections.expiring_soon.length,
    keep_or_return: inbox.sections.keep_or_return.length,
    return_dropoff: inbox.sections.return_dropoff.length,
    unshipped: inbox.sections.unshipped.length,
    in_transit: inbox.sections.in_transit.length,
    return_processing: inbox.returnProcessingEntries.length,
  };

  return (
    <div data-inbox-view="true" className="space-y-5">
      <div data-inbox-topbar="true" className="hidden lg:flex lg:items-center lg:justify-between">
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.inbox}</h1>
        {canEdit && (
          <button
            type="button"
            onClick={() => setNewOrderSheetOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-4 py-2 text-[14px] font-semibold text-white shadow-sm hover:bg-[#0066D6]"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
            {dict.nav.newOrder}
          </button>
        )}
      </div>

      <div className="space-y-5">
        {INBOX_SECTION_ORDER.map((sectionKey) => {
          const count = sectionCounts[sectionKey];
          const collapsed = Boolean(collapsedSections[sectionKey]);
          const controlsId = `inbox-section-${sectionKey}`;

          return (
            <section key={sectionKey} data-inbox-section-block={sectionKey} className="space-y-2">
              <SectionHeaderA3
                title={dict.inbox.sections[sectionKey]}
                count={count}
                tone={sectionKey}
                collapsible
                collapsed={collapsed}
                controlsId={controlsId}
                onToggleCollapse={() =>
                  setCollapsedSections(
                    toggleInboxSectionCollapsed(workspaceId, collapsedSections, sectionKey),
                  )
                }
              />

              {count > 0 && !collapsed && (
                <InboxSectionBody
                  sectionKey={sectionKey}
                  controlsId={controlsId}
                  inbox={inbox}
                  lookups={lookups}
                  entityMap={entityMap}
                  locale={locale}
                  canEdit={canEdit}
                  isBusy={isBusy}
                  inTransitExpanded={inTransitExpanded}
                  getOrderTitle={getOrderTitle}
                  onToggleInTransitExpanded={() =>
                    setInTransitExpanded(toggleInboxInTransitExpanded(workspaceId, inTransitExpanded))
                  }
                  onOpenOrderDetail={openOrderDetail}
                  onOpenShipmentDetail={openShipmentDetail}
                  onOpenReturnDetail={openReturnDetail}
                  onExecuteAction={executeActionEffect}
                />
              )}
            </section>
          );
        })}
      </div>

      <InboxTransitionModals modals={modals} lookups={lookups} />
    </div>
  );
}
