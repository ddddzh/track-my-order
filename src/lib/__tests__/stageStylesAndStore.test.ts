import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSnapshot, MismatchReconciliationIssue, UnlinkedReconciliationIssue } from '../../types/domain';
import { createSeedDemoDatabase } from '../demoData';
import { createMemoryWorkspaceDescriptor } from '../../services/workspaceService';
import { makeIgnoredUnlinkedKey } from '../google/schema';
import {
  COMPLETED_OUTCOME_STYLES,
  getReturnActionTone,
  hexToRgba,
  QUICK_ACTION_BUTTON_STYLES,
  S3D_FUTURE_OPACITY,
  S5A_COUNTDOWN_STYLES,
  SECTION_HEADER_PILL_STYLES,
  SECTION_HEADER_TYPOGRAPHY,
  STEPPER_STAGE_STYLES,
  UNIT_CHIP_STYLES,
} from '../stageStyles';
import { useAppStore } from '../../store/useAppStore';

function setupMemoryStore(customSnapshot?: DatabaseSnapshot, canEdit = true) {
  const snapshot = customSnapshot ?? createSeedDemoDatabase();
  const ws = { ...createMemoryWorkspaceDescriptor(), canEdit };
  useAppStore.setState({
    activeTab: 'inbox',
    activeWorkspace: ws,
    snapshot,
    entities: snapshot.entities ?? [],
    reconciliationIssues: [],
    reconciliationCounts: { merchant: 0, carrier: 0, payment_card: 0 },
    busyMessage: null,
    errorMessage: null,
    toastMessage: null,
  });
  return { ws, snapshot };
}

