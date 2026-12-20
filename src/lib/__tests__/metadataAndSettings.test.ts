import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const create = ((createState?: unknown) => {
    if (typeof createState !== 'function') {
      return (actual.create as (s?: unknown) => unknown)(createState);
    }
    const api = actual.createStore(createState as never);
    const patchedApi = { ...api, getServerState: api.getState };
    const useBoundStore = (selector?: (state: unknown) => unknown) =>
      actual.useStore(patchedApi as never, selector as never);
    return Object.assign(useBoundStore, api);
  }) as typeof actual.create;
  return { ...actual, create };
});

import type {
  DatabaseSnapshot,
  EntityCandidate,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  WorkspaceDescriptor,
} from '../../types/domain';
import { useI18nStore } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import {
  createDefaultMeta,
  formatPaymentCardDisplayName,
  getEntityCandidates,
  normalizeEntityName,
  sanitizeCardLastDigitsInput,
} from '../google/schema';
import { resolveEffectiveOrderReturnDefault } from '../returnWindow';
import {
  MetadataCombobox,
  applyManualCarrierChange,
  applyTrackingCarrierAutoDetect,
  computeInitialCarrierState,
  computeMetadataComboboxState,
  shouldCloseComboboxOnBlur,
} from '../../components/ui/MetadataCombobox';
import { OrderFormSheet } from '../../components/forms/OrderFormSheet';
import { ReturnFormSheet } from '../../components/forms/ReturnFormSheet';
import { ShipmentFormSheet } from '../../components/forms/ShipmentFormSheet';
import {
  getEntitiesManagerSessionState,
  getSettingsViewSessionState,
  resetEntitiesManagerSessionState,
  resetSettingsViewSessionState,
  setEntitiesManagerSessionState,
  setSettingsViewSessionState,
} from '../viewSessionState';
import { computeWorkspaceStats } from '../workspaceStats';
import { EntitiesManagerPanel } from '../../components/views/EntitiesManagerPanel';
import {
  buildEntityMutationFromDraft,
  createInitialEntityFormDraft,
  getEligibleMergeTargets,
  isEntityFormDraftValid,
} from '../../components/views/entities/entitiesManagerHelpers';
import { SettingsView } from '../../components/views/SettingsView';
import { AboutStatusPanel } from '../../components/views/settings/AboutStatusPanel';
import { AccountSyncPanel } from '../../components/views/settings/AccountSyncPanel';
import { DatabaseManagePanel } from '../../components/views/settings/DatabaseManagePanel';
import { SwitchDatabaseSheet } from '../../components/views/settings/SwitchDatabaseSheet';
import { StatsPanel } from '../../components/views/StatsPanel';
import { ConnectScreen } from '../../components/workspace/ConnectScreen';
import { DatabaseInspector } from '../../components/workspace/DatabaseInspector';
import { WorkspaceDeleteModal } from '../../components/workspace/WorkspaceActionModals';
import { WorkspaceInfoModal } from '../../components/workspace/WorkspaceInfoModal';

const REPO_ROOT = resolve(__dirname, '../../..');

// Matches Unicode emoji/pictograph glyphs (excludes standard monochrome UI symbols like ×, ·, ‹, ›, ←, ▸)
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function hasNestedNativeButton(html: string): boolean {
  let depth = 0;
  const tagRe = /<\/?button\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    const token = match[0];
    if (token.startsWith('</')) {
      depth = Math.max(0, depth - 1);
    } else {
      depth += 1;
      if (depth > 1) return true;
    }
  }
  return false;
}

function makeWorkspace(overrides: Partial<WorkspaceDescriptor> = {}): WorkspaceDescriptor {
  return {
    id: 'ws_comp6_test',
    name: 'Component 6 Test DB',
    mode: 'memory',
    canEdit: true,
    lastOpenedAt: '2026-12-12T08:00:00.000Z',
    ...overrides,
  };
}

function makeEntity(
  entity_id: string,
  entity_type: EntityRecord['entity_type'],
  name: string,
  status: EntityRecord['status'] = 'active',
  overrides: Partial<EntityRecord> = {},
): EntityRecord {
  return {
    entity_id,
    entity_type,
    name,
    normalized_name: normalizeEntityName(name),
    status,
    notes: '',
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
    default_return_window_days: null,
    default_return_window_anchor: '',
    card_issuer: '',
    card_product: '',
    card_last_digits: '',
    card_holder: '',
    ...overrides,
  };
}

