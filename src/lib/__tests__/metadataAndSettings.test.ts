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
  MismatchReconciliationIssue,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  UnlinkedReconciliationIssue,
  WorkspaceDescriptor,
} from '../../types/domain';
import { useI18nStore } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import {
  createDefaultMeta,
  detectReconciliationIssues,
  getEntityCandidates,
  normalizeEntityName,
} from '../google/schema';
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
  MarkdownImportSheet,
  findCanonicalCardSuggestion,
  resolveCanonicalMerchantName,
} from '../../components/forms/MarkdownImportSheet';
import {
  EntitiesManagerPanel,
  dispatchReconciliationAction,
  getEligibleMergeTargets,
  getEntitiesManagerSessionState,
  resetEntitiesManagerSessionState,
  setEntitiesManagerSessionState,
  type ReconciliationActionHandlers,
} from '../../components/views/EntitiesManagerPanel';
import {
  SettingsView,
  getSettingsViewSessionState,
  resetSettingsViewSessionState,
  setSettingsViewSessionState,
} from '../../components/views/SettingsView';
import { StatsPanel, computeWorkspaceStats } from '../../components/views/StatsPanel';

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
  };
}

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    order_id: 'ord_1',
    merchant: 'Nike',
    merchant_id: 'ent_mer_nike',
    merchant_raw: 'Nike',
    title: '',
    order_number: 'ORD-1001',
    order_date: '2026-12-01',
    total_amount: 120,
    card: 'Amex Platinum 1003',
    payment_card_id: 'ent_crd_amex',
    card_raw: 'Amex Platinum 1003',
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
    carrier_raw: 'UPS',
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
    carrier_raw: 'UPS',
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
    makeEntity('ent_mer_nike', 'merchant', 'Nike', 'active'),
    makeEntity('ent_mer_amazon', 'merchant', 'Amazon', 'active'),
    makeEntity('ent_mer_lulu', 'merchant', 'Lululemon', 'active'),
    makeEntity('ent_mer_zara', 'merchant', 'Zara', 'active'),
    makeEntity('ent_mer_old', 'merchant', 'OldShop', 'archived'),
    makeEntity('ent_car_ups', 'carrier', 'UPS', 'active'),
    makeEntity('ent_car_fedex', 'carrier', 'FedEx', 'active'),
    makeEntity('ent_car_usps', 'carrier', 'USPS', 'active'),
    makeEntity('ent_car_dhl', 'carrier', 'DHL', 'active'),
    makeEntity('ent_car_laser', 'carrier', 'LaserShip', 'archived'),
    makeEntity('ent_crd_amex', 'payment_card', 'Amex Platinum 1003', 'active'),
    makeEntity('ent_crd_chase', 'payment_card', 'Chase Sapphire 4242', 'active'),
    makeEntity('ent_crd_apple', 'payment_card', 'Apple Card 8899', 'active'),
    makeEntity('ent_crd_citi', 'payment_card', 'Citi Custom 7777', 'active'),
    makeEntity('ent_crd_old', 'payment_card', 'Old Visa 0001', 'archived'),
  ];

  // Usage counts: Nike (3), Amazon (2), Lululemon (1), Zara (0)
  const orders: OrderRecord[] = [
    makeOrder({ order_id: 'ord_1', merchant: 'Nike', merchant_id: 'ent_mer_nike', merchant_raw: 'Nike', total_amount: 100, card: 'Amex Platinum 1003', payment_card_id: 'ent_crd_amex', card_raw: 'Amex Platinum 1003' }),
    makeOrder({ order_id: 'ord_2', merchant: 'Nike', merchant_id: 'ent_mer_nike', merchant_raw: 'Nike', total_amount: 150, card: 'Amex Platinum 1003', payment_card_id: 'ent_crd_amex', card_raw: 'Amex Platinum 1003' }),
    makeOrder({ order_id: 'ord_3', merchant: 'Nike', merchant_id: 'ent_mer_nike', merchant_raw: 'Nike', total_amount: 80, card: 'Chase Sapphire 4242', payment_card_id: 'ent_crd_chase', card_raw: 'Chase Sapphire 4242' }),
    makeOrder({ order_id: 'ord_4', merchant: 'Amazon', merchant_id: 'ent_mer_amazon', merchant_raw: 'Amazon', total_amount: 200, card: 'Chase Sapphire 4242', payment_card_id: 'ent_crd_chase', card_raw: 'Chase Sapphire 4242' }),
    makeOrder({ order_id: 'ord_5', merchant: 'Amazon', merchant_id: 'ent_mer_amazon', merchant_raw: 'Amazon', total_amount: 50, card: 'Apple Card 8899', payment_card_id: 'ent_crd_apple', card_raw: 'Apple Card 8899' }),
    makeOrder({ order_id: 'ord_6', merchant: 'Lululemon', merchant_id: 'ent_mer_lulu', merchant_raw: 'Lululemon', total_amount: 90, card: 'Amex Platinum 1003', payment_card_id: 'ent_crd_amex', card_raw: 'Amex Platinum 1003' }),
  ];

  const items: ItemRecord[] = [
    makeItem({ item_id: 'itm_1', order_id: 'ord_1', quantity: 2, decision: 'keep' }),
    makeItem({ item_id: 'itm_2', order_id: 'ord_2', quantity: 1, decision: 'return', return_id: 'ret_1' }),
  ];

  const shipments: ShipmentRecord[] = [
    makeShipment({ shipment_id: 'shp_1', order_id: 'ord_1', carrier: 'UPS', carrier_id: 'ent_car_ups', carrier_raw: 'UPS' }),
    makeShipment({ shipment_id: 'shp_2', order_id: 'ord_2', carrier: 'UPS', carrier_id: 'ent_car_ups', carrier_raw: 'UPS' }),
    makeShipment({ shipment_id: 'shp_3', order_id: 'ord_3', carrier: 'FedEx', carrier_id: 'ent_car_fedex', carrier_raw: 'FedEx', tracking_number: '383162322307' }),
    makeShipment({ shipment_id: 'shp_4', order_id: 'ord_4', carrier: 'USPS', carrier_id: 'ent_car_usps', carrier_raw: 'USPS', tracking_number: '9400111899223344556677' }),
  ];

  const returns: ReturnRecord[] = [
    makeReturn({ return_id: 'ret_1', order_id: 'ord_2', carrier: 'UPS', carrier_id: 'ent_car_ups', carrier_raw: 'UPS', status: 'refunded', refund_amount: 50 }),
  ];

  return {
    meta: createDefaultMeta(),
    orders,
    items,
    shipments,
    returns,
    attachments: [],
    entities,
    hasEntitiesTab: true,
    schemaMigrationStatus: { status: 'ok' },
    ...overrides,
  };
}

