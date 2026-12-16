import type { InboxSectionKey } from '../../../lib/statusEngine';

interface InboxViewSessionState {
  collapsedSections: Partial<Record<InboxSectionKey, boolean>>;
  inTransitExpanded: boolean;
}

function createDefaultInboxSessionState(): InboxViewSessionState {
  return {
    collapsedSections: {},
    inTransitExpanded: false,
  };
}

const inboxViewSessionByWorkspace = new Map<string, InboxViewSessionState>();

/** Reads persisted InboxView UI state (collapsed sections & In Transit fold toggle) for a workspace across tab switches. */
export function getInboxViewSessionState(workspaceId: string): InboxViewSessionState | undefined {
  return inboxViewSessionByWorkspace.get(workspaceId);
}

/** Merges a partial patch into a workspace's persisted InboxView session state. */
function setInboxViewSessionState(
  workspaceId: string,
  patch: Partial<InboxViewSessionState>,
): InboxViewSessionState {
  const prev = inboxViewSessionByWorkspace.get(workspaceId) ?? createDefaultInboxSessionState();
  const next: InboxViewSessionState = { ...prev, ...patch };
  inboxViewSessionByWorkspace.set(workspaceId, next);
  return next;
}

/**
 * Toggles a single Inbox section's collapsed state and persists the updated map
 * for the workspace across tab switches.
 */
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

/**
 * Toggles the In Transit >5 fold expanded state and persists it for the workspace
 * across tab switches.
 */
export function toggleInboxInTransitExpanded(
  workspaceId: string,
  current: boolean,
): boolean {
  const next = !current;
  if (workspaceId) {
    setInboxViewSessionState(workspaceId, { inTransitExpanded: next });
  }
  return next;
}

/** Clears persisted InboxView session state for one workspace (or all workspaces when omitted). */
export function resetInboxViewSessionState(workspaceId?: string): void {
  if (workspaceId) {
    inboxViewSessionByWorkspace.delete(workspaceId);
  } else {
    inboxViewSessionByWorkspace.clear();
  }
}