function makeCandidate(
  entity_id: string,
  entity_type: EntityRecord['entity_type'],
  name: string,
  usageCount: number,
  status: EntityRecord['status'] = 'active',
  overrides: Partial<EntityCandidate> = {},
): EntityCandidate {
  const base = makeEntity(entity_id, entity_type, name, status);
  return {
    ...base,
    usageCount,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    order_id: 'ord_1',
    merchant: 'Nike',
    merchant_id: 'ent_mer_nike',
    title: '',
    order_number: 'ORD-1001',
    order_date: '2026-12-01',
    total_amount: 120,
    card: 'PPG Amex Platinum 1003',
    payment_card_id: 'ent_crd_amex',
    status_override: '',
    return_window_days: 30,
    return_window_anchor: 'delivery',
    return_deadline: '',
    attachments_folder_id: '',
    notes: '',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeItem(overrides: Partial<ItemRecord> = {}): ItemRecord {
  return {
    item_id: 'itm_1',
    order_id: 'ord_1',
    category: 'Apparel',
    name: 'Dri-FIT Tee',
    variant: 'Black',
    sku: 'NK-001',
    size: 'L',
    quantity: 1,
    unit_price: 60,
    image_url: '',
    shipment_id: 'shp_1',
    decision: 'undecided',
    return_id: '',
    notes: '',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeShipment(overrides: Partial<ShipmentRecord> = {}): ShipmentRecord {
  return {
    shipment_id: 'shp_1',
    order_id: 'ord_1',
    label: 'Parcel 1',
    carrier: 'UPS',
    carrier_id: 'ent_car_ups',
    tracking_number: '1Z999AA10123456784',
    tracking_url: '',
    status: 'delivered',
    ship_date: '2026-12-02',
    deliver_date: '2026-12-05',
    notes: '',
    updated_at: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

function makeReturn(overrides: Partial<ReturnRecord> = {}): ReturnRecord {
  return {
    return_id: 'ret_1',
    order_id: 'ord_1',
    return_method: 'mail',
    rma_number: 'RMA-101',
    carrier: 'UPS',
    carrier_id: 'ent_car_ups',
    tracking_number: '1Z999AA10123456784',
    tracking_url: '',
    status: 'requested',
    requested_date: '2026-12-06',
    packed_date: '',
    ship_date: '',
    deliver_date: '',
    completed_date: '',
    refunded_date: '',
    refund_amount: 60,
    notes: '',
    updated_at: '2026-12-06T00:00:00.000Z',
    ...overrides,
  };
}

function buildRichSnapshot(overrides: Partial<DatabaseSnapshot> = {}): DatabaseSnapshot {
  const entities: EntityRecord[] = [
    makeEntity('ent_mer_nike', 'merchant', 'Nike', 'active', {
      default_return_window_days: 60,
      default_return_window_anchor: 'order',
    }),
    makeEntity('ent_mer_amazon', 'merchant', 'Amazon', 'active'),
    makeEntity('ent_mer_lulu', 'merchant', 'Lululemon', 'active', {
      default_return_window_days: 0,
      default_return_window_anchor: '',
    }),
    makeEntity('ent_mer_zara', 'merchant', 'Zara', 'active'),
    makeEntity('ent_mer_old', 'merchant', 'OldShop', 'archived'),
    makeEntity('ent_car_ups', 'carrier', 'UPS', 'active'),
    makeEntity('ent_car_fedex', 'carrier', 'FedEx', 'active'),
    makeEntity('ent_car_usps', 'carrier', 'USPS', 'active'),
    makeEntity('ent_car_dhl', 'carrier', 'DHL', 'active'),
    makeEntity('ent_car_laser', 'carrier', 'LaserShip', 'archived'),
    makeEntity('ent_crd_amex', 'payment_card', 'PPG Amex Platinum 1003', 'active', {
      card_issuer: 'Amex',
      card_product: 'Platinum',
      card_last_digits: '1003',
      card_holder: 'PPG',
      notes: 'Schwab travel rewards',
    }),
    makeEntity('ent_crd_chase', 'payment_card', 'Chase Sapphire 4242', 'active', {
      card_issuer: 'Chase',
      card_product: 'Sapphire',
      card_last_digits: '4242',
    }),
    makeEntity('ent_crd_apple', 'payment_card', 'Apple Card 8899', 'active', {
      card_issuer: 'Apple',
      card_product: 'Card',
      card_last_digits: '8899',
    }),
    makeEntity('ent_crd_citi', 'payment_card', 'Citi Custom 07777', 'active', {
      card_issuer: 'Citi',
      card_product: 'Custom',
      card_last_digits: '07777',
    }),
    makeEntity('ent_crd_old', 'payment_card', 'Old Visa 0001', 'archived', {
      card_issuer: 'Visa',
      card_last_digits: '0001',
    }),
  ];

  // Usage counts: Nike (3), Amazon (2), Lululemon (1), Zara (0); Citi (0)
  const orders: OrderRecord[] = [
    makeOrder({
      order_id: 'ord_1',
      merchant: 'Nike',
      merchant_id: 'ent_mer_nike',
      total_amount: 100,
      card: 'PPG Amex Platinum 1003',
      payment_card_id: 'ent_crd_amex',
    }),
    makeOrder({
      order_id: 'ord_2',
      merchant: 'Nike',
      merchant_id: 'ent_mer_nike',
      total_amount: 150,
      card: 'PPG Amex Platinum 1003',
      payment_card_id: 'ent_crd_amex',
    }),
    makeOrder({
      order_id: 'ord_3',
      merchant: 'Nike',
      merchant_id: 'ent_mer_nike',
      total_amount: 80,
      card: 'Chase Sapphire 4242',
      payment_card_id: 'ent_crd_chase',
    }),
    makeOrder({
      order_id: 'ord_4',
      merchant: 'Amazon',
      merchant_id: 'ent_mer_amazon',
      total_amount: 200,
      card: 'Chase Sapphire 4242',
      payment_card_id: 'ent_crd_chase',
    }),
    makeOrder({
      order_id: 'ord_5',
      merchant: 'Amazon',
      merchant_id: 'ent_mer_amazon',
      total_amount: 50,
      card: 'Apple Card 8899',
      payment_card_id: 'ent_crd_apple',
    }),
    makeOrder({
      order_id: 'ord_6',
      merchant: 'Lululemon',
      merchant_id: 'ent_mer_lulu',
      total_amount: 90,
      card: 'PPG Amex Platinum 1003',
      payment_card_id: 'ent_crd_amex',
    }),
  ];

  const items: ItemRecord[] = [
    makeItem({ item_id: 'itm_1', order_id: 'ord_1', quantity: 2, decision: 'keep' }),
    makeItem({ item_id: 'itm_2', order_id: 'ord_2', quantity: 1, decision: 'return', return_id: 'ret_1' }),
  ];

  const shipments: ShipmentRecord[] = [
    makeShipment({ shipment_id: 'shp_1', order_id: 'ord_1', carrier: 'UPS', carrier_id: 'ent_car_ups' }),
    makeShipment({ shipment_id: 'shp_2', order_id: 'ord_2', carrier: 'UPS', carrier_id: 'ent_car_ups' }),
    makeShipment({
      shipment_id: 'shp_3',
      order_id: 'ord_3',
      carrier: 'FedEx',
      carrier_id: 'ent_car_fedex',
      tracking_number: '383162322307',
    }),
    makeShipment({
      shipment_id: 'shp_4',
      order_id: 'ord_4',
      carrier: 'USPS',
      carrier_id: 'ent_car_usps',
      tracking_number: '9400111899223344556677',
    }),
  ];

  const returns: ReturnRecord[] = [
    makeReturn({
      return_id: 'ret_1',
      order_id: 'ord_2',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      status: 'refunded',
      refund_amount: 50,
    }),
  ];

  return {
    meta: createDefaultMeta(),
    orders,
    items,
    shipments,
    returns,
    attachments: [],
    entities,
    schemaMigrationStatus: { status: 'ok' },
    ...overrides,
  };
}

function seedStore(
  snapshot: DatabaseSnapshot | null,
  workspace: WorkspaceDescriptor | null = makeWorkspace(),
) {
  useAppStore.setState({
    activeWorkspace: workspace,
    snapshot,
    entities: snapshot?.entities ?? [],
    busyMessage: null,
    errorMessage: null,
    toastMessage: null,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  useI18nStore.getState().setLocale('en');
  resetEntitiesManagerSessionState();
  resetSettingsViewSessionState();
  seedStore(null, null);
});

describe('CB2 MetadataCombobox', () => {
  it('sorts active candidates by usageCount descending, exposes strictly Top-3 quick-pick pills, and excludes archived entities', () => {
    const unsorted: EntityCandidate[] = [
      makeCandidate('e_zara', 'merchant', 'Zara', 1, 'active'),
      makeCandidate('e_old', 'merchant', 'OldShop', 99, 'archived'),
      makeCandidate('e_nike', 'merchant', 'Nike', 12, 'active'),
      makeCandidate('e_lulu', 'merchant', 'Lululemon', 4, 'active'),
      makeCandidate('e_amz', 'merchant', 'Amazon', 8, 'active'),
    ];

    const state = computeMetadataComboboxState(unsorted, '');
    expect(state.activeCandidates.map((c) => c.name)).toEqual([
      'Nike',
      'Amazon',
      'Lululemon',
      'Zara',
    ]);
    expect(state.topQuickPicks.map((c) => c.name)).toEqual(['Nike', 'Amazon', 'Lululemon']);
    expect(state.archivedCandidates.map((c) => c.name)).toEqual(['OldShop']);
    expect(state.canStageCreate).toBe(false);

    const html = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        label: 'Merchant *',
        value: 'Nike',
        entityId: 'e_nike',
        candidates: unsorted,
        defaultOpen: true,
        onChange: () => {},
      }),
    );

    expect(hasNestedNativeButton(html)).toBe(false);
    expect(EMOJI_RE.test(html)).toBe(false);
    expect(html).toContain('data-combobox-dropdown="true"');
    expect(html).toContain('data-combobox-selected-check="true"');
    expect(html).toContain('data-combobox-clear="true"');
    expect(html).toContain('Frequent:');

    // Dropdown options appear in usage-descending order and omit archived OldShop
    const nikeIdx = html.indexOf('data-combobox-option="e_nike"');
    const amzIdx = html.indexOf('data-combobox-option="e_amz"');
    const luluIdx = html.indexOf('data-combobox-option="e_lulu"');
    const zaraIdx = html.indexOf('data-combobox-option="e_zara"');
    expect(nikeIdx).toBeGreaterThan(-1);
    expect(nikeIdx).toBeLessThan(amzIdx);
    expect(amzIdx).toBeLessThan(luluIdx);
    expect(luluIdx).toBeLessThan(zaraIdx);
    expect(html).not.toContain('data-combobox-option="e_old"');

    // Strictly Top-3 quick-pick pills (Zara and archived OldShop excluded)
    const quickPickMatches = html.match(/data-combobox-quick-pick="/g) ?? [];
    expect(quickPickMatches).toHaveLength(3);
    expect(html).not.toContain('data-combobox-quick-pick="e_zara"');
    expect(html).not.toContain('data-combobox-quick-pick="e_old"');
  });

  it('offers staged + Create "<name>" ("Saved with form" / "随单保存") for new unarchived names without writing to Sheets', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);
    const candidates = getEntityCandidates(snap, 'merchant');

    const htmlEn = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        value: 'Uniqlo',
        entityId: '',
        candidates,
        defaultOpen: true,
        onChange: () => {},
      }),
    );

    expect(htmlEn).toContain('data-combobox-create-option="true"');
    expect(htmlEn).toContain('+ Create &quot;Uniqlo&quot;');
    expect(htmlEn).toContain('Saved with form');
    expect(htmlEn).toContain('data-combobox-staged-badge="true"');
    // Zero mutations to store entities before form submission
    expect(useAppStore.getState().entities.some((e) => e.name === 'Uniqlo')).toBe(false);

    useI18nStore.getState().setLocale('zh-CN');
    const htmlZh = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        value: 'Uniqlo',
        entityId: '',
        candidates,
        defaultOpen: true,
        onChange: () => {},
      }),
    );
    expect(htmlZh).toContain('常用：');
    expect(htmlZh).toContain('随单保存');
    expect(htmlZh).toContain('+ 新建「Uniqlo」');
  });

  it('supports strict select-only ID-matched mode (allowCreate={false}) for saved cards with multi-field search across issuer, product, last digits, holder, and notes', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);
    const cardCandidates = getEntityCandidates(snap, 'payment_card');

    // Unmatched typed text never stages + Create or New badge when allowCreate={false}
    const unmatchedState = computeMetadataComboboxState(cardCandidates, 'Unknown Card 9999', {
      filterByQuery: true,
      allowCreate: false,
    });
    expect(unmatchedState.canStageCreate).toBe(false);
    expect(unmatchedState.isStagedNew).toBe(false);
    expect(unmatchedState.filteredCandidates).toHaveLength(0);

    // Multi-field search matches across card_last_digits ('07777'), card_holder ('PPG'), and notes ('Schwab')
    expect(
      computeMetadataComboboxState(cardCandidates, '07777', {
        filterByQuery: true,
        allowCreate: false,
      }).filteredCandidates.map((c) => c.entity_id),
    ).toEqual(['ent_crd_citi']);

    expect(
      computeMetadataComboboxState(cardCandidates, 'ppg', {
        filterByQuery: true,
        allowCreate: false,
      }).filteredCandidates.map((c) => c.entity_id),
    ).toEqual(['ent_crd_amex']);

    expect(
      computeMetadataComboboxState(cardCandidates, 'schwab', {
        filterByQuery: true,
        allowCreate: false,
      }).filteredCandidates.map((c) => c.entity_id),
    ).toEqual(['ent_crd_amex']);

    const htmlSelectOnly = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'payment_card',
        allowCreate: false,
        value: 'Unknown Card',
        entityId: '',
        candidates: cardCandidates,
        defaultOpen: true,
        onChange: () => {},
      }),
    );
    expect(htmlSelectOnly).not.toContain('data-combobox-create-option="true"');
    expect(htmlSelectOnly).not.toContain('data-combobox-staged-badge="true"');
    expect(hasNestedNativeButton(htmlSelectOnly)).toBe(false);
  });

  it('blocks duplicate + Create when typed name matches an archived entity (case-insensitive) and shows calm amber hint', () => {
    const snap = buildRichSnapshot();
    const candidates = getEntityCandidates(snap, 'merchant');

    const state = computeMetadataComboboxState(candidates, '  oldshop  ');
    expect(state.exactArchivedMatch?.name).toBe('OldShop');
    expect(state.canStageCreate).toBe(false);
    expect(state.isStagedNew).toBe(false);

    const htmlOpen = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        value: 'OLDSHOP',
        entityId: '',
        candidates,
        defaultOpen: true,
        onChange: () => {},
      }),
    );
    expect(htmlOpen).not.toContain('data-combobox-create-option="true"');
    expect(htmlOpen).toContain('data-combobox-archived-hint="true"');
    expect(htmlOpen).toContain('data-combobox-archived-mode="typed"');
    expect(htmlOpen).toContain('OldShop');
    expect(htmlOpen).toContain('links to the existing archived record without creating a duplicate');

    const htmlClosed = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        value: 'oldshop',
        entityId: '',
        candidates,
        defaultOpen: false,
        onChange: () => {},
      }),
    );
    expect(htmlClosed).toContain('data-combobox-archived-inline="true"');

    // Editing an already-linked archived entity suppresses misleading inline warning and uses neutral copy
    const htmlLinkedClosed = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        value: 'OldShop',
        entityId: 'ent_mer_old',
        candidates,
        defaultOpen: false,
        onChange: () => {},
      }),
    );
    expect(htmlLinkedClosed).not.toContain('data-combobox-archived-inline="true"');
    expect(htmlLinkedClosed).toContain('data-combobox-archived-linked-badge="true"');

    const htmlLinkedOpen = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        value: 'OldShop',
        entityId: 'ent_mer_old',
        candidates,
        defaultOpen: true,
        onChange: () => {},
      }),
    );
    expect(htmlLinkedOpen).toContain('data-combobox-archived-mode="linked"');
    expect(htmlLinkedOpen).toContain('saving keeps this link');
  });

  it('promotes exact active match to index 0 when filtering so Enter selects exact match ahead of higher-usage prefix matches (F1)', () => {
    const carrierCandidates: EntityCandidate[] = [
      makeCandidate('ent_car_ups_sp', 'carrier', 'UPS SurePost', 25),
      makeCandidate('ent_car_ups', 'carrier', 'UPS', 3),
    ];

    const filteredState = computeMetadataComboboxState(carrierCandidates, 'UPS', {
      filterByQuery: true,
    });
    expect(filteredState.exactActiveMatch?.entity_id).toBe('ent_car_ups');
    expect(filteredState.filteredCandidates.map((c) => c.name)).toEqual(['UPS', 'UPS SurePost']);

    const merchantCandidates: EntityCandidate[] = [
      makeCandidate('ent_mer_nike_outlet', 'merchant', 'Nike Outlet', 18),
      makeCandidate('ent_mer_nike', 'merchant', 'Nike', 4),
    ];
    const nikeFiltered = computeMetadataComboboxState(merchantCandidates, 'nike', {
      filterByQuery: true,
    });
    expect(nikeFiltered.filteredCandidates[0]?.entity_id).toBe('ent_mer_nike');
    expect(nikeFiltered.filteredCandidates[1]?.entity_id).toBe('ent_mer_nike_outlet');

    // Without active typing filter, browsing preserves pure usage-descending order
    const browsingState = computeMetadataComboboxState(carrierCandidates, 'UPS', {
      filterByQuery: false,
    });
    expect(browsingState.filteredCandidates.map((c) => c.name)).toEqual(['UPS SurePost', 'UPS']);
  });

  it('renders read-only locked state with monochrome Lock SVG when workspace is read-only or disabled', () => {
    const snap = buildRichSnapshot();
    seedStore(snap, makeWorkspace({ canEdit: false }));

    const html = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'payment_card',
        allowCreate: false,
        value: 'PPG Amex Platinum 1003',
        entityId: 'ent_crd_amex',
        defaultOpen: true,
        onChange: () => {},
      }),
    );

    expect(html).toContain('data-combobox-locked="true"');
    expect(html).toContain('data-combobox-lock-icon="true"');
    expect(html).toContain('data-combobox-locked-label="true"');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('data-combobox-dropdown="true"');
    expect(html).not.toContain('data-combobox-clear="true"');
    expect(html).not.toContain('data-combobox-quick-picks="true"');
    expect(hasNestedNativeButton(html)).toBe(false);
  });

  it('excludes all role="option" buttons from sequential Tab order (tabindex="-1") and closes on input blur to Clear, Quick-Picks, or outside fields (F2)', () => {
    const snap = buildRichSnapshot();
    const candidates = getEntityCandidates(snap, 'merchant');

    const htmlCandidates = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        value: 'Nike',
        entityId: 'ent_mer_nike',
        candidates,
        defaultOpen: true,
        onChange: () => {},
      }),
    );
    const candidateOptionTags = htmlCandidates.match(/<button\b[^>]*role="option"[^>]*>/g) ?? [];
    expect(candidateOptionTags.length).toBeGreaterThanOrEqual(4);
    for (const tag of candidateOptionTags) {
      expect(tag).toContain('tabindex="-1"');
    }
    const toggleTag = htmlCandidates.match(/<button\b[^>]*data-combobox-toggle="true"[^>]*>/)?.[0];
    expect(toggleTag).toBeTruthy();
    expect(toggleTag).toContain('tabindex="-1"');

    const htmlCreate = renderToStaticMarkup(
      createElement(MetadataCombobox, {
        entityType: 'merchant',
        value: 'Nik',
        entityId: '',
        candidates,
        defaultOpen: true,
        onChange: () => {},
      }),
    );
    const createOptionTag = htmlCreate.match(
      /<button\b[^>]*data-combobox-create-option="true"[^>]*>/,
    )?.[0];
    expect(createOptionTag).toBeTruthy();
    expect(createOptionTag).toContain('role="option"');
    expect(createOptionTag).toContain('tabindex="-1"');

    interface MockDomNode {
      id: string;
      children: MockDomNode[];
      contains(other: MockDomNode | null): boolean;
    }
    const makeNode = (id: string, children: MockDomNode[] = []): MockDomNode => {
      const node: MockDomNode = {
        id,
        children,
        contains(other: MockDomNode | null): boolean {
          if (!other) return false;
          if (other === node) return true;
          return node.children.some((child) => child.contains(other));
        },
      };
      return node;
    };

    const inputNode = makeNode('input');
    const clearBtnNode = makeNode('clear-btn');
    const toggleIconNode = makeNode('toggle-icon');
    const toggleBtnNode = makeNode('toggle-btn', [toggleIconNode]);
    const optionNode = makeNode('option-0');
    const createOptionNode = makeNode('option-create');
    const listboxNode = makeNode('listbox', [optionNode, createOptionNode]);
    const quickPickNode = makeNode('quick-pick-0');
    const nextFieldNode = makeNode('next-field');

    const keepOpenTargets = [inputNode, listboxNode, toggleBtnNode];

    expect(shouldCloseComboboxOnBlur(clearBtnNode, keepOpenTargets)).toBe(true);
    expect(shouldCloseComboboxOnBlur(quickPickNode, keepOpenTargets)).toBe(true);
    expect(shouldCloseComboboxOnBlur(nextFieldNode, keepOpenTargets)).toBe(true);
    expect(shouldCloseComboboxOnBlur(null, keepOpenTargets)).toBe(true);

    expect(shouldCloseComboboxOnBlur(optionNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(createOptionNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(listboxNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(toggleBtnNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(toggleIconNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(inputNode, keepOpenTargets)).toBe(false);
  });
});

describe('Form Bugfixes, Merchant Return Policy Prefill/Reset & Canonical Entity Wiring', () => {
  it('OrderFormSheet renders strictly ONE Order Name input, Merchant & select-only Card comboboxes, merchant policy hint, and Reset button when order overrides merchant policy', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);

    const createHtml = renderToStaticMarkup(
      createElement(OrderFormSheet, { open: true, onClose: () => {} }),
    );
    expect(hasNestedNativeButton(createHtml)).toBe(false);
    expect(EMOJI_RE.test(createHtml)).toBe(false);
    expect(createHtml.match(/data-order-title-block="true"/g) ?? []).toHaveLength(1);
    expect(createHtml.match(/data-order-title-input="true"/g) ?? []).toHaveLength(1);
    expect(createHtml.match(/Order Name \(Auto-generated, editable\)/g) ?? []).toHaveLength(1);
    expect(createHtml).toContain('data-testid="order-merchant-combobox"');
    expect(createHtml).toContain('data-testid="order-card-combobox"');
    expect(createHtml).toContain('Search saved cards...');
    expect(createHtml).not.toContain('data-order-return-policy-reset="true"');

    // Editing ord_1 (linked to Nike whose default is 60d from 'order', while ord_1 has 30d from 'delivery')
    // exposes BOTH the merchant default policy pill and the small Reset button!
    const editOverriddenHtml = renderToStaticMarkup(
      createElement(OrderFormSheet, {
        open: true,
        editingOrder: snap.orders[0],
        onClose: () => {},
      }),
    );
    expect(editOverriddenHtml).toContain('data-order-merchant-policy-hint="true"');
    expect(editOverriddenHtml).toContain('Default for Nike');
    expect(editOverriddenHtml).toContain('data-order-return-policy-reset="true"');
    expect(hasNestedNativeButton(editOverriddenHtml)).toBe(false);

    // Editing an order linked to Lululemon (0d no-returns default) whose window is also 0d/empty
    // renders the calm no-return hint and hides Reset when values already match the merchant default
    const luluNoReturnOrder = makeOrder({
      order_id: 'ord_lulu_final_sale',
      merchant: 'Lululemon',
      merchant_id: 'ent_mer_lulu',
      return_window_days: null,
      return_window_anchor: '',
      return_deadline: '',
    });
    const editNoReturnHtml = renderToStaticMarkup(
      createElement(OrderFormSheet, {
        open: true,
        editingOrder: luluNoReturnOrder,
        onClose: () => {},
      }),
    );
    expect(editNoReturnHtml).toContain('data-order-no-return-hint="true"');
    expect(editNoReturnHtml).toContain('No return window (0 days)');
    expect(editNoReturnHtml).not.toContain('data-order-return-policy-reset="true"');

    // Verify resolveEffectiveOrderReturnDefault resolves custom, no-returns (0), and app default (null)
    const nike = snap.entities.find((e) => e.entity_id === 'ent_mer_nike')!;
    const lulu = snap.entities.find((e) => e.entity_id === 'ent_mer_lulu')!;
    const amazon = snap.entities.find((e) => e.entity_id === 'ent_mer_amazon')!;
    expect(resolveEffectiveOrderReturnDefault(nike)).toEqual({
      daysInput: '60',
      anchor: 'order',
      source: 'merchant_custom',
    });
    expect(resolveEffectiveOrderReturnDefault(lulu)).toEqual({
      daysInput: '',
      anchor: '',
      source: 'merchant_none',
    });
    expect(resolveEffectiveOrderReturnDefault(amazon)).toEqual({
      daysInput: '30',
      anchor: 'delivery',
      source: 'app_default',
    });
    expect(resolveEffectiveOrderReturnDefault(null)).toEqual({
      daysInput: '30',
      anchor: 'delivery',
      source: 'app_default',
    });
  });

  it('addOrder / updateOrder stage new merchants into Entities while strictly requiring payment_card_id for saved cards', async () => {
    const snap = buildRichSnapshot();
    seedStore(snap);

    // 1. Staged new merchant + valid linked saved card succeeds and synthesizes canonical card display name
    const createdId = await useAppStore.getState().addOrder({
      merchant: 'Patagonia',
      merchant_id: '',
      title: '',
      order_number: 'PAT-9001',
      order_date: '2026-12-10',
      total_amount: 199,
      card: 'stale label ignored',
      payment_card_id: 'ent_crd_citi',
      items: [{ name: 'Fleece Jacket', size: 'L', quantity: 1 }],
    });

    expect(createdId).toBeTruthy();
    const afterAdd = useAppStore.getState().snapshot!;
    const createdOrder = afterAdd.orders.find((o) => o.order_id === createdId)!;
    expect(createdOrder.merchant).toBe('Patagonia');
    expect(createdOrder.merchant_id).toMatch(/^ent_mer_/);
    expect(createdOrder.payment_card_id).toBe('ent_crd_citi');
    expect(createdOrder.card).toBe('Citi Custom 07777');
    expect(afterAdd.entities.some((e) => e.entity_id === createdOrder.merchant_id)).toBe(true);

    // 2. Passing unlinked free-text card without payment_card_id never value-matches or auto-creates a card;
    //    passing an unknown payment_card_id fails closed with ENTITY_NOT_FOUND
    const uncardedId = await useAppStore.getState().addOrder({
      merchant: 'Patagonia',
      merchant_id: createdOrder.merchant_id,
      order_number: 'PAT-9002',
      order_date: '2026-12-10',
      total_amount: 50,
      card: 'Citi Custom 07777',
      payment_card_id: '',
      items: [{ name: 'Cap', quantity: 1 }],
    });
    const uncardedOrder = useAppStore
      .getState()
      .snapshot!.orders.find((o) => o.order_id === uncardedId)!;
    expect(uncardedOrder.payment_card_id).toBe('');
    expect(uncardedOrder.card).toBe('');

    const rejectedId = await useAppStore.getState().addOrder({
      merchant: 'Patagonia',
      merchant_id: createdOrder.merchant_id,
      order_number: 'PAT-9003',
      order_date: '2026-12-10',
      total_amount: 50,
      payment_card_id: 'ent_crd_nonexistent',
      items: [{ name: 'Gloves', quantity: 1 }],
    });
    expect(rejectedId).toBeNull();
    expect(useAppStore.getState().errorMessage).toMatch(/ENTITY_NOT_FOUND/);

    // 3. Update order to another staged new merchant + clear payment card
    await useAppStore.getState().updateOrder(createdId!, {
      merchant: 'ArcTeryx',
      merchant_id: '',
      card: '',
      payment_card_id: '',
    });
    const afterUpdate = useAppStore.getState().snapshot!;
    const updatedOrder = afterUpdate.orders.find((o) => o.order_id === createdId)!;
    expect(updatedOrder.merchant).toBe('ArcTeryx');
    expect(updatedOrder.merchant_id).toMatch(/^ent_mer_/);
    expect(updatedOrder.card).toBe('');
    expect(updatedOrder.payment_card_id).toBe('');
  });

  it('ReturnFormSheet renders Return Carrier CB2 MetadataCombobox for Mail Return (and omits for In-Store) and ShipmentFormSheet wires Carrier CB2 combobox', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);
    const order = snap.orders[0];
    const orderItems = snap.items.filter((i) => i.order_id === order.order_id);

    const mailReturnHtml = renderToStaticMarkup(
      createElement(ReturnFormSheet, {
        open: true,
        onClose: () => {},
        order,
        orderItems,
      }),
    );
    expect(mailReturnHtml).toContain('data-return-carrier-field="true"');
    expect(mailReturnHtml).toContain('data-testid="return-carrier-combobox"');
    expect(mailReturnHtml).toContain('Return Carrier');
    expect(hasNestedNativeButton(mailReturnHtml)).toBe(false);
    expect(EMOJI_RE.test(mailReturnHtml)).toBe(false);

    const inStoreReturnHtml = renderToStaticMarkup(
      createElement(ReturnFormSheet, {
        open: true,
        onClose: () => {},
        order,
        orderItems,
        editingReturn: makeReturn({ return_method: 'in_store', carrier: '', carrier_id: '' }),
      }),
    );
    expect(inStoreReturnHtml).not.toContain('data-return-carrier-field="true"');

    const shipmentHtml = renderToStaticMarkup(
      createElement(ShipmentFormSheet, {
        open: true,
        onClose: () => {},
        orderId: order.order_id,
        orderItems,
        existingShipmentsCount: 1,
      }),
    );
    expect(shipmentHtml).toContain('data-shipment-carrier-field="true"');
    expect(shipmentHtml).toContain('data-testid="shipment-carrier-combobox"');
    expect(hasNestedNativeButton(shipmentHtml)).toBe(false);
    expect(EMOJI_RE.test(shipmentHtml)).toBe(false);
  });

  it('carrier auto-detect prefills active carrier entity ID when not manually overridden and respects manual override / clear reset', async () => {
    const snap = buildRichSnapshot();
    seedStore(snap);
    const carrierCandidates = getEntityCandidates(snap, 'carrier');

    let state = computeInitialCarrierState('', '', '', '');
    state = applyTrackingCarrierAutoDetect(state, '1Z999AA10123456784', '', carrierCandidates);
    expect(state).toEqual({
      carrier: 'UPS',
      carrierId: 'ent_car_ups',
      manuallyOverridden: false,
    });

    state = applyTrackingCarrierAutoDetect(state, '383162322307', '', carrierCandidates);
    expect(state).toEqual({
      carrier: 'FedEx',
      carrierId: 'ent_car_fedex',
      manuallyOverridden: false,
    });

    state = applyManualCarrierChange({ name: 'Custom Courier', entityId: '', isStagedNew: true });
    expect(state).toEqual({
      carrier: 'Custom Courier',
      carrierId: '',
      manuallyOverridden: true,
    });
    expect(
      applyTrackingCarrierAutoDetect(state, '1Z999AA10123456784', '', carrierCandidates),
    ).toEqual(state);

    const cleared = applyManualCarrierChange({ name: '', entityId: '', isStagedNew: false });
    expect(cleared).toEqual({ carrier: '', carrierId: '', manuallyOverridden: false });
    expect(
      applyTrackingCarrierAutoDetect(cleared, '9400111899223344556677', '', carrierCandidates),
    ).toEqual({
      carrier: 'USPS',
      carrierId: 'ent_car_usps',
      manuallyOverridden: false,
    });

    const editedCustom = computeInitialCarrierState(
      'OnTrac',
      'ent_car_ontrac',
      '1Z999AA10123456784',
      '',
    );
    expect(editedCustom.manuallyOverridden).toBe(true);

    await useAppStore.getState().createReturnForOrder(
      'ord_1',
      {
        return_method: 'mail',
        carrier: 'OnTrac Express',
        carrier_id: '',
        tracking_number: 'C12345678901234',
        status: 'requested',
      },
      [],
    );
    const afterRetReturns = useAppStore.getState().snapshot!.returns;
    const createdRet = afterRetReturns[afterRetReturns.length - 1]!;
    expect(createdRet.carrier).toBe('OnTrac Express');
    expect(createdRet.carrier_id).toMatch(/^ent_car_/);

    await useAppStore.getState().createShipmentForOrder(
      'ord_1',
      {
        carrier: 'UniUni',
        carrier_id: '',
        tracking_number: 'UU12345',
        status: 'shipped',
      },
      [],
    );
    const afterShpShipments = useAppStore.getState().snapshot!.shipments;
    const createdShp = afterShpShipments[afterShpShipments.length - 1]!;
    expect(createdShp.carrier).toBe('UniUni');
    expect(createdShp.carrier_id).toMatch(/^ent_car_/);
  });

  it('clearing carrier on updateShipment / updateReturn and switching mail->in_store clears carrier_id cleanly (F6a)', async () => {
    const base = buildRichSnapshot();
    const customShipment = makeShipment({
      shipment_id: 'shp_clear_test',
      order_id: 'ord_1',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: 'CUSTOM-TRACK-99',
    });
    const customReturn = makeReturn({
      return_id: 'ret_clear_test',
      order_id: 'ord_1',
      return_method: 'mail',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: 'CUSTOM-RET-99',
    });
    const mailToStoreReturn = makeReturn({
      return_id: 'ret_switch_method',
      order_id: 'ord_1',
      return_method: 'mail',
      carrier: 'FedEx',
      carrier_id: 'ent_car_fedex',
      tracking_number: '383162322307',
    });
    seedStore(
      buildRichSnapshot({
        shipments: [...base.shipments, customShipment],
        returns: [...base.returns, customReturn, mailToStoreReturn],
      }),
    );

    await useAppStore.getState().updateShipment('shp_clear_test', {
      carrier: '',
      carrier_id: '',
      tracking_number: 'CUSTOM-TRACK-99',
    });
    const updatedShp = useAppStore
      .getState()
      .snapshot!.shipments.find((s) => s.shipment_id === 'shp_clear_test')!;
    expect(updatedShp.carrier).toBe('');
    expect(updatedShp.carrier_id).toBe('');

    await useAppStore.getState().updateReturn('ret_clear_test', {
      return_method: 'mail',
      carrier: '',
      carrier_id: '',
      tracking_number: 'CUSTOM-RET-99',
    });
    const updatedRet = useAppStore
      .getState()
      .snapshot!.returns.find((r) => r.return_id === 'ret_clear_test')!;
    expect(updatedRet.carrier).toBe('');
    expect(updatedRet.carrier_id).toBe('');

    await useAppStore.getState().updateReturn('ret_switch_method', {
      return_method: 'in_store',
      carrier: '',
      carrier_id: '',
      tracking_number: '',
      tracking_url: '',
      status: 'pending',
    });
    const switchedRet = useAppStore
      .getState()
      .snapshot!.returns.find((r) => r.return_id === 'ret_switch_method')!;
    expect(switchedRet.return_method).toBe('in_store');
    expect(switchedRet.carrier).toBe('');
    expect(switchedRet.carrier_id).toBe('');
    expect(switchedRet.tracking_number).toBe('');
  });

  it('Edit Order round-trip on an order linked to an archived merchant & archived card preserves their entity IDs (F6b)', async () => {
    const base = buildRichSnapshot();
    const archivedOrder = makeOrder({
      order_id: 'ord_archived_links',
      merchant: 'OldShop',
      merchant_id: 'ent_mer_old',
      card: 'Old Visa 0001',
      payment_card_id: 'ent_crd_old',
      notes: 'before edit',
    });
    const snap = buildRichSnapshot({ orders: [...base.orders, archivedOrder] });
    seedStore(snap);

    const editHtml = renderToStaticMarkup(
      createElement(OrderFormSheet, {
        open: true,
        editingOrder: archivedOrder,
        onClose: () => {},
      }),
    );
    expect(editHtml).toContain('OldShop');
    expect(editHtml).toContain('Old Visa 0001');
    expect(editHtml).not.toContain('data-combobox-archived-inline="true"');

    await useAppStore.getState().updateOrder('ord_archived_links', {
      merchant: 'OldShop',
      merchant_id: 'ent_mer_old',
      card: 'Old Visa 0001',
      payment_card_id: 'ent_crd_old',
      notes: 'after edit',
    });

    const saved = useAppStore
      .getState()
      .snapshot!.orders.find((o) => o.order_id === 'ord_archived_links')!;
    expect(saved.merchant).toBe('OldShop');
    expect(saved.merchant_id).toBe('ent_mer_old');
    expect(saved.card).toBe('Old Visa 0001');
    expect(saved.payment_card_id).toBe('ent_crd_old');
    expect(saved.notes).toBe('after edit');
  });
});

