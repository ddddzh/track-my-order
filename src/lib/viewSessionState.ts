import type { EntityType } from '../types/domain';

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

export interface SettingsViewSessionState {
  subPage: SettingsSubPage;
}

export type MerchantPolicyFilter = 'all' | 'custom' | 'none' | 'unset';

export interface EntitiesManagerSessionState {
  activeCategory: EntityType;
  archivedExpanded: Partial<Record<EntityType, boolean>>;
  merchantPolicyFilter?: MerchantPolicyFilter;
}

const settingsSessionByWorkspace = new Map<string, SettingsViewSessionState>();
const entitiesSessionByWorkspace = new Map<string, EntitiesManagerSessionState>();

function createDefaultEntitiesSessionState(): EntitiesManagerSessionState {
  return {
    activeCategory: 'merchant',
    archivedExpanded: {},
    merchantPolicyFilter: 'all',
  };
}

/** Reads persisted SettingsView sub-page state for a workspace across tab switches. */
export function getSettingsViewSessionState(
  workspaceId: string,
): SettingsViewSessionState | undefined {
  return settingsSessionByWorkspace.get(workspaceId);
}

/** Persists a SettingsView session state patch for a workspace. */
export function setSettingsViewSessionState(
  workspaceId: string,
  patch: Partial<SettingsViewSessionState>,
): SettingsViewSessionState {
  const prev = settingsSessionByWorkspace.get(workspaceId) ?? { subPage: 'main' };
  const next: SettingsViewSessionState = { ...prev, ...patch };
  settingsSessionByWorkspace.set(workspaceId, next);
  return next;
}

/** Resets persisted SettingsView session state for one workspace (or all workspaces). */
export function resetSettingsViewSessionState(workspaceId?: string): void {
  if (workspaceId) {
    settingsSessionByWorkspace.delete(workspaceId);
  } else {
    settingsSessionByWorkspace.clear();
  }
}

/** Reads persisted EntitiesManagerPanel state for a workspace across tab switches. */
export function getEntitiesManagerSessionState(
  workspaceId: string,
): EntitiesManagerSessionState | undefined {
  return entitiesSessionByWorkspace.get(workspaceId);
}

/** Merges a partial patch into a workspace's persisted EntitiesManagerPanel session state. */
export function setEntitiesManagerSessionState(
  workspaceId: string,
  patch: Partial<EntitiesManagerSessionState>,
): EntitiesManagerSessionState {
  const prev = entitiesSessionByWorkspace.get(workspaceId) ?? createDefaultEntitiesSessionState();
  const next: EntitiesManagerSessionState = {
    activeCategory: patch.activeCategory ?? prev.activeCategory,
    archivedExpanded: patch.archivedExpanded ?? prev.archivedExpanded,
    merchantPolicyFilter: patch.merchantPolicyFilter ?? prev.merchantPolicyFilter ?? 'all',
  };
  entitiesSessionByWorkspace.set(workspaceId, next);
  return next;
}

/** Clears persisted EntitiesManagerPanel session state for one workspace (or all workspaces). */
export function resetEntitiesManagerSessionState(workspaceId?: string): void {
  if (workspaceId) {
    entitiesSessionByWorkspace.delete(workspaceId);
  } else {
    entitiesSessionByWorkspace.clear();
  }
}

/** Resets both Settings and Entities view session states on sign-out, account switch, or trash. */
export function resetAllViewSessionStates(workspaceId?: string): void {
  resetSettingsViewSessionState(workspaceId);
  resetEntitiesManagerSessionState(workspaceId);
}
