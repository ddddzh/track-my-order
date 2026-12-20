import type { EntityType } from '../types/domain';
import { getActiveAccountEmailHint } from './google/auth';
import type { InboxSectionKey, OrdersSectionKey } from './statusEngine';

export type SettingsSubPage =
  | 'main'
  | 'dbManage'
  | 'stats'
  | 'cards'
  | 'merchants'
  | 'carriers'
  | 'account'
  | 'about'
  | 'entities'
  | 'inspector';

interface SettingsViewSessionState {
  subPage: SettingsSubPage;
}

export type MerchantPolicyFilter = 'all' | 'custom' | 'none' | 'unset';

interface EntitiesManagerSessionState {
  activeCategory: EntityType;
  archivedExpanded: Partial<Record<EntityType, boolean>>;
  merchantPolicyFilter?: MerchantPolicyFilter;
}

export type OrdersSubView = 'main' | 'archive';

export interface OrdersViewSessionState {
  subView: OrdersSubView;
  query: string;
  archiveQuery: string;
  collapsedSections: Partial<Record<OrdersSectionKey, boolean>>;
  searchCollapsedSections: Partial<Record<OrdersSectionKey, boolean>>;
  collapsedArchiveMonths: Record<string, boolean>;
  archiveSearchCollapsed: Record<string, boolean>;
}

interface InboxViewSessionState {
  collapsedSections: Partial<Record<InboxSectionKey, boolean>>;
  inTransitExpanded: boolean;
}

const settingsSessionByKey = new Map<string, SettingsViewSessionState>();
const entitiesSessionByKey = new Map<string, EntitiesManagerSessionState>();
const ordersSessionByKey = new Map<string, OrdersViewSessionState>();
const inboxSessionByKey = new Map<string, InboxViewSessionState>();

function makeScopedSessionKey(workspaceId: string, accountEmail?: string | null): string {
  const bucket = (accountEmail ?? getActiveAccountEmailHint() ?? '').trim().toLowerCase() || '__anon__';
  return `${bucket}::${workspaceId}`;
}

function clearScopedMap<T>(map: Map<string, T>, workspaceId?: string): void {
  if (!workspaceId) {
    map.clear();
    return;
  }
  const suffix = `::${workspaceId}`;
  for (const key of Array.from(map.keys())) {
    if (key.endsWith(suffix)) {
      map.delete(key);
    }
  }
}

function createDefaultEntitiesSessionState(): EntitiesManagerSessionState {
  return {
    activeCategory: 'merchant',
    archivedExpanded: {},
    merchantPolicyFilter: 'all',
  };
}

function createDefaultOrdersSessionState(): OrdersViewSessionState {
  return {
    subView: 'main',
    query: '',
    archiveQuery: '',
    collapsedSections: {},
    searchCollapsedSections: {},
    collapsedArchiveMonths: {},
    archiveSearchCollapsed: {},
  };
}

function createDefaultInboxSessionState(): InboxViewSessionState {
  return {
    collapsedSections: {},
    inTransitExpanded: false,
  };
}

/** Reads persisted SettingsView sub-page state for the active account + workspace. */
export function getSettingsViewSessionState(
  workspaceId: string,
  accountEmail?: string | null,
): SettingsViewSessionState | undefined {
  return settingsSessionByKey.get(makeScopedSessionKey(workspaceId, accountEmail));
}

/** Persists a SettingsView session state patch for the active account + workspace. */
export function setSettingsViewSessionState(
  workspaceId: string,
  patch: Partial<SettingsViewSessionState>,
  accountEmail?: string | null,
): SettingsViewSessionState {
  const key = makeScopedSessionKey(workspaceId, accountEmail);
  const prev = settingsSessionByKey.get(key) ?? { subPage: 'main' };
  const next: SettingsViewSessionState = { ...prev, ...patch };
  settingsSessionByKey.set(key, next);
  return next;
}

/** Resets persisted SettingsView session state for one workspace (or all workspaces). */
export function resetSettingsViewSessionState(workspaceId?: string): void {
  clearScopedMap(settingsSessionByKey, workspaceId);
}

/** Reads persisted EntitiesManagerPanel state for the active account + workspace. */
export function getEntitiesManagerSessionState(
  workspaceId: string,
  accountEmail?: string | null,
): EntitiesManagerSessionState | undefined {
  return entitiesSessionByKey.get(makeScopedSessionKey(workspaceId, accountEmail));
}