describe('SettingsView, ConnectScreen & EntitiesManagerPanel (Schema v2.0 Structured Catalog)', () => {
  it('removes Google Cloud Client ID / API Key settings and 5-step setup checklist from SettingsView & ConnectScreen, and fails closed when env credentials are unset', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);

    const settingsHtml = renderToStaticMarkup(createElement(SettingsView));
    expect(hasNestedNativeButton(settingsHtml)).toBe(false);
    expect(EMOJI_RE.test(settingsHtml)).toBe(false);
    expect(settingsHtml).toContain('data-settings-switch-db="true"');
    expect(settingsHtml).toContain('data-settings-db-manage-entry="true"');
    expect(settingsHtml).toContain('data-settings-stats-entry="true"');
    expect(settingsHtml).toContain('data-settings-cards-entry="true"');
    expect(settingsHtml).toContain('data-settings-merchants-entry="true"');
    expect(settingsHtml).toContain('data-settings-carriers-entry="true"');
    expect(settingsHtml).not.toContain('Google Cloud Client ID');
    expect(settingsHtml).not.toContain('5-step setup checklist');
    expect(settingsHtml).not.toContain('data-settings-reconcile-badge');

    // DatabaseInspector previews all 7 core tabs in read-only mode (no Write Smoke Test!)
    const inspectorHtml = renderToStaticMarkup(createElement(DatabaseInspector));
    expect(inspectorHtml).toContain('Entities');
    expect(inspectorHtml).toContain('_Meta');
    expect(inspectorHtml).not.toContain('Write Smoke Test');
    expect(hasNestedNativeButton(inspectorHtml)).toBe(false);

    // ConnectScreen when env credentials are missing shows serviceAuthUnavailable and no API config button
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    vi.stubEnv('VITE_GOOGLE_API_KEY', '');
    useAppStore.setState({ isAuthenticated: false, activeWorkspace: null });
    const unconfiguredConnectHtml = renderToStaticMarkup(createElement(ConnectScreen));
    expect(unconfiguredConnectHtml).toContain(
      'Google Cloud service credentials are not configured in this build.',
    );
    expect(unconfiguredConnectHtml).not.toContain('Client ID');
    expect(unconfiguredConnectHtml).not.toContain('API Key');
    expect(hasNestedNativeButton(unconfiguredConnectHtml)).toBe(false);
  });

  it('renders EMD1 desktop inline actions (edit, merge, archive, delete), metadata badges, usage-0 delete guard, and EMM1 mobile action sheet', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);

    const merchantHtml = renderToStaticMarkup(createElement(EntitiesManagerPanel));
    expect(hasNestedNativeButton(merchantHtml)).toBe(false);
    expect(EMOJI_RE.test(merchantHtml)).toBe(false);

    // + Add B5-4 blue button + 3 category tabs
    expect(merchantHtml).toContain('data-b54-button="true"');
    expect(merchantHtml).toContain('+ Add');
    expect(merchantHtml).toContain('data-entity-tab="merchant"');
    expect(merchantHtml).toContain('data-entity-tab="carrier"');
    expect(merchantHtml).toContain('data-entity-tab="payment_card"');

    // Structured merchant policy badges: Nike -> "60d · Order", Lululemon -> "No returns"
    expect(merchantHtml).toContain('data-entity-policy-badge="custom"');
    expect(merchantHtml).toContain('60d · Order');
    expect(merchantHtml).toContain('data-entity-policy-badge="none"');
    expect(merchantHtml).toContain('No returns');

    // EMD1 desktop actions: edit, merge, archive, delete
    expect(merchantHtml).toContain('data-emd1-desktop-row="true" class="hidden md:flex');
    expect(merchantHtml).toContain('data-emd1-action="edit"');
    expect(merchantHtml).toContain('data-emd1-action="merge"');
    expect(merchantHtml).toContain('data-emd1-action="archive"');
    expect(merchantHtml).toContain('data-emd1-action="delete"');

    // Delete button is disabled for Nike (usageCount = 3) and enabled for Zara (usageCount = 0)
    const nikeDeleteBtn = merchantHtml.match(
      /<button\b[^>]*aria-label="Delete Nike"[^>]*>/,
    )?.[0];
    const zaraDeleteBtn = merchantHtml.match(
      /<button\b[^>]*aria-label="Delete Zara"[^>]*>/,
    )?.[0];
    expect(nikeDeleteBtn).toContain('disabled=""');
    expect(zaraDeleteBtn).toBeTruthy();
    expect(zaraDeleteBtn).not.toContain('disabled=""');

    // Cards tab renders clean primary [Issuer Product] title + structured digits & holder badges without duplication
    const cardsHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, { initialCategory: 'payment_card' }),
    );
    expect(cardsHtml).toContain('Amex Platinum');
    expect(cardsHtml).not.toContain('>PPG Amex Platinum 1003<');
    expect(cardsHtml).toContain('data-entity-card-digits-badge="true"');
    expect(cardsHtml).toContain('•••• 1003');
    expect(cardsHtml).toContain('•••• 07777');
    expect(cardsHtml).toContain('data-entity-card-holder-badge="true"');
    expect(cardsHtml).toContain('PPG');
    expect(cardsHtml).toContain('Schwab travel rewards');

    // Expanded Archived (1) shows Restore, direct Merge, and Delete buttons
    const expandedHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, { initialArchivedExpanded: true }),
    );
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('data-archived-entities-list="true"');
    expect(expandedHtml).toContain('OldShop');
    expect(expandedHtml).toContain('data-entity-restore-btn="ent_mer_old"');
    expect(expandedHtml).toContain('data-archived-merge-btn="ent_mer_old"');

    // EMM1 mobile action sheet renders edit, merge, archive, delete (with in-use hint for Nike)
    const mobileSheetHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, { initialMobileActionEntityId: 'ent_mer_nike' }),
    );
    expect(mobileSheetHtml).toContain('data-emm1-action-sheet="true"');
    expect(mobileSheetHtml).toContain('data-emm1-sheet-action="edit"');
    expect(mobileSheetHtml).toContain('data-emm1-sheet-action="merge"');
    expect(mobileSheetHtml).toContain('data-emm1-sheet-action="archive"');
    expect(mobileSheetHtml).toContain('data-emm1-sheet-action="delete"');
    expect(mobileSheetHtml).toContain('Referenced by 3 records — archive or merge instead');
    expect(hasNestedNativeButton(mobileSheetHtml)).toBe(false);
  });

  it('renders structured Merchant Policy & 5-field Payment Card Add/Edit modals, Merge modal, and Delete modal cleanly', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);
    const nike = snap.entities.find((e) => e.entity_id === 'ent_mer_nike')!;
    const zara = snap.entities.find((e) => e.entity_id === 'ent_mer_zara')!;
    const amex = snap.entities.find((e) => e.entity_id === 'ent_crd_amex')!;

    // Merge target exclusion helper excludes source & archived entities
    const targets = getEligibleMergeTargets(nike, getEntityCandidates(snap, 'merchant'));
    expect(targets.map((t) => t.entity_id)).toEqual([
      'ent_mer_amazon',
      'ent_mer_lulu',
      'ent_mer_zara',
    ]);

    // 1. Add Merchant modal + duplicate conflict banner
    const addMerchantHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'add', entityType: 'merchant' },
        initialNameInput: 'nike',
      }),
    );
    expect(addMerchantHtml).toContain('data-entity-modal="add"');
    expect(addMerchantHtml).toContain('data-merchant-policy-section="true"');
    expect(addMerchantHtml).toContain('data-merchant-policy-mode="default"');
    expect(addMerchantHtml).toContain('data-merchant-policy-mode="custom"');
    expect(addMerchantHtml).toContain('data-merchant-policy-mode="none"');
    expect(addMerchantHtml).toContain('data-entity-conflict-banner="true"');
    expect(addMerchantHtml).toContain('&quot;Nike&quot; already exists.');
    expect(hasNestedNativeButton(addMerchantHtml)).toBe(false);

    // 2. Edit Merchant modal pre-populates Custom 60d from Order + zh-CN duplicate check
    const editNikeHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'edit', entity: nike },
      }),
    );
    expect(editNikeHtml).toContain('data-entity-modal="edit"');
    expect(editNikeHtml).toContain('data-merchant-policy-days-input="true"');
    expect(editNikeHtml).toContain('value="60"');
    expect(editNikeHtml).toContain('data-merchant-policy-anchor="order"');
    expect(editNikeHtml).toContain('3 linked records');

    useI18nStore.getState().setLocale('zh-CN');
    const editConflictZhHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'edit', entity: nike },
        initialNameInput: 'Amazon',
      }),
    );
    expect(editConflictZhHtml).toContain('data-entity-conflict-banner="true"');
    expect(editConflictZhHtml).toContain('「Amazon」已存在。');
    useI18nStore.getState().setLocale('en');

    // 3. Edit Payment Card modal renders all 5 structured configuration fields + live synthesized display preview
    const editCardHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialCategory: 'payment_card',
        initialModal: { kind: 'edit', entity: amex },
      }),
    );
    expect(editCardHtml).toContain('data-card-config-section="true"');
    expect(editCardHtml).toContain('data-card-issuer-input="true"');
    expect(editCardHtml).toContain('data-card-product-input="true"');
    expect(editCardHtml).toContain('data-card-digits-input="true"');
    expect(editCardHtml).toContain('data-card-holder-input="true"');
    expect(editCardHtml).toContain('data-entity-notes-input="true"');
    expect(editCardHtml).toContain('data-card-display-preview="true"');
    expect(editCardHtml).toContain('PPG Amex Platinum 1003');
    expect(hasNestedNativeButton(editCardHtml)).toBe(false);

    // Pure draft helpers enforce digit-only up to 5 digits and issuer-or-product requirement
    expect(sanitizeCardLastDigitsInput('12a3-4567')).toBe('12345');
    expect(
      formatPaymentCardDisplayName({
        card_holder: 'PPG',
        card_issuer: 'Amex',
        card_product: 'Platinum',
        card_last_digits: '01003',
      }),
    ).toBe('PPG Amex Platinum 01003');

    const emptyCardDraft = createInitialEntityFormDraft({
      kind: 'add',
      entityType: 'payment_card',
    });
    expect(isEntityFormDraftValid('payment_card', emptyCardDraft)).toBe(false);
    expect(
      isEntityFormDraftValid('payment_card', {
        ...emptyCardDraft,
        cardLastDigits: '1003',
      }),
    ).toBe(false);
    const validCardDraft = {
      ...emptyCardDraft,
      cardIssuer: 'Amex',
      cardProduct: 'Platinum CS',
      cardLastDigits: '1002',
      cardHolder: '',
      notes: 'Charles Schwab',
    };
    expect(isEntityFormDraftValid('payment_card', validCardDraft)).toBe(true);
    expect(buildEntityMutationFromDraft('payment_card', validCardDraft)).toMatchObject({
      entity_type: 'payment_card',
      name: 'Amex Platinum CS 1002',
      card_issuer: 'Amex',
      card_product: 'Platinum CS',
      card_last_digits: '1002',
      card_holder: '',
      notes: 'Charles Schwab',
    });

    // 4. Merge modal & Delete modal (for 0-reference entity Zara)
    const mergeHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'merge', source: nike },
      }),
    );
    expect(mergeHtml).toContain('data-entity-modal="merge"');
    expect(mergeHtml).toContain('data-merge-target-option="ent_mer_amazon"');
    expect(mergeHtml).not.toContain('data-merge-target-option="ent_mer_nike"');
    expect(mergeHtml).not.toContain('data-merge-target-option="ent_mer_old"');

    const deleteHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'delete', entity: zara },
      }),
    );
    expect(deleteHtml).toContain('data-entity-modal="delete"');
    expect(deleteHtml).toContain('data-entity-delete-confirm="true"');
    expect(hasNestedNativeButton(deleteHtml)).toBe(false);
  });

  it('enforces read-only, read_only_legacy, header_validation_failed, and migration_failed lock protection', () => {
    const snapReadOnly = buildRichSnapshot();
    seedStore(snapReadOnly, makeWorkspace({ canEdit: false }));
    const roHtml = renderToStaticMarkup(createElement(EntitiesManagerPanel));
    expect(roHtml).toContain('data-entities-protection-banner="true"');
    expect(roHtml).toContain('Read-only database');
    expect(roHtml).toMatch(/<button[^>]*disabled=""[^>]*>\+ Add<\/button>/);

    const snapHeaderFailed = buildRichSnapshot({
      schemaMigrationStatus: {
        status: 'header_validation_failed',
        mismatches: [{ tab: 'Orders', reason: 'Column 1 mismatch' }],
      },
    });
    seedStore(snapHeaderFailed, makeWorkspace({ canEdit: true }));
    const failedHtml = renderToStaticMarkup(createElement(EntitiesManagerPanel));
    expect(failedHtml).toContain('data-protection-tone="amber"');
    expect(failedHtml).toContain('Schema upgrade skipped');
    expect(failedHtml).toContain('Orders: Column 1 mismatch');
    expect(failedHtml).toMatch(/<button[^>]*disabled=""[^>]*>\+ Add<\/button>/);

    const snapLegacy = buildRichSnapshot({
      schemaMigrationStatus: {
        status: 'read_only_legacy',
      },
    });
    seedStore(snapLegacy, makeWorkspace({ canEdit: false }));
    const legacyHtml = renderToStaticMarkup(createElement(EntitiesManagerPanel));
    expect(legacyHtml).toContain('Spreadsheet uses a legacy schema (&lt; 2.0) — opened in read-only mode.');
  });

  it('persists SettingsView subPage and EntitiesManagerPanel active category & archived toggle per workspace across tab switches', () => {
    const snap = buildRichSnapshot();
    seedStore(snap, makeWorkspace({ id: 'ws_alpha' }));

    setSettingsViewSessionState('ws_alpha', { subPage: 'entities' });
    setEntitiesManagerSessionState('ws_alpha', {
      activeCategory: 'carrier',
      archivedExpanded: { carrier: true },
    });

    const alphaHtml = renderToStaticMarkup(createElement(SettingsView));
    expect(alphaHtml).toContain('data-testid="entities-manager-panel"');
    expect(alphaHtml).toMatch(
      /data-entity-tab="carrier"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-entity-tab="carrier"/,
    );
    expect(alphaHtml).toContain('LaserShip');
    expect(getSettingsViewSessionState('ws_alpha')?.subPage).toBe('entities');
    expect(getEntitiesManagerSessionState('ws_alpha')?.activeCategory).toBe('carrier');

    seedStore(snap, makeWorkspace({ id: 'ws_beta' }));
    const betaHtml = renderToStaticMarkup(createElement(SettingsView));
    expect(betaHtml).toContain('data-settings-cards-entry="true"');
    expect(betaHtml).toContain('data-settings-merchants-entry="true"');
    expect(betaHtml).toContain('data-settings-carriers-entry="true"');
    expect(betaHtml).not.toContain('data-testid="entities-manager-panel"');
  });

  it('displays the current package.json app version in Settings Home & AboutStatusPanel for both en and zh-CN, and gates iOS PWA install guide strictly to uninstalled iOS browsers', () => {
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    const snap = buildRichSnapshot();
    seedStore(snap, makeWorkspace({ name: '2026-Orders' }));

    const enHtml = renderToStaticMarkup(createElement(SettingsView));
    expect(enHtml).toContain('data-settings-about-section="true"');
    expect(enHtml).toContain('data-settings-about-entry="true"');
    expect(enHtml).toContain('data-settings-app-version="true"');
    expect(enHtml).toContain('About &amp; System Status');
    expect(enHtml).toContain(`v${pkg.version}`);
    expect(EMOJI_RE.test(enHtml)).toBe(false);

    const aboutIosBrowserHtml = renderToStaticMarkup(
      createElement(AboutStatusPanel, {
        runtimeModeOverride: 'ios_browser',
        defaultDiagnosticsOpen: true,
      }),
    );
    expect(aboutIosBrowserHtml).toContain('App Version');
    expect(aboutIosBrowserHtml).toContain('Check Update');
    expect(aboutIosBrowserHtml).toContain(`v${pkg.version}`);
    expect(aboutIosBrowserHtml).toContain('data-about-ios-pwa-guide="true"');
    expect(aboutIosBrowserHtml).toContain('2026-Orders');
    expect(aboutIosBrowserHtml).toContain('data-about-diagnostics-body="true"');
    expect(aboutIosBrowserHtml).toContain('7/7 core tabs matched');
    expect(hasNestedNativeButton(aboutIosBrowserHtml)).toBe(false);

    const aboutIosPwaHtml = renderToStaticMarkup(
      createElement(AboutStatusPanel, { runtimeModeOverride: 'ios_pwa' }),
    );
    expect(aboutIosPwaHtml).not.toContain('data-about-ios-pwa-guide="true"');
    expect(aboutIosPwaHtml).toContain('iOS Home Screen Standalone PWA');

    const aboutDesktopHtml = renderToStaticMarkup(
      createElement(AboutStatusPanel, { runtimeModeOverride: 'desktop_browser' }),
    );
    expect(aboutDesktopHtml).not.toContain('data-about-ios-pwa-guide="true"');

    useI18nStore.getState().setLocale('zh-CN');
    const zhHtml = renderToStaticMarkup(createElement(SettingsView));
    expect(zhHtml).toContain('关于');
    expect(zhHtml).toContain('关于与系统状态');
    expect(zhHtml).toContain(`v${pkg.version}`);

    const zhAboutHtml = renderToStaticMarkup(
      createElement(AboutStatusPanel, { runtimeModeOverride: 'ios_browser' }),
    );
    expect(zhAboutHtml).toContain('应用版本');
    expect(zhAboutHtml).toContain('检查更新');
    expect(zhAboutHtml).toContain('添加到 iPhone 主屏幕');
  });

  it('supports dedicated single-category directories (cards, merchants with search & policy filters + default Unset on add, carriers with inbound/return breakdown & auto-detect tip)', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);

    // 1. New merchant draft defaults to policyMode: 'default' (Unset), NOT 30d custom!
    const newMerchantDraft = createInitialEntityFormDraft({
      kind: 'add',
      entityType: 'merchant',
    });
    expect(newMerchantDraft.policyMode).toBe('default');

    // 2. Dedicated Merchants view hides 3-tab switcher, renders search + 4 policy filters, and filters accurately
    const merchantsNoReturnHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        fixedCategory: 'merchant',
        initialMerchantPolicyFilter: 'none',
      }),
    );
    expect(merchantsNoReturnHtml).not.toContain('data-entities-category-tabs="true"');
    expect(merchantsNoReturnHtml).toContain('Merchants &amp; Return Policy');
    expect(merchantsNoReturnHtml).toContain('data-entity-search-input="true"');
    expect(merchantsNoReturnHtml).toContain('data-merchant-policy-filters="true"');
    expect(merchantsNoReturnHtml).toContain('Lululemon');
    expect(merchantsNoReturnHtml).not.toContain('data-entity-row="ent_mer_nike"');
    expect(hasNestedNativeButton(merchantsNoReturnHtml)).toBe(false);

    const merchantsSearchHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        fixedCategory: 'merchant',
        initialSearchQuery: 'zar',
      }),
    );
    expect(merchantsSearchHtml).toContain('data-entity-row="ent_mer_zara"');
    expect(merchantsSearchHtml).not.toContain('data-entity-row="ent_mer_nike"');
    expect(merchantsSearchHtml).toContain('data-entity-policy-badge="unset"');

    // 3. Dedicated Carriers view shows auto-detect tip + inbound/return parcel split
    const carriersHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, { fixedCategory: 'carrier' }),
    );
    expect(carriersHtml).not.toContain('data-entities-category-tabs="true"');
    expect(carriersHtml).toContain('Shipping Carriers');
    expect(carriersHtml).toContain('data-carrier-autodetect-tip="true"');
    expect(carriersHtml).toContain('2 inbound · 1 return');
    expect(carriersHtml).toContain('0 linked parcels (can be deleted)');
  });

  it('unifies read-only & schema-lock status across SettingsView, DatabaseManagePanel, and WorkspaceInfoModal, guards unsynced data on Switch DB & Trash, and resets sub-page on active Settings tab re-tap', () => {
    const legacySnap = buildRichSnapshot({
      schemaMigrationStatus: { status: 'read_only_legacy' },
    });
    const googleWs = makeWorkspace({
      id: 'ws_google_1',
      name: '2026-Orders',
      mode: 'google',
      canEdit: true,
      isOwner: true,
      isDedicatedRootFolder: true,
      rootFolderId: 'fld_root_1',
    });
    useAppStore.setState({
      activeWorkspace: googleWs,
      snapshot: legacySnap,
      entities: legacySnap.entities,
      discoveredWorkspaces: [],
      isAuthenticated: true,
      userProfile: { name: 'Ding', email: 'ding@gmail.com', picture: '' },
      staySignedIn: false,
      unsyncedCount: 3,
      syncState: 'pending_push',
      activeTab: 'settings',
    });

    // Consistent schema-lock read-only messaging across Settings Home, DatabaseManagePanel & WorkspaceInfoModal
    const l1Html = renderToStaticMarkup(createElement(SettingsView));
    expect(l1Html).toContain('Legacy Schema Protected · Read-only');
    expect(l1Html).toContain('3 pending');

    const dbManageHtml = renderToStaticMarkup(createElement(DatabaseManagePanel));
    expect(dbManageHtml).toContain('data-db-protection-banner="schema"');
    expect(dbManageHtml).toContain('Read-only (Legacy Schema Lock)');
    expect(dbManageHtml).toContain('data-db-table-counts="true"');
    expect(hasNestedNativeButton(dbManageHtml)).toBe(false);

    // Active cloud workspace is verified as cloud-synced even when discoveredWorkspaces is empty on cold boot
    const infoHtml = renderToStaticMarkup(
      createElement(WorkspaceInfoModal, { workspace: googleWs, onClose: () => {} }),
    );
    expect(infoHtml).toContain('Read-only (Legacy Schema Lock)');
    expect(infoHtml).toContain('Synced from Google Drive');

    // SwitchDatabaseSheet warns when staySignedIn is false and unsyncedCount > 0
    const switchSheetHtml = renderToStaticMarkup(
      createElement(SwitchDatabaseSheet, { open: true, onClose: () => {} }),
    );
    expect(switchSheetHtml).toContain('data-switch-unsynced-warning="true"');
    expect(switchSheetHtml).toContain('3 unsynced changes');
    expect(hasNestedNativeButton(switchSheetHtml)).toBe(false);

    // WorkspaceDeleteModal warns about unrecoverable unsynced local changes on Trash
    const trashModalHtml = renderToStaticMarkup(
      createElement(WorkspaceDeleteModal, {
        workspace: googleWs,
        mode: 'trash',
        onClose: () => {},
      }),
    );
    expect(trashModalHtml).toContain('data-trash-unsynced-warning="true"');
    expect(trashModalHtml).toContain('3 unsynced local changes');

    // AccountSyncPanel renders clean account profile, sync queue breakdown, and cache toggle
    const accountHtml = renderToStaticMarkup(createElement(AccountSyncPanel));
    expect(accountHtml).toContain('ding@gmail.com');
    expect(accountHtml).toContain('3 local changes pending push');
    expect(accountHtml).toContain('data-account-stay-signed-switch="true"');
    expect(hasNestedNativeButton(accountHtml)).toBe(false);

    // Re-tapping active 'settings' tab resets sub-page session state back to 'main'
    setSettingsViewSessionState('ws_google_1', { subPage: 'cards' });
    expect(getSettingsViewSessionState('ws_google_1')?.subPage).toBe('cards');
    const prevNonce = useAppStore.getState().settingsResetNonce;
    useAppStore.getState().setActiveTab('settings');
    expect(useAppStore.getState().settingsResetNonce).toBe(prevNonce + 1);
    expect(getSettingsViewSessionState('ws_google_1')).toBeUndefined();
  });
});