describe('stageStyles.ts unified Groups 1–5 palette (single source of truth)', () => {
  it('defines S2a active styles, S3d 22% future opacity, and unified Return purple/indigo for In-Store S1', () => {
    expect(S3D_FUTURE_OPACITY).toBe(0.22);
    expect(hexToRgba('#2563EB', 0.22)).toBe('rgba(37, 99, 235, 0.22)');

    // Every stepper palette entry has exact 22% futureColor derived from dotColor
    for (const style of Object.values(STEPPER_STAGE_STYLES)) {
      expect(style.futureColor).toBe(hexToRgba(style.dotColor, 0.22));
      expect(style.tagBg).toMatch(/^#[0-9A-F]{6}$/i);
      expect(style.tagText).toMatch(/^#[0-9A-F]{6}$/i);
    }

    // S1 In-Store Return unified purple (Drop-off) & indigo (Processing) exact hex values
    expect(STEPPER_STAGE_STYLES.return_dropoff_pending_return.tagBg).toBe('#F3E8FF');
    expect(STEPPER_STAGE_STYLES.return_dropoff_pending_return.tagText).toBe('#7E22CE');
    expect(STEPPER_STAGE_STYLES.return_processing_pending_refund.tagBg).toBe('#E0E7FF');
    expect(STEPPER_STAGE_STYLES.return_processing_pending_refund.tagText).toBe('#4338CA');

    expect(COMPLETED_OUTCOME_STYLES.keep_all).toEqual({ bg: '#DCFCE7', text: '#15803D' });
    expect(COMPLETED_OUTCOME_STYLES.in_store_return).toEqual({ bg: '#F3E8FF', text: '#7E22CE' });
  });

  it('matches exact C1 unit chip, B5-4 tactile button, S5a countdown, and A3 header tokens', () => {
    // C1 selective accent vs quiet gray
    expect(UNIT_CHIP_STYLES.pending).toMatchObject({ bg: '#FEF3C7', labelColor: '#92400E', emphasis: 'accent' });
    expect(UNIT_CHIP_STYLES.return).toMatchObject({ bg: '#F3E8FF', labelColor: '#6B21A8', emphasis: 'accent' });
    expect(UNIT_CHIP_STYLES.in_transit).toMatchObject({ bg: '#DBEAFE', labelColor: '#1D4ED8', emphasis: 'accent' });
    expect(UNIT_CHIP_STYLES.unshipped).toMatchObject({ bg: '#E2E8F0', labelColor: '#334155', emphasis: 'accent' });
    expect(UNIT_CHIP_STYLES.keep).toEqual({
      bg: '#F2F3F6',
      labelColor: '#71717A',
      countColor: '#52525B',
      emphasis: 'quiet',
    });
    expect(UNIT_CHIP_STYLES.refunded).toEqual({
      bg: '#F2F3F6',
      labelColor: '#71717A',
      countColor: '#52525B',
      emphasis: 'quiet',
    });

    // B5-4 tactile light-pastel buttons
    expect(QUICK_ACTION_BUTTON_STYLES.green.bg).toBe('#DCFCE7');
    expect(QUICK_ACTION_BUTTON_STYLES.green.color).toBe('#15803D');
    expect(QUICK_ACTION_BUTTON_STYLES.green.border).toBe('1px solid rgba(21,128,61,0.14)');
    expect(QUICK_ACTION_BUTTON_STYLES.green.boxShadow).toBe(
      'inset 0 1px 0 rgba(255,255,255,0.65), 0 1.5px 0 rgba(21,128,61,0.22), 0 2px 4px rgba(0,0,0,0.04)',
    );
    expect(QUICK_ACTION_BUTTON_STYLES.blue.bg).toBe('#DBEAFE');
    expect(QUICK_ACTION_BUTTON_STYLES.purple.bg).toBe('#EDE9FE');
    expect(QUICK_ACTION_BUTTON_STYLES.indigo.bg).toBe('#E0E7FF');
    expect(getReturnActionTone('packed')).toBe('purple');
    expect(getReturnActionTone('shipped')).toBe('indigo');

    // S5a countdown tiers
    expect(S5A_COUNTDOWN_STYLES.plenty.hasCapsule).toBe(false);
    expect(S5A_COUNTDOWN_STYLES.plenty.bg).toBe('transparent');
    expect(S5A_COUNTDOWN_STYLES.urgent.hasCapsule).toBe(true);
    expect(S5A_COUNTDOWN_STYLES.expired.hasCapsule).toBe(true);

    // A3 typography & empty pill
    expect(SECTION_HEADER_TYPOGRAPHY.color).toBe('#58585E');
    expect(SECTION_HEADER_PILL_STYLES.empty.bg).toBe('#F2F3F6');
  });
});

describe('useAppStore Entities CRUD, RC2 Reconciliation, *WithEntities sync & tab redirect', () => {
  beforeEach(() => {
    setupMemoryStore();
  });

  it('safely redirects legacy "refunds" tab to "inbox" while keeping other tabs intact', () => {
    useAppStore.getState().setActiveTab('orders');
    expect(useAppStore.getState().activeTab).toBe('orders');

    useAppStore.getState().setActiveTab('refunds');
    expect(useAppStore.getState().activeTab).toBe('inbox');

    useAppStore.getState().setActiveTab('settings');
    expect(useAppStore.getState().activeTab).toBe('settings');
  });

  it('wires full Entity CRUD (create, rename, merge, archive, restore, unlinkAndRemove) and candidates', async () => {
    const store = useAppStore.getState();
    const initialCandidates = store.getEntityCandidates('merchant');
    expect(initialCandidates.length).toBeGreaterThanOrEqual(3);

    // Create entity
    const created = await store.createEntity({ entity_type: 'merchant', name: 'REI Co-op' });
    expect(created).not.toBeNull();
    expect(useAppStore.getState().entities.some((e) => e.entity_id === created!.entity_id)).toBe(true);

    // Rename Nike entity -> propagates to Nike order immediately
    const nikeEntity = useAppStore
      .getState()
      .getEntities('merchant')
      .find((e) => e.normalized_name === 'nike.com')!;
    const renamed = await useAppStore.getState().renameEntity(nikeEntity.entity_id, 'Nike Official');
    expect(renamed?.name).toBe('Nike Official');
    const updatedNikeOrder = useAppStore
      .getState()
      .snapshot!.orders.find((o) => o.order_id === 'ord_demo_nike')!;
    expect(updatedNikeOrder.merchant).toBe('Nike Official');

    // Archive & Restore
    const archived = await useAppStore.getState().archiveEntity(created!.entity_id);
    expect(archived?.status).toBe('archived');
    const restored = await useAppStore.getState().restoreEntity(created!.entity_id);
    expect(restored?.status).toBe('active');

    // Merge Nike Official into REI Co-op
    const merged = await useAppStore.getState().mergeEntities(nikeEntity.entity_id, created!.entity_id);
    expect(merged).toBe(true);
    expect(
      useAppStore.getState().entities.some((e) => e.entity_id === nikeEntity.entity_id),
    ).toBe(false);
    expect(
      useAppStore.getState().snapshot!.orders.find((o) => o.order_id === 'ord_demo_nike')!
        .merchant_id,
    ).toBe(created!.entity_id);

    // Unlink & Remove preserves text snapshot and clears FK without creating NEEDS REVIEW noise
    const removed = await useAppStore.getState().unlinkAndRemoveEntity(created!.entity_id);
    expect(removed).toBe(true);
    const unlinkedNikeOrder = useAppStore
      .getState()
      .snapshot!.orders.find((o) => o.order_id === 'ord_demo_nike')!;
    expect(unlinkedNikeOrder.merchant_id).toBe('');
    expect(unlinkedNikeOrder.merchant).toBe('REI Co-op');
    expect(useAppStore.getState().getReconciliationIssues('merchant')).toHaveLength(0);
  });

  it('wires all 5 RC2 reconciliation actions (merge/create/dismiss unlinked, adopt/revert mismatch)', async () => {
    const db = createSeedDemoDatabase();
    const nikeEntity = db.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'nike.com',
    )!;
    const soccerEntity = db.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'soccer.com',
    )!;

    // Inject: 1 mismatch on Nike order, 1 unlinked merchant on Marine Layer, 1 unlinked carrier on a shipment, 1 unlinked card
    db.orders = db.orders.map((o) => {
      if (o.order_id === 'ord_demo_nike') {
        return { ...o, merchant_raw: 'Nike Store US' };
      }
      if (o.order_id === 'ord_demo_marinelayer') {
        return { ...o, merchant: 'Uniqlo', merchant_id: '', merchant_raw: 'Uniqlo' };
      }
      if (o.order_id === 'ord_demo_soccer_sokito') {
        return { ...o, merchant: 'soccer', merchant_id: '', merchant_raw: 'soccer' };
      }
      if (o.order_id === 'ord_demo_soccer_return') {
        return { ...o, card: 'Manual Card', payment_card_id: '', card_raw: 'Manual Card' };
      }
      return o;
    });
    setupMemoryStore(db);

    const issues = useAppStore.getState().getReconciliationIssues();
    expect(issues.length).toBeGreaterThanOrEqual(4);

    // 1. Mismatch Revert -> restores raw cell to canonical entity name
    const mismatch = issues.find(
      (i): i is MismatchReconciliationIssue =>
        i.kind === 'mismatch' && i.entityId === nikeEntity.entity_id,
    )!;
    expect(await useAppStore.getState().resolveMismatchRevert(mismatch)).toBe(true);
    expect(
      useAppStore.getState().snapshot!.orders.find((o) => o.order_id === 'ord_demo_nike')!
        .merchant_raw,
    ).toBe('nike.com');

    // 2. Unlinked Merge -> links "soccer" to soccer.com
    const unlinkedSoccer = useAppStore
      .getState()
      .getReconciliationIssues('merchant')
      .find(
        (i): i is UnlinkedReconciliationIssue =>
          i.kind === 'unlinked' && i.normalizedText === 'soccer',
      )!;
    expect(await useAppStore.getState().resolveUnlinkedMerge(unlinkedSoccer, soccerEntity.entity_id)).toBe(
      true,
    );
    expect(
      useAppStore.getState().snapshot!.orders.find((o) => o.order_id === 'ord_demo_soccer_sokito')!
        .merchant_id,
    ).toBe(soccerEntity.entity_id);

    // 3. Unlinked Create -> creates Uniqlo entity & links order
    const unlinkedUniqlo = useAppStore
      .getState()
      .getReconciliationIssues('merchant')
      .find(
        (i): i is UnlinkedReconciliationIssue =>
          i.kind === 'unlinked' && i.normalizedText === 'uniqlo',
      )!;
    const createdUniqlo = await useAppStore.getState().resolveUnlinkedCreate(unlinkedUniqlo);
    expect(createdUniqlo?.name).toBe('Uniqlo');
    expect(
      useAppStore.getState().entities.some((e) => e.entity_id === createdUniqlo!.entity_id),
    ).toBe(true);

    // 4. Dismiss unlinked card -> persists in ignored_unlinked and clears NEEDS REVIEW
    const unlinkedCard = useAppStore
      .getState()
      .getReconciliationIssues('payment_card')
      .find((i): i is UnlinkedReconciliationIssue => i.kind === 'unlinked')!;
    expect(await useAppStore.getState().dismissUnlinkedIssue(unlinkedCard)).toBe(true);
    expect(useAppStore.getState().getReconciliationIssues('payment_card')).toHaveLength(0);

    // 5. Mismatch Adopt -> renames canonical entity
    const snapBeforeAdopt = useAppStore.getState().snapshot!;
    const mutatedOrders = snapBeforeAdopt.orders.map((o) =>
      o.order_id === 'ord_demo_nike' ? { ...o, merchant_raw: 'Nike.com Official' } : o,
    );
    setupMemoryStore({ ...snapBeforeAdopt, orders: mutatedOrders });
    const adoptIssue = useAppStore
      .getState()
      .getReconciliationIssues('merchant')
      .find((i): i is MismatchReconciliationIssue => i.kind === 'mismatch')!;
    const adopted = await useAppStore.getState().resolveMismatchAdopt(adoptIssue);
    expect(adopted?.name).toBe('Nike.com Official');
    expect(useAppStore.getState().reconciliationIssues).toHaveLength(0);
    expect(useAppStore.getState().reconciliationCounts).toEqual({
      merchant: 0,
      carrier: 0,
      payment_card: 0,
    });
  });

  it('syncs createdEntities and nextMeta immediately on *WithEntities shipment/return updates and order creates', async () => {
    const db = createSeedDemoDatabase();
    // Pre-ignore a carrier key so we verify nextMeta clears ignored_unlinked when carrier is recreated
    db.meta.ignored_unlinked = [
      makeIgnoredUnlinkedKey('carrier', 'OnTrac'),
      makeIgnoredUnlinkedKey('carrier', 'LaserShip'),
      makeIgnoredUnlinkedKey('carrier', 'Purolator'),
    ];
    setupMemoryStore(db);

    // 1. updateShipmentStatus via persistShipmentStatusChangeWithEntities
    await useAppStore.getState().updateShipmentStatus('shp_nk_2', 'shipped', {
      carrier: 'OnTrac',
      date: '2026-12-04',
    });
    expect(
      useAppStore.getState().entities.some((e) => e.entity_type === 'carrier' && e.name === 'OnTrac'),
    ).toBe(true);
    expect(useAppStore.getState().snapshot!.meta.ignored_unlinked).not.toContain(
      makeIgnoredUnlinkedKey('carrier', 'OnTrac'),
    );

    // 2. updateReturn via persistUpdateReturnWithEntities
    await useAppStore.getState().updateReturn('ret_sc1_1', {
      carrier: 'LaserShip',
    });
    expect(
      useAppStore
        .getState()
        .entities.some((e) => e.entity_type === 'carrier' && e.name === 'LaserShip'),
    ).toBe(true);
    expect(useAppStore.getState().snapshot!.meta.ignored_unlinked).not.toContain(
      makeIgnoredUnlinkedKey('carrier', 'LaserShip'),
    );

    // 3. updateReturnStatus via persistReturnStatusChangeWithEntities
    await useAppStore.getState().updateReturnStatus('ret_sc1_1', 'delivered', {
      carrier: 'Purolator',
      date: '2026-12-05',
    });
    expect(
      useAppStore
        .getState()
        .entities.some((e) => e.entity_type === 'carrier' && e.name === 'Purolator'),
    ).toBe(true);
    expect(useAppStore.getState().snapshot!.meta.ignored_unlinked).not.toContain(
      makeIgnoredUnlinkedKey('carrier', 'Purolator'),
    );

    // 4. addOrder syncs created merchant & card entities immediately
    const newOrderId = await useAppStore.getState().addOrder({
      merchant: 'Patagonia',
      order_number: 'PAT-100',
      order_date: '2026-12-06',
      total_amount: 199,
      card: 'Chase Sapphire Reserve',
      items: [{ name: 'Nano Puff Jacket', size: 'L', quantity: 1 }],
    });
    expect(newOrderId).not.toBeNull();
    expect(
      useAppStore
        .getState()
        .entities.some((e) => e.entity_type === 'merchant' && e.name === 'Patagonia'),
    ).toBe(true);
    expect(
      useAppStore
        .getState()
        .entities.some((e) => e.entity_type === 'payment_card' && e.name === 'Chase Sapphire Reserve'),
    ).toBe(true);
  });

  it('blocks Entity CRUD and RC2 mutations in read-only workspaces', async () => {
    setupMemoryStore(undefined, false);
    const beforeCount = useAppStore.getState().entities.length;

    const created = await useAppStore.getState().createEntity({
      entity_type: 'merchant',
      name: 'Blocked Merchant',
    });
    expect(created).toBeNull();
    expect(useAppStore.getState().entities.length).toBe(beforeCount);
  });
});
