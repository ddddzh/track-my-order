import {
  AlertTriangle,
  Check,
  Database,
  FolderOpen,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type { WorkspaceDescriptor } from '../../../types/domain';
import type { SavedApplicationsFolder } from '../../../lib/google/config';
import {
  getWorkspaceDisplayName,
  getWorkspaceLocationText,
} from '../../../lib/workspaceUrl';
import { useI18n } from '../../../i18n';

export function mergeAvailableWorkspaces(
  activeWorkspace: WorkspaceDescriptor | null,
  discoveredWorkspaces: readonly WorkspaceDescriptor[],
  recentWorkspaces: readonly WorkspaceDescriptor[],
): WorkspaceDescriptor[] {
  const byId = new Map<string, WorkspaceDescriptor>();
  if (activeWorkspace) {
    byId.set(activeWorkspace.id, activeWorkspace);
  }
  for (const ws of discoveredWorkspaces) {
    const existing = byId.get(ws.id);
    byId.set(ws.id, existing ? { ...ws, ...existing } : ws);
  }
  for (const ws of recentWorkspaces) {
    if (!byId.has(ws.id)) {
      byId.set(ws.id, ws);
    }
  }
  return Array.from(byId.values());
}

export function SwitchDatabaseUnsyncedWarning({
  unsyncedCount,
  isBusy,
  hasConfirmPending,
  onSyncFirst,
  onDiscardConfirm,
}: {
  unsyncedCount: number;
  isBusy: boolean;
  hasConfirmPending: boolean;
  onSyncFirst: () => void;
  onDiscardConfirm: () => void;
}) {
  const { dict, fmt } = useI18n();
  const sDict = dict.settings.switchSheet;

  return (
    <div
      data-switch-unsynced-warning="true"
      className="space-y-2.5 rounded-2xl bg-[#FEF3C7] p-3.5 text-[12.5px] text-[#92400E]"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" aria-hidden="true" />
        <div className="space-y-1">
          <div className="font-semibold">{sDict.unsyncedNoCacheWarnTitle}</div>
          <p className="leading-relaxed">
            {fmt(sDict.unsyncedNoCacheWarnBody, { count: unsyncedCount })}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-6">
        <button
          type="button"
          disabled={isBusy}
          onClick={onSyncFirst}
          className="rounded-lg bg-[#007AFF] px-3 py-1.5 text-[12px] font-semibold text-white shadow-xs disabled:opacity-50"
        >
          {sDict.syncFirstBtn}
        </button>
        {hasConfirmPending && (
          <button
            type="button"
            disabled={isBusy}
            data-switch-discard-confirm="true"
            onClick={onDiscardConfirm}
            className="rounded-lg bg-[#DC2626] px-3 py-1.5 text-[12px] font-semibold text-white shadow-xs disabled:opacity-50"
          >
            {sDict.discardAndSwitchBtn}
          </button>
        )}
      </div>
    </div>
  );
}

export function SwitchDatabaseSheetFooter({
  mode,
  isGoogleMode,
  isBusy,
  discovering,
  onBackToList,
  onConfirmCreate,
  onRefreshList,
  onClose,
}: {
  mode: 'list' | 'create';
  isGoogleMode: boolean;
  isBusy: boolean;
  discovering: boolean;
  onBackToList: () => void;
  onConfirmCreate: () => void;
  onRefreshList: () => void;
  onClose: () => void;
}) {
  const { dict } = useI18n();
  const sDict = dict.settings.switchSheet;

  return (
    <div className="flex items-center justify-between gap-2">
      {mode === 'create' ? (
        <>
          <button
            type="button"
            disabled={isBusy}
            onClick={onBackToList}
            className="rounded-xl px-3.5 py-2 text-[14px] font-medium text-[#6E6E73]"
          >
            {dict.app.back}
          </button>
          <button
            type="button"
            disabled={isBusy}
            data-switch-create-confirm="true"
            onClick={onConfirmCreate}
            className="rounded-xl bg-[#007AFF] px-4 py-2 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-45"
          >
            {sDict.createConfirmBtn}
          </button>
        </>
      ) : (
        <>
          {isGoogleMode ? (
            <button
              type="button"
              disabled={isBusy || discovering}
              onClick={onRefreshList}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/10 disabled:opacity-45"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
              <span>{sDict.refreshListBtn}</span>
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-[#E5E5EA] px-4 py-2 text-[14px] font-semibold text-[#1C1C1E] transition hover:bg-[#D1D1D6]"
          >
            {dict.app.cancel}
          </button>
        </>
      )}
    </div>
  );
}

export function SwitchDatabaseCreateBody({
  newDbName,
  defaultYearPreset,
  onChangeName,
}: {
  newDbName: string;
  defaultYearPreset: string;
  onChangeName: (next: string) => void;
}) {
  const { dict } = useI18n();
  const sDict = dict.settings.switchSheet;

  return (
    <div className="space-y-3">
      <div className="ios-card space-y-2.5 p-4">
        <label
          htmlFor="switch-sheet-new-db-name"
          className="block text-[12px] font-semibold text-[#48484A]"
        >
          {sDict.createNameLabel}
        </label>
        <input
          id="switch-sheet-new-db-name"
          type="text"
          autoFocus
          value={newDbName}
          onChange={(e) => onChangeName(e.target.value)}
          placeholder={sDict.createNamePlaceholder}
          className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[14px] text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {[dict.connect.guidedPreset1, defaultYearPreset, dict.connect.guidedPreset3].map(
            (preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeName(preset)}
                className="rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11.5px] font-medium text-[#3A3A3C] hover:bg-[#E5E5EA]"
              >
                {preset}
              </button>
            ),
          )}
        </div>
      </div>
      <p className="px-1 text-[12px] leading-relaxed text-[#6E6E73]">{sDict.createLocationHint}</p>
    </div>
  );
}

export function SwitchDatabaseListBody({
  activeWorkspace,
  allWorkspaces,
  applicationsFolder,
  discovering,
  isBusy,
  onSelectSwitch,
  onEnterCreate,
  onSelectPicker,
}: {
  activeWorkspace: WorkspaceDescriptor;
  allWorkspaces: readonly WorkspaceDescriptor[];
  applicationsFolder: SavedApplicationsFolder | null;
  discovering: boolean;
  isBusy: boolean;
  onSelectSwitch: (ws: WorkspaceDescriptor) => void;
  onEnterCreate: () => void;
  onSelectPicker: () => void;
}) {
  const { dict } = useI18n();
  const sDict = dict.settings.switchSheet;

  return (
    <>
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        {allWorkspaces.map((ws) => {
          const isCurrent = ws.id === activeWorkspace.id;
          const displayName = getWorkspaceDisplayName(ws);
          const locationText =
            ws.mode === 'google'
              ? getWorkspaceLocationText(ws, {
                  applicationsFolder,
                  myDriveLabel: dict.connect.myDriveLabel,
                  sharedWithMeLabel: dict.connect.sharedWithMeLabel,
                })
              : dict.app.readWrite;

          return (
            <div
              key={ws.id}
              data-switch-db-row={ws.id}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    isCurrent ? 'bg-[#007AFF]/12 text-[#007AFF]' : 'bg-[#F2F3F6] text-[#6E6E73]'
                  }`}
                >
                  <Database className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-[#1C1C1E]">
                    {displayName}
                  </div>
                  <div className="truncate text-[11.5px] text-[#8E8E93]">{locationText}</div>
                </div>
              </div>

              {isCurrent ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#34C759]/15 px-2.5 py-1 text-[11.5px] font-semibold text-[#146C2E]">
                  <Check className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
                  <span>{sDict.currentBadge}</span>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={isBusy}
                  data-switch-open-btn={ws.id}
                  onClick={() => onSelectSwitch(ws)}
                  className="shrink-0 rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[12.5px] font-semibold text-[#007AFF] transition hover:bg-[#007AFF]/18 disabled:opacity-45"
                >
                  {sDict.switchToBtn}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {discovering && <p className="px-1 text-[12px] text-[#8E8E93]">{sDict.discoveringHint}</p>}

      {activeWorkspace.mode === 'google' && (
        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={isBusy}
            data-switch-new-db-btn="true"
            onClick={onEnterCreate}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#007AFF] px-4 py-3 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-50"
          >
            <Plus className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
            <span>{dict.connect.newDbBtn}</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            data-switch-open-picker-btn="true"
            onClick={onSelectPicker}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13.5px] font-semibold text-[#007AFF] ring-1 ring-black/[0.08] transition hover:bg-black/[0.02] disabled:opacity-50"
          >
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            <span>{sDict.openSharedPickerBtn}</span>
          </button>
        </div>
      )}
    </>
  );
}