/** Merges a partial patch into an account + workspace's EntitiesManagerPanel session state. */
export function setEntitiesManagerSessionState(
  workspaceId: string,
  patch: Partial<EntitiesManagerSessionState>,
  accountEmail?: string | null,
): EntitiesManagerSessionState {
  const key = makeScopedSessionKey(workspaceId, accountEmail);
  const prev = entitiesSessionByKey.get(key) ?? createDefaultEntitiesSessionState();
  const next: EntitiesManagerSessionState = {
    activeCategory: patch.activeCategory ?? prev.activeCategory,
    archivedExpanded: patch.archivedExpanded ?? prev.archivedExpanded,
    merchantPolicyFilter: patch.merchantPolicyFilter ?? prev.merchantPolicyFilter ?? 'all',
  };
  entitiesSessionByKey.set(key, next);
  return next;
}

/** Clears persisted EntitiesManagerPanel session state for one workspace (or all workspaces). */
export function resetEntitiesManagerSessionState(workspaceId?: string): void {
  clearScopedMap(entitiesSessionByKey, workspaceId);
}

/** Reads persisted OrdersView UI state for the active account + workspace. */
export function getOrdersViewSessionState(
  workspaceId: string,
  accountEmail?: string | null,
): OrdersViewSessionState | undefined {
  return ordersSessionByKey.get(makeScopedSessionKey(workspaceId, accountEmail));
}

/** Merges a partial patch into an account + workspace's OrdersView session state. */
export function setOrdersViewSessionState(
  workspaceId: string,
  patch: Partial<OrdersViewSessionState>,
  accountEmail?: string | null,
): OrdersViewSessionState {
  const key = makeScopedSessionKey(workspaceId, accountEmail);
  const prev = ordersSessionByKey.get(key) ?? createDefaultOrdersSessionState();
  const next: OrdersViewSessionState = { ...prev, ...patch };
  ordersSessionByKey.set(key, next);
  return next;
}

/** Clears persisted OrdersView session state for one workspace (or all workspaces). */
export function resetOrdersViewSessionState(workspaceId?: string): void {
  clearScopedMap(ordersSessionByKey, workspaceId);
}

/** Reads persisted InboxView UI state for the active account + workspace. */
export function getInboxViewSessionState(
  workspaceId: string,
  accountEmail?: string | null,
): InboxViewSessionState | undefined {
  return inboxSessionByKey.get(makeScopedSessionKey(workspaceId, accountEmail));
}

function setInboxViewSessionState(
  workspaceId: string,
  patch: Partial<InboxViewSessionState>,
  accountEmail?: string | null,
): InboxViewSessionState {
  const key = makeScopedSessionKey(workspaceId, accountEmail);
  const prev = inboxSessionByKey.get(key) ?? createDefaultInboxSessionState();
  const next: InboxViewSessionState = { ...prev, ...patch };
  inboxSessionByKey.set(key, next);
  return next;
}

/** Toggles a single Inbox section's collapsed state for the active account + workspace. */
export function toggleInboxSectionCollapsed(
  workspaceId: string,
  current: Partial<Record<InboxSectionKey, boolean>>,
  key: InboxSectionKey,
): Partial<Record<InboxSectionKey, boolean>> {
  const next: Partial<Record<InboxSectionKey, boolean>> = {
    ...current,
    [key]: !current[key],
  };
  if (workspaceId) {
    setInboxViewSessionState(workspaceId, { collapsedSections: next });
  }
  return next;
}

/** Toggles the In Transit >5 fold expanded state for the active account + workspace. */
export function toggleInboxInTransitExpanded(workspaceId: string, current: boolean): boolean {
  const next = !current;
  if (workspaceId) {
    setInboxViewSessionState(workspaceId, { inTransitExpanded: next });
  }
  return next;
}

/** Clears persisted InboxView session state for one workspace (or all workspaces). */
export function resetInboxViewSessionState(workspaceId?: string): void {
  clearScopedMap(inboxSessionByKey, workspaceId);
}

/** Resets all view session states (Settings, Entities, Orders, Inbox) on sign-out, account switch, or trash. */
export function resetAllViewSessionStates(workspaceId?: string): void {
  resetSettingsViewSessionState(workspaceId);
  resetEntitiesManagerSessionState(workspaceId);
  resetOrdersViewSessionState(workspaceId);
  resetInboxViewSessionState(workspaceId);
}
