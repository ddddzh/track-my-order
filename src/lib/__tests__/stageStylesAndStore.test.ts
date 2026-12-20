import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetAppStoreForTests } from './testCleanupHelpers';
import type { DatabaseSnapshot } from '../../types/domain';
import { createSeedDemoDatabase } from '../demoData';
import { createMemoryWorkspaceDescriptor } from '../../services/workspaceService';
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

    for (const style of Object.values(STEPPER_STAGE_STYLES)) {
      expect(style.futureColor).toBe(hexToRgba(style.dotColor, 0.22));
      expect(style.tagBg).toMatch(/^#[0-9A-F]{6}$/i);
      expect(style.tagText).toMatch(/^#[0-9A-F]{6}$/i);
    }

    expect(STEPPER_STAGE_STYLES.return_dropoff_pending_return.tagBg).toBe('#F3E8FF');
    expect(STEPPER_STAGE_STYLES.return_dropoff_pending_return.tagText).toBe('#7E22CE');
    expect(STEPPER_STAGE_STYLES.return_processing_pending_refund.tagBg).toBe('#E0E7FF');
    expect(STEPPER_STAGE_STYLES.return_processing_pending_refund.tagText).toBe('#4338CA');

    expect(COMPLETED_OUTCOME_STYLES.keep_all).toEqual({ bg: '#DCFCE7', text: '#15803D' });
    expect(COMPLETED_OUTCOME_STYLES.in_store_return).toEqual({ bg: '#F3E8FF', text: '#7E22CE' });
  });

  it('matches exact C1 unit chip, B5-4 tactile button, S5a countdown, and A3 header tokens', () => {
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

    expect(S5A_COUNTDOWN_STYLES.plenty.hasCapsule).toBe(false);
    expect(S5A_COUNTDOWN_STYLES.plenty.bg).toBe('transparent');
    expect(S5A_COUNTDOWN_STYLES.urgent.hasCapsule).toBe(true);
    expect(S5A_COUNTDOWN_STYLES.expired.hasCapsule).toBe(true);

    expect(SECTION_HEADER_TYPOGRAPHY.color).toBe('#58585E');
    expect(SECTION_HEADER_PILL_STYLES.empty.bg).toBe('#F2F3F6');
  });
});