describe('StatsPanel Canonical Entity ID Aggregation', () => {
  it('aggregates per-card and per-merchant stats strictly by canonical entity ID (including distinct cards sharing the same label) and isolates missing/unlinked keys', () => {
    const entities: EntityRecord[] = [
      makeEntity('ent_mer_nike', 'merchant', 'Nike Official'),
      makeEntity('ent_crd_amex_1', 'payment_card', 'Chase Freedom', 'active', {
        card_issuer: 'Chase',
        card_product: 'Freedom',
      }),
      makeEntity('ent_crd_amex_2', 'payment_card', 'Chase Freedom', 'active', {
        card_issuer: 'Chase',
        card_product: 'Freedom',
      }),
    ];
    const orders: OrderRecord[] = [
      makeOrder({
        order_id: 'ord_a',
        merchant: 'nike.com',
        merchant_id: 'ent_mer_nike',
        card: 'Legacy Label 1',
        payment_card_id: 'ent_crd_amex_1',
        total_amount: 100,
      }),
      makeOrder({
        order_id: 'ord_b',
        merchant: 'NIKE STORE',
        merchant_id: 'ent_mer_nike',
        card: 'Legacy Label 2',
        payment_card_id: 'ent_crd_amex_1',
        total_amount: 200,
      }),
      // Distinct card ID sharing identical display name "Chase Freedom" stays in its own bucket!
      makeOrder({
        order_id: 'ord_c',
        merchant: 'Target',
        merchant_id: '',
        card: 'Chase Freedom',
        payment_card_id: 'ent_crd_amex_2',
        total_amount: 40,
      }),
      // Dangling non-blank card ID isolates into missing:<id>
      makeOrder({
        order_id: 'ord_d',
        merchant: '  target  ',
        merchant_id: '',
        card: 'Deleted Card 9999',
        payment_card_id: 'ent_crd_missing',
        total_amount: 60,
      }),
      makeOrder({
        order_id: 'ord_cancelled',
        merchant: 'Nike Official',
        merchant_id: 'ent_mer_nike',
        card: 'Chase Freedom',
        payment_card_id: 'ent_crd_amex_1',
        total_amount: 999,
        status_override: 'cancelled',
      }),
    ];

    const items: ItemRecord[] = [
      makeItem({ item_id: 'i1', order_id: 'ord_a', quantity: 2, decision: 'keep' }),
      makeItem({ item_id: 'i2', order_id: 'ord_b', quantity: 2, decision: 'return', return_id: 'r1' }),
      makeItem({ item_id: 'i3', order_id: 'ord_c', quantity: 1, decision: 'keep' }),
    ];

    const returns: ReturnRecord[] = [
      makeReturn({ return_id: 'r1', order_id: 'ord_b', status: 'refunded', refund_amount: 75 }),
      makeReturn({ return_id: 'r2', order_id: 'ord_a', status: 'shipped', refund_amount: null }),
    ];

    const snap = buildRichSnapshot({ entities, orders, items, returns, shipments: [] });
    const summary = computeWorkspaceStats(snap, {
      unknownCard: 'No card specified',
      unknownMerchant: 'Unnamed Merchant',
    });

    expect(summary.orderCount).toBe(4);
    expect(summary.settledOrderCount).toBe(2);
    expect(summary.activeOrderCount).toBe(2);
    expect(summary.grossSpend).toBe(400);
    expect(summary.refundedTotal).toBe(75);
    expect(summary.finalSpend).toBe(165);
    expect(summary.pendingSpend).toBe(160);
    expect(summary.netSpend).toBe(325);
    expect(summary.netSpend).toBe(summary.finalSpend + summary.pendingSpend);

    expect(summary.merchants).toHaveLength(2);
    expect(summary.merchants[0]).toMatchObject({
      groupKey: 'entity:ent_mer_nike',
      merchant: 'Nike Official',
      orders: 2,
      spend: 300,
      netSpend: 225,
      finalSpend: 125,
      pendingSpend: 100,
      units: 4,
      returnedUnits: 2,
      returnRatePct: 50,
    });
    expect(summary.merchants[1]).toMatchObject({
      groupKey: 'unlinked:target',
      orders: 2,
      spend: 100,
      netSpend: 100,
      finalSpend: 40,
      pendingSpend: 60,
      units: 1,
    });

    expect(summary.cards).toHaveLength(3);
    expect(summary.cards[0]).toMatchObject({
      groupKey: 'entity:ent_crd_amex_1',
      card: 'Chase Freedom',
      orders: 2,
      spend: 300,
      refunded: 75,
      netSpend: 225,
      finalSpend: 125,
      pendingSpend: 100,
      pendingReturns: 1,
    });
    expect(summary.cards[1]).toMatchObject({
      groupKey: 'missing:ent_crd_missing',
      card: 'Deleted Card 9999',
      orders: 1,
      spend: 60,
      netSpend: 60,
    });
    expect(summary.cards[2]).toMatchObject({
      groupKey: 'entity:ent_crd_amex_2',
      card: 'Chase Freedom',
      orders: 1,
      spend: 40,
      netSpend: 40,
    });

    seedStore(snap);
    const html = renderToStaticMarkup(
      createElement(StatsPanel, { referenceDate: '2026-12-15', initialPeriod: 'year' }),
    );
    expect(html).toContain('data-stats-card-key="entity:ent_crd_amex_1"');
    expect(html).toContain('data-stats-card-key="entity:ent_crd_amex_2"');
    expect(html).toContain('data-stats-card-key="missing:ent_crd_missing"');
    expect(html).toContain('data-stats-merchant-key="entity:ent_mer_nike"');
    expect(html).toContain('50% returned');
    expect(html).not.toContain('Legacy Label 1');
    expect(hasNestedNativeButton(html)).toBe(false);
    expect(EMOJI_RE.test(html)).toBe(false);
    expect(html).not.toContain('Kept');
  });

  it('enforces month/year/all time slicing by order_date, excludes derived all-items-cancelled orders, includes archived orders in finalSpend, and flags blank settled refunds', () => {
    const orders: OrderRecord[] = [
      makeOrder({
        order_id: 'ord_nov_archived',
        order_date: '2026-11-20',
        total_amount: 150,
        status_override: 'archived',
      }),
      makeOrder({
        order_id: 'ord_dec_active',
        order_date: '2026-12-08',
        total_amount: 200,
      }),
      makeOrder({
        order_id: 'ord_dec_all_items_cancelled',
        order_date: '2026-12-09',
        total_amount: 500,
      }),
      makeOrder({
        order_id: 'ord_undated',
        order_date: '',
        total_amount: 80,
      }),
    ];
    const items: ItemRecord[] = [
      makeItem({ item_id: 'it_dec_1', order_id: 'ord_dec_active', quantity: 2, decision: 'undecided' }),
      makeItem({
        item_id: 'it_canc_1',
        order_id: 'ord_dec_all_items_cancelled',
        quantity: 3,
        decision: 'cancelled',
      }),
      makeItem({ item_id: 'it_und_1', order_id: 'ord_undated', quantity: 1, decision: 'keep' }),
    ];
    const returns: ReturnRecord[] = [
      makeReturn({
        return_id: 'ret_blank_settled',
        order_id: 'ord_nov_archived',
        status: 'refunded',
        refund_amount: null,
      }),
    ];
    const snap = buildRichSnapshot({ orders, items, returns, shipments: [] });

    const monthStats = computeWorkspaceStats(snap, {
      unknownCard: 'Unknown Card',
      unknownMerchant: 'Unknown Merchant',
      period: 'month',
      referenceDate: '2026-12-19',
    });
    // Only ord_dec_active matches 2026-12 (ord_dec_all_items_cancelled is derived cancelled and excluded!)
    expect(monthStats.orderCount).toBe(1);
    expect(monthStats.grossSpend).toBe(200);
    expect(monthStats.finalSpend).toBe(0);
    expect(monthStats.pendingSpend).toBe(200);
    expect(monthStats.netSpend).toBe(200);

    const yearStats = computeWorkspaceStats(snap, {
      unknownCard: 'Unknown Card',
      unknownMerchant: 'Unknown Merchant',
      period: 'year',
      referenceDate: '2026-12-19',
    });
    // Includes ord_nov_archived (150 final) + ord_dec_active (200 pending); excludes undated & derived cancelled
    expect(yearStats.orderCount).toBe(2);
    expect(yearStats.settledOrderCount).toBe(1);
    expect(yearStats.activeOrderCount).toBe(1);
    expect(yearStats.finalSpend).toBe(150);
    expect(yearStats.pendingSpend).toBe(200);
    expect(yearStats.netSpend).toBe(350);
    expect(yearStats.blankSettledRefundCount).toBe(1);

    const allStats = computeWorkspaceStats(snap, {
      unknownCard: 'Unknown Card',
      unknownMerchant: 'Unknown Merchant',
      period: 'all',
      referenceDate: '2026-12-19',
    });
    // Also includes ord_undated (80 final)
    expect(allStats.orderCount).toBe(3);
    expect(allStats.finalSpend).toBe(230);
    expect(allStats.pendingSpend).toBe(200);
    expect(allStats.netSpend).toBe(430);

    seedStore(snap);
    const yearHtml = renderToStaticMarkup(
      createElement(StatsPanel, { initialPeriod: 'year', referenceDate: '2026-12-19' }),
    );
    expect(yearHtml).toContain('data-stats-blank-refund-notice="true"');

    const emptyMonthHtml = renderToStaticMarkup(
      createElement(StatsPanel, { initialPeriod: 'month', referenceDate: '2026-05-01' }),
    );
    expect(emptyMonthHtml).toContain('data-stats-empty-period="true"');
  });
});

