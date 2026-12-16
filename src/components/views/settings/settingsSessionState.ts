export type SettingsSubPage = 'main' | 'entities' | 'stats' | 'inspector' | 'guide';

interface SettingsViewSessionState {
  subPage: SettingsSubPage;
}

const settingsSessionByWorkspace = new Map<string, SettingsViewSessionState>();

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