function seedStore(
  snapshot: DatabaseSnapshot | null,
  workspace: WorkspaceDescriptor | null = makeWorkspace(),
) {
  const issues = snapshot ? detectReconciliationIssues(snapshot) : [];
  const counts = { merchant: 0, carrier: 0, payment_card: 0 };
  for (const issue of issues) counts[issue.entityType] += 1;

  useAppStore.setState({
    activeWorkspace: workspace,
    snapshot,
    entities: snapshot?.entities ?? [],
    reconciliationIssues: issues,
    reconciliationCounts: counts,
    busyMessage: null,
    errorMessage: null,
    toastMessage: null,
  });
}

afterEach(() => {
  useI18nStore.getState().setLocale('en');
  resetEntitiesManagerSessionState();
  resetSettingsViewSessionState();
  seedStore(null, null);
});

describe('CB2 MetadataCombobox', () => {
  it('sorts active candidates by usageCount descending, exposes strictly Top-3 quick-pick pills, and excludes archived entities', () => {
    const unsorted: EntityCandidate[] = [
      { entity_id: 'e_zara', entity_type: 'merchant', name: 'Zara', normalized_name: 'zara', status: 'active', usageCount: 1 },
      { entity_id: 'e_old', entity_type: 'merchant', name: 'OldShop', normalized_name: 'oldshop', status: 'archived', usageCount: 99 },
      { entity_id: 'e_nike', entity_type: 'merchant', name: 'Nike', normalized_name: 'nike', status: 'active', usageCount: 12 },
      { entity_id: 'e_lulu', entity_type: 'merchant', name: 'Lululemon', normalized_name: 'lululemon', status: 'active', usageCount: 4 },
      { entity_id: 'e_amz', entity_type: 'merchant', name: 'Amazon', normalized_name: 'amazon', status: 'active', usageCount: 8 },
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

    // F4: Editing an already-linked archived entity suppresses misleading inline warning and uses neutral copy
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
      {
        entity_id: 'ent_car_ups_sp',
        entity_type: 'carrier',
        name: 'UPS SurePost',
        normalized_name: 'ups surepost',
        status: 'active',
        usageCount: 25,
      },
      {
        entity_id: 'ent_car_ups',
        entity_type: 'carrier',
        name: 'UPS',
        normalized_name: 'ups',
        status: 'active',
        usageCount: 3,
      },
    ];

    const filteredState = computeMetadataComboboxState(carrierCandidates, 'UPS', {
      filterByQuery: true,
    });
    expect(filteredState.exactActiveMatch?.entity_id).toBe('ent_car_ups');
    expect(filteredState.filteredCandidates.map((c) => c.name)).toEqual(['UPS', 'UPS SurePost']);

    const merchantCandidates: EntityCandidate[] = [
      {
        entity_id: 'ent_mer_nike_outlet',
        entity_type: 'merchant',
        name: 'Nike Outlet',
        normalized_name: 'nike outlet',
        status: 'active',
        usageCount: 18,
      },
      {
        entity_id: 'ent_mer_nike',
        entity_type: 'merchant',
        name: 'Nike',
        normalized_name: 'nike',
        status: 'active',
        usageCount: 4,
      },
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
        value: 'Amex Platinum 1003',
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

    // 1. Candidate list options (and toggle button) must all carry tabindex="-1"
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

    // 2. "+ Create" option must also carry tabindex="-1"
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
    const allCreateViewOptions = htmlCreate.match(/<button\b[^>]*role="option"[^>]*>/g) ?? [];
    expect(allCreateViewOptions.length).toBeGreaterThanOrEqual(2);
    for (const tag of allCreateViewOptions) {
      expect(tag).toContain('tabindex="-1"');
    }

    // 3. Input blur immediately dismisses popover when Tab/Shift+Tab lands on Clear, Quick-Pick, external field, or null,
    //    while keeping it open if focus moves inside listbox or toggle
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
    const prevFieldNode = makeNode('prev-field');

    const keepOpenTargets = [inputNode, listboxNode, toggleBtnNode];

    // Tab/Shift+Tab away from input -> must close immediately
    expect(shouldCloseComboboxOnBlur(clearBtnNode, keepOpenTargets)).toBe(true);
    expect(shouldCloseComboboxOnBlur(quickPickNode, keepOpenTargets)).toBe(true);
    expect(shouldCloseComboboxOnBlur(nextFieldNode, keepOpenTargets)).toBe(true);
    expect(shouldCloseComboboxOnBlur(prevFieldNode, keepOpenTargets)).toBe(true);
    expect(shouldCloseComboboxOnBlur(null, keepOpenTargets)).toBe(true);

    // Focus moving into listbox options, toggle, or staying on input -> stays open
    expect(shouldCloseComboboxOnBlur(optionNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(createOptionNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(listboxNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(toggleBtnNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(toggleIconNode, keepOpenTargets)).toBe(false);
    expect(shouldCloseComboboxOnBlur(inputNode, keepOpenTargets)).toBe(false);
  });
});

describe('Form Bugfixes & Canonical Entity Wiring', () => {
  it('OrderFormSheet renders strictly ONE Order Name (titleLabel) input block in create and edit modes, with Merchant & Card CB2 comboboxes', () => {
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
    expect(createHtml).toContain('Frequent:');

    const editHtml = renderToStaticMarkup(
      createElement(OrderFormSheet, {
        open: true,
        editingOrder: snap.orders[0],
        onClose: () => {},
      }),
    );
    expect(editHtml.match(/data-order-title-block="true"/g) ?? []).toHaveLength(1);
    expect(editHtml.match(/data-order-title-input="true"/g) ?? []).toHaveLength(1);
    expect(hasNestedNativeButton(editHtml)).toBe(false);
  });

  it('OrderFormSheet staged new merchant & card persist into Entities and link IDs on addOrder / updateOrder submit', async () => {
    const snap = buildRichSnapshot();
    seedStore(snap);

    const createdId = await useAppStore.getState().addOrder({
      merchant: 'Patagonia',
      merchant_id: '',
      title: '',
      order_number: 'PAT-9001',
      order_date: '2026-12-10',
      total_amount: 199,
      card: 'Bilt Mastercard 5511',
      payment_card_id: '',
      items: [{ name: 'Fleece Jacket', size: 'L', quantity: 1 }],
    });

    expect(createdId).toBeTruthy();
    const afterAdd = useAppStore.getState().snapshot!;
    const createdOrder = afterAdd.orders.find((o) => o.order_id === createdId)!;
    expect(createdOrder.merchant).toBe('Patagonia');
    expect(createdOrder.merchant_id).toMatch(/^ent_mer_/);
    expect(createdOrder.card).toBe('Bilt Mastercard 5511');
    expect(createdOrder.payment_card_id).toMatch(/^ent_crd_/);
    expect(afterAdd.entities.some((e) => e.entity_id === createdOrder.merchant_id)).toBe(true);
    expect(afterAdd.entities.some((e) => e.entity_id === createdOrder.payment_card_id)).toBe(true);

    // Update order to another staged new merchant + clear payment card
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

    // 1. Fresh state auto-detects UPS and links ent_car_ups
    let state = computeInitialCarrierState('', '', '', '');
    state = applyTrackingCarrierAutoDetect(state, '1Z999AA10123456784', '', carrierCandidates);
    expect(state).toEqual({
      carrier: 'UPS',
      carrierId: 'ent_car_ups',
      manuallyOverridden: false,
    });

    // 2. Switching tracking to FedEx while not manually overridden updates to FedEx + ent_car_fedex
    state = applyTrackingCarrierAutoDetect(state, '383162322307', '', carrierCandidates);
    expect(state).toEqual({
      carrier: 'FedEx',
      carrierId: 'ent_car_fedex',
      manuallyOverridden: false,
    });

    // 3. Manual selection locks manuallyOverridden = true; new tracking does NOT clobber
    state = applyManualCarrierChange({ name: 'Custom Courier', entityId: '', isStagedNew: true });
    expect(state).toEqual({
      carrier: 'Custom Courier',
      carrierId: '',
      manuallyOverridden: true,
    });
    const afterTrackingChange = applyTrackingCarrierAutoDetect(
      state,
      '1Z999AA10123456784',
      '',
      carrierCandidates,
    );
    expect(afterTrackingChange).toEqual(state);

    // 4. Clearing carrier resets manuallyOverridden = false so auto-detect resumes
    const cleared = applyManualCarrierChange({ name: '', entityId: '', isStagedNew: false });
    expect(cleared).toEqual({ carrier: '', carrierId: '', manuallyOverridden: false });
    const reDetected = applyTrackingCarrierAutoDetect(
      cleared,
      '9400111899223344556677',
      '',
      carrierCandidates,
    );
    expect(reDetected).toEqual({
      carrier: 'USPS',
      carrierId: 'ent_car_usps',
      manuallyOverridden: false,
    });

    // 5. Editing a record with a custom carrier differing from tracking preserves manual override
    const editedCustom = computeInitialCarrierState(
      'OnTrac',
      'ent_car_ontrac',
      '1Z999AA10123456784',
      '',
    );
    expect(editedCustom.manuallyOverridden).toBe(true);

    // 6. Submitting staged new carrier on return & shipment creates & links canonical carrier entity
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
      carrier_raw: 'UPS',
      tracking_number: 'CUSTOM-TRACK-99',
    });
    const customReturn = makeReturn({
      return_id: 'ret_clear_test',
      order_id: 'ord_1',
      return_method: 'mail',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      carrier_raw: 'UPS',
      tracking_number: 'CUSTOM-RET-99',
    });
    const mailToStoreReturn = makeReturn({
      return_id: 'ret_switch_method',
      order_id: 'ord_1',
      return_method: 'mail',
      carrier: 'FedEx',
      carrier_id: 'ent_car_fedex',
      carrier_raw: 'FedEx',
      tracking_number: '383162322307',
    });
    seedStore(
      buildRichSnapshot({
        shipments: [...base.shipments, customShipment],
        returns: [...base.returns, customReturn, mailToStoreReturn],
      }),
    );

    // 1. Clearing carrier on updateShipment (non-detectable tracking) clears both carrier & carrier_id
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

    // 2. Clearing carrier on updateReturn (non-detectable tracking) clears both carrier & carrier_id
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

    // 3. Switching Edit Return from mail -> in_store clears carrier, carrier_id, and tracking_number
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
      merchant_raw: 'OldShop',
      card: 'Old Visa 0001',
      payment_card_id: 'ent_crd_old',
      card_raw: 'Old Visa 0001',
      notes: 'before edit',
    });
    const snap = buildRichSnapshot({ orders: [...base.orders, archivedOrder] });
    seedStore(snap);

    // SSR of OrderFormSheet editing this archived-linked order displays names without misleading inline warnings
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

    // Submitting Edit Order keeping merchant/card and changing notes preserves archived *_id links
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

  it('MarkdownImportSheet resolves canonical payment cards and merchants cleanly without legacy fallback bugs', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);
    const cardCandidates = getEntityCandidates(snap, 'payment_card');
    const merchantCandidates = getEntityCandidates(snap, 'merchant');

    // Matches by trailing 4 digits against active canonical entity
    expect(findCanonicalCardSuggestion('Amex Plat 1003', cardCandidates)).toBe(
      'Amex Platinum 1003',
    );
    // Matches by case/spacing normalization against active canonical entity
    expect(findCanonicalCardSuggestion('  chase   sapphire 4242 ', cardCandidates)).toBe(
      'Chase Sapphire 4242',
    );
    // Ignores archived card
    expect(findCanonicalCardSuggestion('Visa 0001', cardCandidates)).toBeNull();
    // Resolves canonical merchant casing
    expect(resolveCanonicalMerchantName('  NIKE  ', merchantCandidates)).toBe('Nike');

    const html = renderToStaticMarkup(
      createElement(MarkdownImportSheet, { open: true, onClose: () => {} }),
    );
    expect(hasNestedNativeButton(html)).toBe(false);
    expect(EMOJI_RE.test(html)).toBe(false);
    expect(html).not.toContain('Kept');
  });
});

describe('Settings EntitiesManagerPanel (EMD1 / EMM1 / RC2) & SettingsView Integration', () => {
  it('hides RC2 NEEDS REVIEW when issues === 0, and renders EMD1 desktop inline actions vs EMM1 mobile more trigger', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);

    const html = renderToStaticMarkup(createElement(EntitiesManagerPanel));
    expect(hasNestedNativeButton(html)).toBe(false);
    expect(EMOJI_RE.test(html)).toBe(false);

    // Zero reconciliation issues -> RC2 section completely hidden, no amber dots on tabs
    expect(html).not.toContain('data-testid="rc2-needs-review-section"');
    expect(html).not.toContain('data-reconcile-dot=');

    // + Add B5-4 blue button present
    expect(html).toContain('data-b54-button="true"');
    expect(html).toContain('data-b54-tone="blue"');
    expect(html).toContain('+ Add');

    // Segmented switcher tabs
    expect(html).toContain('data-entity-tab="merchant"');
    expect(html).toContain('data-entity-tab="carrier"');
    expect(html).toContain('data-entity-tab="payment_card"');

    // Decoupled EMD1 desktop (hidden md:flex + 4 inline actions) vs EMM1 mobile (flex md:hidden + ⋯ trigger)
    expect(html).toContain('data-emd1-desktop-row="true" class="hidden md:flex');
    expect(html).toContain('data-emd1-action="rename"');
    expect(html).toContain('data-emd1-action="merge"');
    expect(html).toContain('data-emd1-action="archive"');
    expect(html).toContain('data-emd1-action="unlink_remove"');

    expect(html).toContain('data-emm1-mobile-row="true" class="flex md:hidden');
    expect(html).toContain('data-emm1-more-trigger="true"');
    expect(html).toContain('min-h-[40px] min-w-[40px]');

    // Archived (1) collapsed by default
    expect(html).toContain('data-archived-toggle="true"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Archived (1)');
    expect(html).not.toContain('data-archived-entities-list="true"');

    // Expanded Archived (1) shows Restore button for OldShop
    const expandedHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, { initialArchivedExpanded: true }),
    );
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('data-archived-entities-list="true"');
    expect(expandedHtml).toContain('OldShop');
    expect(expandedHtml).toContain('data-entity-restore-btn="ent_mer_old"');
    expect(expandedHtml).toContain('Restore');

    // EMM1 mobile action sheet renders all 4 actions cleanly
    const mobileSheetHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, { initialMobileActionEntityId: 'ent_mer_nike' }),
    );
    expect(mobileSheetHtml).toContain('data-emm1-action-sheet="true"');
    expect(mobileSheetHtml).toContain('data-emm1-sheet-action="rename"');
    expect(mobileSheetHtml).toContain('data-emm1-sheet-action="merge"');
    expect(mobileSheetHtml).toContain('data-emm1-sheet-action="archive"');
    expect(mobileSheetHtml).toContain('data-emm1-sheet-action="unlink_remove"');
    expect(hasNestedNativeButton(mobileSheetHtml)).toBe(false);
  });

  it('pins RC2 NEEDS REVIEW A3 section at very top when unlinked & mismatch issues exist, and dispatches all resolution actions', async () => {
    const base = buildRichSnapshot();
    const ordersWithIssues: OrderRecord[] = [
      ...base.orders,
      // Unlinked order with typo matching Nike
      makeOrder({
        order_id: 'ord_unlinked_1',
        merchant: 'Nikee',
        merchant_id: '',
        merchant_raw: 'Nikee',
        card: 'Amex Platinum 1003',
        payment_card_id: 'ent_crd_amex',
        card_raw: 'Amex Platinum 1003',
      }),
      // Mismatch order: ID points to ent_mer_amazon ("Amazon") but sheet text manually edited to "Amazon Prime"
      makeOrder({
        order_id: 'ord_mismatch_1',
        merchant: 'Amazon',
        merchant_id: 'ent_mer_amazon',
        merchant_raw: 'Amazon Prime',
        card: 'Amex Platinum 1003',
        payment_card_id: 'ent_crd_amex',
        card_raw: 'Amex Platinum 1003',
      }),
    ];
    const snap = buildRichSnapshot({ orders: ordersWithIssues });
    seedStore(snap);

    const html = renderToStaticMarkup(createElement(EntitiesManagerPanel));
    expect(hasNestedNativeButton(html)).toBe(false);
    expect(EMOJI_RE.test(html)).toBe(false);

    // Amber dot appears ONLY on merchant tab (not carrier or card), with sr-only count announcement (F5)
    expect(html).toContain('data-reconcile-dot="merchant" aria-hidden="true"');
    expect(html).toContain('<span class="sr-only"> (2 Needs Review)</span>');
    expect(html).not.toContain('data-reconcile-dot="carrier"');
    expect(html).not.toContain('data-reconcile-dot="payment_card"');

    // RC2 section appears BEFORE active entities list and uses SectionHeaderA3 tone="needs_review"
    const rc2Idx = html.indexOf('data-testid="rc2-needs-review-section"');
    const activeIdx = html.indexOf('data-testid="active-entities-section"');
    expect(rc2Idx).toBeGreaterThan(-1);
    expect(rc2Idx).toBeLessThan(activeIdx);
    expect(html).toContain('data-a3-section-header="true"');
    expect(html).toContain('data-a3-tone="needs_review"');
    expect(html).toContain('Needs Review');

    // Unlinked card actions: Merge into Nike, Create New, Dismiss
    expect(html).toContain('data-reconcile-kind="unlinked"');
    expect(html).toContain('Merge into Nike');
    expect(html).toContain('Create New');
    expect(html).toContain('data-reconcile-dismiss="true"');

    // Mismatch card actions: Adopt "Amazon Prime", Revert to "Amazon"
    expect(html).toContain('data-reconcile-kind="mismatch"');
    expect(html).toContain('Adopt &quot;Amazon Prime&quot;');
    expect(html).toContain('Revert to &quot;Amazon&quot;');

    // Verify SettingsView main page shows live amber reconcile count badge (2)
    const settingsHtml = renderToStaticMarkup(createElement(SettingsView));
    expect(settingsHtml).toContain('data-settings-entities-entry="true"');
    expect(settingsHtml).toContain('data-settings-stats-entry="true"');
    expect(settingsHtml).toContain('data-settings-reconcile-badge="true"');
    expect(settingsHtml).toContain('>2<');

    // Verify all 5 RC2 dispatch callbacks route cleanly
    const issues = detectReconciliationIssues(snap, 'merchant');
    const unlinkedIssue = issues.find((i): i is UnlinkedReconciliationIssue => i.kind === 'unlinked')!;
    const mismatchIssue = issues.find((i): i is MismatchReconciliationIssue => i.kind === 'mismatch')!;

    const spies: ReconciliationActionHandlers = {
      resolveUnlinkedMerge: vi.fn().mockResolvedValue(true),
      resolveUnlinkedCreate: vi.fn().mockResolvedValue(makeEntity('ent_new', 'merchant', 'Nikee')),
      dismissUnlinkedIssue: vi.fn().mockResolvedValue(true),
      resolveMismatchAdopt: vi.fn().mockResolvedValue(makeEntity('ent_mer_amazon', 'merchant', 'Amazon Prime')),
      resolveMismatchRevert: vi.fn().mockResolvedValue(true),
    };

    await dispatchReconciliationAction(
      { type: 'unlinked_merge', issue: unlinkedIssue, targetEntityId: 'ent_mer_nike' },
      spies,
    );
    await dispatchReconciliationAction({ type: 'unlinked_create', issue: unlinkedIssue }, spies);
    await dispatchReconciliationAction({ type: 'unlinked_dismiss', issue: unlinkedIssue }, spies);
    await dispatchReconciliationAction({ type: 'mismatch_adopt', issue: mismatchIssue }, spies);
    await dispatchReconciliationAction({ type: 'mismatch_revert', issue: mismatchIssue }, spies);

    expect(spies.resolveUnlinkedMerge).toHaveBeenCalledWith(unlinkedIssue, 'ent_mer_nike');
    expect(spies.resolveUnlinkedCreate).toHaveBeenCalledWith(unlinkedIssue, undefined);
    expect(spies.dismissUnlinkedIssue).toHaveBeenCalledWith(unlinkedIssue);
    expect(spies.resolveMismatchAdopt).toHaveBeenCalledWith(mismatchIssue);
    expect(spies.resolveMismatchRevert).toHaveBeenCalledWith(mismatchIssue);

    // Real store execution resolves both issues and automatically hides NEEDS REVIEW
    await useAppStore.getState().resolveUnlinkedMerge(unlinkedIssue, 'ent_mer_nike');
    await useAppStore.getState().resolveMismatchRevert(mismatchIssue);
    expect(useAppStore.getState().reconciliationIssues).toHaveLength(0);
    const afterResolveHtml = renderToStaticMarkup(createElement(EntitiesManagerPanel));
    expect(afterResolveHtml).not.toContain('data-testid="rc2-needs-review-section"');
  });

  it('renders Add, Rename, Merge (excluding source & archived), and Unlink & Remove (text-preservation reassurance) modals cleanly', () => {
    const snap = buildRichSnapshot();
    seedStore(snap);
    const nike = snap.entities.find((e) => e.entity_id === 'ent_mer_nike')!;

    // Verify Merge target exclusion helper
    const targets = getEligibleMergeTargets(nike, getEntityCandidates(snap, 'merchant'));
    expect(targets.map((t) => t.entity_id)).toEqual([
      'ent_mer_amazon',
      'ent_mer_lulu',
      'ent_mer_zara',
    ]);
    expect(targets.some((t) => t.entity_id === 'ent_mer_nike')).toBe(false);
    expect(targets.some((t) => t.entity_id === 'ent_mer_old')).toBe(false);

    // Add modal + F3 active duplicate explanatory message
    const addHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'add', entityType: 'merchant' },
        initialNameInput: 'nike',
      }),
    );
    expect(addHtml).toContain('data-entity-modal="add"');
    expect(addHtml).toContain('data-entity-conflict-banner="true"');
    expect(addHtml).toContain('&quot;Nike&quot; already exists.');
    expect(hasNestedNativeButton(addHtml)).toBe(false);

    // Rename modal + F3 active duplicate explanatory message in zh-CN
    useI18nStore.getState().setLocale('zh-CN');
    const renameConflictHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'rename', entity: nike },
        initialNameInput: 'Amazon',
      }),
    );
    expect(renameConflictHtml).toContain('data-entity-conflict-banner="true"');
    expect(renameConflictHtml).toContain('「Amazon」已存在。');
    useI18nStore.getState().setLocale('en');

    // Rename modal normal state
    const renameHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'rename', entity: nike },
      }),
    );
    expect(renameHtml).toContain('data-entity-modal="rename"');
    expect(renameHtml).toContain('3 linked records');

    // Merge modal
    const mergeHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'merge', source: nike },
      }),
    );
    expect(mergeHtml).toContain('data-entity-modal="merge"');
    expect(mergeHtml).toContain('data-merge-target-option="ent_mer_amazon"');
    expect(mergeHtml).not.toContain('data-merge-target-option="ent_mer_nike"');
    expect(mergeHtml).not.toContain('data-merge-target-option="ent_mer_old"');
    expect(mergeHtml).toContain('Merge &amp; Delete Source');

    // Unlink & Remove modal
    const unlinkHtml = renderToStaticMarkup(
      createElement(EntitiesManagerPanel, {
        initialModal: { kind: 'unlink_remove', entity: nike },
      }),
    );
    expect(unlinkHtml).toContain('data-entity-modal="unlink_remove"');
    expect(unlinkHtml).toContain('preserving historical text');
    expect(unlinkHtml).toContain('data-entity-unlink-confirm="true"');
    expect(hasNestedNativeButton(unlinkHtml)).toBe(false);
  });

  it('enforces read-only and schemaMigrationStatus header-validation lock protection', () => {
    const snapReadOnly = buildRichSnapshot();
    seedStore(snapReadOnly, makeWorkspace({ canEdit: false }));
    const roHtml = renderToStaticMarkup(createElement(EntitiesManagerPanel));
    expect(roHtml).toContain('data-entities-protection-banner="true"');
    expect(roHtml).toContain('Read-only database');
    expect(roHtml).toMatch(/<button[^>]*disabled=""[^>]*>\+ Add<\/button>/);

    const snapHeaderFailed = buildRichSnapshot({
      hasEntitiesTab: false,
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
  });

  it('persists SettingsView subPage and EntitiesManagerPanel active category & archived toggle per workspace across tab switches', () => {
    const snap = buildRichSnapshot();
    seedStore(snap, makeWorkspace({ id: 'ws_alpha' }));

    setSettingsViewSessionState('ws_alpha', { subPage: 'entities' });
    setEntitiesManagerSessionState('ws_alpha', {
      activeCategory: 'carrier',
      archivedExpanded: { carrier: true },
    });

    // Remounting SettingsView for ws_alpha restores Entities sub-page, Carriers tab, and expanded Archived (1)
    const alphaHtml = renderToStaticMarkup(createElement(SettingsView));
    expect(alphaHtml).toContain('data-testid="entities-manager-panel"');
    expect(alphaHtml).toMatch(/data-entity-tab="carrier"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-entity-tab="carrier"/);
    expect(alphaHtml).toContain('LaserShip');
    expect(getSettingsViewSessionState('ws_alpha')?.subPage).toBe('entities');
    expect(getEntitiesManagerSessionState('ws_alpha')?.activeCategory).toBe('carrier');

    // Switching to a fresh workspace ws_beta isolates state back to defaults
    seedStore(snap, makeWorkspace({ id: 'ws_beta' }));
    const betaHtml = renderToStaticMarkup(createElement(SettingsView));
    expect(betaHtml).toContain('data-settings-entities-entry="true"');
    expect(betaHtml).not.toContain('data-testid="entities-manager-panel"');
  });
});