describe('UI Source-Level Guardrails', () => {
  const GUARDED_UI_FILES = [
    'src/components/ui/MetadataCombobox.tsx',
    'src/components/forms/OrderFormSheet.tsx',
    'src/components/forms/order/OrderBasicAndPolicySections.tsx',
    'src/components/forms/ReturnFormSheet.tsx',
    'src/components/forms/ShipmentFormSheet.tsx',
    'src/components/views/EntitiesManagerPanel.tsx',
    'src/components/views/entities/EntityCatalogSections.tsx',
    'src/components/views/entities/EntityDirectoryControls.tsx',
    'src/components/views/entities/EntityMetadataBadges.tsx',
    'src/components/views/entities/EntityFormModal.tsx',
    'src/components/views/entities/EntityActionModals.tsx',
    'src/components/views/entities/EntityMergeAndMobileSheets.tsx',
    'src/components/views/SettingsView.tsx',
    'src/components/views/settings/SettingsHomeSections.tsx',
    'src/components/views/settings/SwitchDatabaseSheet.tsx',
    'src/components/views/settings/SwitchDatabaseSheetParts.tsx',
    'src/components/views/settings/DatabaseManagePanel.tsx',
    'src/components/views/settings/AccountSyncPanel.tsx',
    'src/components/views/settings/AboutStatusPanel.tsx',
    'src/components/views/StatsPanel.tsx',
    'src/components/workspace/ConnectScreen.tsx',
    'src/components/workspace/ShareWorkspaceModal.tsx',
    'src/components/workspace/WorkspaceActionModals.tsx',
    'src/components/workspace/WorkspaceInfoModal.tsx',
    'src/components/workspace/connect/ConnectAuthSection.tsx',
  ];

  it('contains zero emojis and zero "Kept" UI copy across all guarded UI files', () => {
    for (const relPath of GUARDED_UI_FILES) {
      const content = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
      expect(EMOJI_RE.test(content), `Found emoji in ${relPath}`).toBe(false);
      expect(/\bKept\b/.test(content), `Found forbidden "Kept" copy in ${relPath}`).toBe(false);
    }
  });
});