describe('useAppStore Schema 2.0 Entities CRUD, Delete Guard, *WithEntities sync & tab redirect', () => {
  beforeEach(() => {
    setupMemoryStore();
  });

  afterEach(() => {
    resetAppStoreForTests();
  });

  it('safely redirects legacy "refunds" tab to "inbox" while keeping other tabs intact', () => {
    useAppStore.getState().setActiveTab('orders');
    expect(useAppStore.getState().activeTab).toBe('orders');

    useAppStore.getState().setActiveTab('refunds');
    expect(useAppStore.getState().activeTab).toBe('inbox');

    useAppStore.getState().setActiveTab('settings');
    expect(useAppStore.getState().activeTab).toBe('settings');
  });

  it('wires full Entity CRUD (create structured merchant & card, updateEntity, merge, archive, restore, deleteEntity guard)', async () => {
    const store = useAppStore.getState();
    expect(store.getEntityCandidates('merchant').length).toBeGreaterThanOrEqual(3);

    // 1. Create merchant with default return window policy
    const createdMerchant = await store.createEntity({
      entity_type: 'merchant',
      name: 'REI Co-op',
      default_return_window_days: 365,
      default_return_window_anchor: 'order',
      notes: 'Co-op member 1-year return window',
    });
    expect(createdMerchant).not.toBeNull();
    expect(createdMerchant?.default_return_window_days).toBe(365);
    expect(createdMerchant?.default_return_window_anchor).toBe('order');

    // 2. Create structured payment_card (5 fields: issuer, product, last digits up to 5, holder, note)
    const createdCard = await useAppStore.getState().createEntity({
      entity_type: 'payment_card',
      card_issuer: 'Citi',
      card_product: 'Custom Cash',
      card_last_digits: '01003',
      card_holder: 'PPG',
      notes: '5% top category',
    });
    expect(createdCard?.name).toBe('PPG Citi Custom Cash 01003');
    expect(createdCard?.card_last_digits).toBe('01003');

    // 3. Update Nike merchant name & default policy -> propagates name to order WITHOUT altering order's existing saved return policy!
    const nikeEntity = useAppStore
      .getState()
      .getEntities('merchant')
      .find((e) => e.entity_id === 'ent_mer_demo_nike')!;
    const updatedNike = await useAppStore.getState().updateEntity(nikeEntity.entity_id, {
      name: 'Nike Official',
      default_return_window_days: 45,
      default_return_window_anchor: 'order',
    });
    expect(updatedNike?.name).toBe('Nike Official');
    const nikeOrder = useAppStore
      .getState()
      .snapshot!.orders.find((o) => o.order_id === 'ord_demo_nike')!;
    expect(nikeOrder.merchant).toBe('Nike Official');
    expect(nikeOrder.return_window_days).toBe(60); // Existing order's saved policy untouched!

    // 4. Archive & Restore
    const archived = await useAppStore.getState().archiveEntity(createdMerchant!.entity_id);
    expect(archived?.status).toBe('archived');
    const restored = await useAppStore.getState().restoreEntity(createdMerchant!.entity_id);
    expect(restored?.status).toBe('active');

    // 5. Delete guard: referenced entity CANNOT be deleted; unused card CAN be deleted
    const blockedDelete = await useAppStore.getState().deleteEntity(nikeEntity.entity_id);
    expect(blockedDelete).toBe(false);
    expect(useAppStore.getState().errorMessage).toContain('ENTITY_IN_USE');
    useAppStore.getState().clearError();

    const deletedCard = await useAppStore.getState().deleteEntity(createdCard!.entity_id);
    expect(deletedCard).toBe(true);
    expect(
      useAppStore.getState().entities.some((e) => e.entity_id === createdCard!.entity_id),
    ).toBe(false);

    // 6. Merge Nike Official into REI Co-op -> moves linked orders and deletes source
    const merged = await useAppStore
      .getState()
      .mergeEntities(nikeEntity.entity_id, createdMerchant!.entity_id);
    expect(merged).toBe(true);
    expect(
      useAppStore.getState().snapshot!.orders.find((o) => o.order_id === 'ord_demo_nike')!
        .merchant_id,
    ).toBe(createdMerchant!.entity_id);
  });

  it('syncs createdEntities on shipment/return carrier transitions and order creation while linking cards strictly by ID', async () => {
    const db = createSeedDemoDatabase();
    setupMemoryStore(db);

    await useAppStore.getState().updateShipmentStatus('shp_nk_2', 'shipped', {
      carrier: 'OnTrac',
      date: '2026-12-04',
    });
    expect(
      useAppStore.getState().entities.some((e) => e.entity_type === 'carrier' && e.name === 'OnTrac'),
    ).toBe(true);

    await useAppStore.getState().updateReturn('ret_sc1_1', {
      carrier: 'LaserShip',
    });
    expect(
      useAppStore
        .getState()
        .entities.some((e) => e.entity_type === 'carrier' && e.name === 'LaserShip'),
    ).toBe(true);

    await useAppStore.getState().updateReturnStatus('ret_sc1_1', 'delivered', {
      carrier: 'Purolator',
      date: '2026-12-05',
    });
    expect(
      useAppStore
        .getState()
        .entities.some((e) => e.entity_type === 'carrier' && e.name === 'Purolator'),
    ).toBe(true);

    const newOrderId = await useAppStore.getState().addOrder({
      merchant: 'Patagonia',
      order_number: 'PAT-100',
      order_date: '2026-12-06',
      total_amount: 199,
      payment_card_id: 'ent_crd_demo_ppg',
      items: [{ name: 'Nano Puff Jacket', size: 'L', quantity: 1 }],
    });
    expect(newOrderId).not.toBeNull();
    expect(
      useAppStore
        .getState()
        .entities.some((e) => e.entity_type === 'merchant' && e.name === 'Patagonia'),
    ).toBe(true);
    const patOrder = useAppStore
      .getState()
      .snapshot!.orders.find((o) => o.order_id === newOrderId)!;
    expect(patOrder.payment_card_id).toBe('ent_crd_demo_ppg');
    expect(patOrder.card).toBe('PPG Amex Platinum 1003');
  });

  it('blocks Entity CRUD mutations in read-only workspaces', async () => {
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