describe('StatsPanel Canonical Entity ID Aggregation', () => {
  it('aggregates per-card and per-merchant stats by canonical entity ID (even across stale raw text) and normalizes unlinked text', () => {
    const entities: EntityRecord[] = [
      makeEntity('ent_mer_nike', 'merchant', 'Nike Official'),
      makeEntity('ent_crd_amex', 'payment_card', 'Amex Platinum 1003'),
    ];
    const orders: OrderRecord[] = [
      // Two orders linked to ent_mer_nike & ent_crd_amex with different stale raw strings
      makeOrder({
        order_id: 'ord_a',
        merchant: 'nike.com',
        merchant_id: 'ent_mer_nike',
        card: 'Legacy Amex Old',
        payment_card_id: 'ent_crd_amex',
        total_amount: 100,
      }),
      makeOrder({
        order_id: 'ord_b',
        merchant: 'NIKE STORE',
        merchant_id: 'ent_mer_nike',
        card: 'Amex 1003',
        payment_card_id: 'ent_crd_amex',
        total_amount: 200,
      }),
      // Two unlinked orders with casing/spacing variants -> merge via normalized text
      makeOrder({
        order_id: 'ord_c',
        merchant: 'Target',
        merchant_id: '',
        card: 'Cash',
        payment_card_id: '',
        total_amount: 40,
      }),
      makeOrder({
        order_id: 'ord_d',
        merchant: '  target  ',
        merchant_id: '',
        card: 'cash ',
        payment_card_id: '',
        total_amount: 60,
      }),
      // Cancelled order should be excluded from gross spend & counts
      makeOrder({
        order_id: 'ord_cancelled',
        merchant: 'Nike Official',
        merchant_id: 'ent_mer_nike',
        card: 'Amex Platinum 1003',
        payment_card_id: 'ent_crd_amex',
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
    expect(summary.grossSpend).toBe(400);
    expect(summary.refundedTotal).toBe(75);
    expect(summary.netSpend).toBe(325);

    // Merged into 2 canonical merchants: Nike Official ($300, 2 orders, 4 units, 2 returned) + Target ($100, 2 orders)
    expect(summary.merchants).toHaveLength(2);
    expect(summary.merchants[0]).toMatchObject({
      groupKey: 'entity:ent_mer_nike',
      merchant: 'Nike Official',
      orders: 2,
      spend: 300,
      units: 4,
      returnedUnits: 2,
    });
    expect(summary.merchants[1]).toMatchObject({
      groupKey: 'text:target',
      orders: 2,
      spend: 100,
      units: 1,
    });

    // Merged into 2 canonical cards: Amex Platinum 1003 ($300, refunded $75, 1 pending return) + Cash ($100)
    expect(summary.cards).toHaveLength(2);
    expect(summary.cards[0]).toMatchObject({
      groupKey: 'entity:ent_crd_amex',
      card: 'Amex Platinum 1003',
      orders: 2,
      spend: 300,
      refunded: 75,
      pendingReturns: 1,
    });
    expect(summary.cards[1]).toMatchObject({
      groupKey: 'text:cash',
      orders: 2,
      spend: 100,
    });

    seedStore(snap);
    const html = renderToStaticMarkup(createElement(StatsPanel));
    expect(html).toContain('data-stats-card-key="entity:ent_crd_amex"');
    expect(html).toContain('data-stats-merchant-key="entity:ent_mer_nike"');
    expect(html).toContain('Nike Official');
    expect(html).toContain('Amex Platinum 1003');
    expect(html).not.toContain('nike.com');
    expect(html).not.toContain('Legacy Amex Old');
    expect(hasNestedNativeButton(html)).toBe(false);
    expect(EMOJI_RE.test(html)).toBe(false);
    expect(html).not.toContain('Kept');
  });
});

describe('Component 6 Source-Level Guardrails', () => {
  const COMPONENT_6_FILES = [
    'src/components/ui/MetadataCombobox.tsx',
    'src/components/forms/OrderFormSheet.tsx',
    'src/components/forms/ReturnFormSheet.tsx',
    'src/components/forms/ShipmentFormSheet.tsx',
    'src/components/forms/MarkdownImportSheet.tsx',
    'src/components/views/EntitiesManagerPanel.tsx',
    'src/components/views/SettingsView.tsx',
    'src/components/views/StatsPanel.tsx',
  ];

  it('contains zero emojis and zero "Kept" UI copy across all Component 6 files', () => {
    for (const relPath of COMPONENT_6_FILES) {
      const content = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
      expect(EMOJI_RE.test(content), `Found emoji in ${relPath}`).toBe(false);
      expect(/\bKept\b/.test(content), `Found forbidden "Kept" copy in ${relPath}`).toBe(false);
    }
  });
});
