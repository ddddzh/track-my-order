import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  LogOut,
  RefreshCw,
  Users,
} from 'lucide-react';
import type { WorkspaceSyncState } from '../../../store/storeTypes';
import { getTotalCachedUnsyncedCountForAccount } from '../../../lib/snapshotCache';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import { SheetModal } from '../../ui/SheetModal';

type AccountConfirmKind = 'switch_account' | 'sign_out' | 'disable_cache' | null;

function formatLastSyncedRelative(
  lastSyncedAt: string | null,
  dictSync: ReturnType<typeof useI18n>['dict']['sync'],
  fmt: ReturnType<typeof useI18n>['fmt'],
  nowMs = Date.now(),
): string | null {
  if (!lastSyncedAt) return null;
  const parsed = Date.parse(lastSyncedAt);
  if (!Number.isFinite(parsed)) return null;
  const diffMin = Math.max(0, Math.floor((nowMs - parsed) / 60_000));
  if (diffMin < 1) return dictSync.justNow;
  if (diffMin < 60) return fmt(dictSync.minutesAgo, { count: diffMin });
  if (diffMin < 24 * 60) return fmt(dictSync.hoursAgo, { count: Math.floor(diffMin / 60) });
  return fmt(dictSync.daysAgo, { count: Math.floor(diffMin / (24 * 60)) });
}

function AccountSyncHealthCard({
  syncState,
  sessionExpired,
  missingDriveScope,
  unsyncedCount,
  pendingFiles,
  lastSyncedAt,
  isBusy,
  onSync,
  onReconnect,
  onGrantDrive,
}: {
  syncState: WorkspaceSyncState;
  sessionExpired: boolean;
  missingDriveScope: boolean;
  unsyncedCount: number;
  pendingFiles: number;
  lastSyncedAt: string | null;
  isBusy: boolean;
  onSync: () => void;
  onReconnect: () => void;
  onGrantDrive: () => void;
}) {
  const { dict, fmt } = useI18n();
  const aDict = dict.settings.account;
  const pendingRows = Math.max(0, unsyncedCount - pendingFiles);
  const relSync = formatLastSyncedRelative(lastSyncedAt, dict.sync, fmt);

  if (missingDriveScope) {
    return (
      <div
        data-account-missing-drive-scope="true"
        className="ios-card flex items-center justify-between gap-3 border border-[#FF9500]/30 bg-[#FFF7ED]/80 px-4 py-3.5"
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[#1C1C1E]">
              {aDict.missingScopeTitle}
            </div>
            <div className="mt-0.5 text-[12px] text-[#9A3412]">{aDict.missingScopeSub}</div>
          </div>
        </div>
        <button
          type="button"
          disabled={isBusy}
          data-account-grant-drive-btn="true"
          onClick={onGrantDrive}
          className="shrink-0 rounded-full bg-[#007AFF] px-3.5 py-1.5 text-[12.5px] font-semibold text-white shadow-xs disabled:opacity-50"
        >
          {aDict.grantDriveBtn}
        </button>
      </div>
    );
  }

  if (syncState === 'error') {
    return (
      <div className="ios-card flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF3B30]" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[#1C1C1E]">{aDict.errorTitle}</div>
            <div className="mt-0.5 text-[12px] text-[#8E8E93]">{aDict.errorSub}</div>
          </div>
        </div>
        <button
          type="button"
          disabled={isBusy}
          onClick={onSync}
          className="shrink-0 rounded-full bg-[#FF3B30] px-3.5 py-1.5 text-[12.5px] font-semibold text-white shadow-xs disabled:opacity-50"
        >
          {dict.app.retry}
        </button>
      </div>
    );
  }

  if (sessionExpired || syncState === 'cached_offline') {
    return (
      <div className="ios-card flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-[#8E8E93]" />
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[#1C1C1E]">{aDict.expiredTitle}</div>
            <div className="mt-0.5 text-[12px] text-[#8E8E93]">{aDict.expiredSub}</div>
          </div>
        </div>
        <button
          type="button"
          disabled={isBusy}
          data-account-reconnect-btn="true"
          onClick={onReconnect}
          className="shrink-0 rounded-full bg-[#007AFF] px-3.5 py-1.5 text-[12.5px] font-semibold text-white shadow-xs disabled:opacity-50"
        >
          {dict.app.reconnect}
        </button>
      </div>
    );
  }

  if (unsyncedCount > 0) {
    return (
      <div className="ios-card flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <CloudUpload className="mt-0.5 h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[#1C1C1E]">
              {fmt(aDict.pendingTitle, { count: unsyncedCount })}
            </div>
            <div className="mt-0.5 text-[12px] text-[#8E8E93]">
              {fmt(aDict.pendingBreakdownSub, { rows: pendingRows, files: pendingFiles })}
            </div>
          </div>
        </div>
        <button
          type="button"
          disabled={isBusy}
          onClick={onSync}
          className="shrink-0 rounded-full bg-[#007AFF] px-3.5 py-1.5 text-[12.5px] font-semibold text-white shadow-xs disabled:opacity-50"
        >
          {fmt(aDict.syncPendingBtn, { count: unsyncedCount })}
        </button>
      </div>
    );
  }

  return (
    <div className="ios-card flex items-center justify-between gap-3 px-4 py-3.5">
      <div className="flex min-w-0 items-start gap-2.5">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#34C759]" aria-hidden="true" />
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-[#1C1C1E]">{aDict.syncedTitle}</div>
          <div className="mt-0.5 text-[12px] text-[#8E8E93]">
            {relSync ? fmt(aDict.lastSyncedSub, { time: relSync }) : aDict.neverSyncedSub}
          </div>
        </div>
      </div>
      <button
        type="button"
        disabled={isBusy}
        onClick={onSync}
        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[12.5px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/18 disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${syncState === 'syncing' ? 'animate-spin' : ''}`} />
        <span>{aDict.syncNowBtn}</span>
      </button>
    </div>
  );
}

function AccountConfirmModal({
  confirmKind,
  totalAccountUnsynced,
  onClose,
  onConfirm,
}: {
  confirmKind: AccountConfirmKind;
  totalAccountUnsynced: number;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { dict, fmt } = useI18n();
  const aDict = dict.settings.account;

  let title = '';
  if (confirmKind === 'switch_account') title = aDict.confirmSwitchTitle;
  else if (confirmKind === 'sign_out') title = aDict.confirmSignOutTitle;
  else if (confirmKind === 'disable_cache') title = aDict.confirmDisableCacheTitle;

  let primaryLabel = aDict.confirmSignOutBtn;
  if (totalAccountUnsynced > 0) {
    primaryLabel =
      confirmKind === 'disable_cache' ? aDict.confirmDisableCacheBtn : aDict.discardAndContinueBtn;
  } else if (confirmKind === 'switch_account') {
    primaryLabel = aDict.chooseAccountBtn;
  }

  const isDestructive = totalAccountUnsynced > 0 || confirmKind !== 'switch_account';

  return (
    <SheetModal
      open={confirmKind !== null}
      onClose={onClose}
      title={title}
      variant="sheet"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-3.5 py-2 text-[14px] font-medium text-[#6E6E73]"
          >
            {dict.app.cancel}
          </button>
          <button
            type="button"
            data-account-confirm-submit="true"
            onClick={onConfirm}
            className={`rounded-xl px-4 py-2 text-[14px] font-semibold text-white shadow-sm ${
              isDestructive ? 'bg-[#FF3B30] hover:bg-[#E02E24]' : 'bg-[#007AFF] hover:bg-[#0066D6]'
            }`}
          >
            {primaryLabel}
          </button>
        </div>
      }
    >
      <div data-account-confirm-sheet={confirmKind ?? ''} className="space-y-3">
        {totalAccountUnsynced > 0 ? (
          <div className="flex items-start gap-2.5 rounded-2xl bg-[#FF3B30]/10 px-3.5 py-3 text-[13px] leading-relaxed text-[#B91C1C]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF3B30]" aria-hidden="true" />
            <span>
              {fmt(
                confirmKind === 'disable_cache'
                  ? aDict.confirmDisableCacheWarn
                  : aDict.confirmUnsyncedAccountWarn,
                { count: totalAccountUnsynced },
              )}
            </span>
          </div>
        ) : (
          <div className="ios-card p-4 text-[13px] leading-relaxed text-[#3A3A3C]">
            {confirmKind === 'switch_account'
              ? aDict.confirmCleanSwitchDesc
              : aDict.confirmCleanSignOutDesc}
          </div>
        )}
      </div>
    </SheetModal>
  );
}

export function AccountSyncPanel() {
  const { dict } = useI18n();
  const aDict = dict.settings.account;
  const {
    activeWorkspace,
    userProfile,
    staySignedIn,
    sessionExpired,
    missingDriveScope,
    syncState,
    unsyncedCount,
    syncMeta,
    lastSyncedAt,
    busyMessage,
    setStaySignedIn,
    syncActiveWorkspace,
    grantDrivePermission,
    reconnectGoogle,
    signInWithGoogle,
    signOut,
  } = useAppStore();

  const [confirmKind, setConfirmKind] = useState<AccountConfirmKind>(null);

  if (!activeWorkspace) return null;

  const isBusy = Boolean(busyMessage) || syncState === 'syncing';
  const totalAccountUnsynced = getTotalCachedUnsyncedCountForAccount(userProfile?.email, {
    workspaceId: activeWorkspace.id,
    unsyncedCount,
  });

  const displayName = (userProfile?.name || '').trim() || 'Google Account';
  const email = (userProfile?.email || '').trim();
  const avatarInitial = (displayName[0] || email[0] || 'G').toUpperCase();

  const handleStaySignedToggleClick = () => {
    if (isBusy) return;
    if (staySignedIn && totalAccountUnsynced > 0) {
      setConfirmKind('disable_cache');
      return;
    }
    setStaySignedIn(!staySignedIn);
  };

  const handleConfirmSheetAction = () => {
    const current = confirmKind;
    setConfirmKind(null);
    if (current === 'switch_account') {
      void signInWithGoogle({ switchAccount: true });
    } else if (current === 'sign_out') {
      signOut();
    } else if (current === 'disable_cache') {
      setStaySignedIn(false);
    }
  };

  return (
    <div data-testid="account-sync-panel" className="space-y-5">
      <h2 className="text-[20px] font-bold tracking-tight text-[#1C1C1E]">{aDict.title}</h2>

      <section>
        <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {aDict.secProfile}
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          <div className="flex items-center gap-3 px-4 py-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#007AFF]/12 text-[17px] font-bold text-[#007AFF]">
              {avatarInitial}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold text-[#1C1C1E]">{displayName}</div>
              {email && <div className="truncate text-[12.5px] text-[#8E8E93]">{email}</div>}
            </div>
          </div>

          <div className="grid grid-cols-2 divide-x divide-black/[0.06]">
            <button
              type="button"
              disabled={isBusy}
              data-account-switch-btn="true"
              onClick={() => setConfirmKind('switch_account')}
              className="flex items-center justify-center gap-1.5 px-3 py-3 text-[13.5px] font-semibold text-[#007AFF] transition hover:bg-black/[0.02] disabled:opacity-45"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span>{aDict.switchAccountBtn}</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              data-account-signout-btn="true"
              onClick={() => setConfirmKind('sign_out')}
              className="flex items-center justify-center gap-1.5 px-3 py-3 text-[13.5px] font-semibold text-[#FF3B30] transition hover:bg-[#FF3B30]/[0.04] disabled:opacity-45"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{aDict.signOutBtn}</span>
            </button>
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {aDict.secSyncHealth}
        </h3>
        <AccountSyncHealthCard
          syncState={syncState}
          sessionExpired={sessionExpired}
          missingDriveScope={missingDriveScope}
          unsyncedCount={unsyncedCount}
          pendingFiles={syncMeta.pendingAttachmentCount ?? 0}
          lastSyncedAt={lastSyncedAt}
          isBusy={isBusy}
          onSync={() => void syncActiveWorkspace()}
          onReconnect={() => void reconnectGoogle()}
          onGrantDrive={() => void grantDrivePermission()}
        />
      </section>

      <section>
        <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {aDict.secCachePref}
        </h3>
        <div className="ios-card space-y-2.5 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[14px] font-semibold text-[#1C1C1E]">{aDict.staySignedTitle}</div>
            <button
              type="button"
              role="switch"
              aria-checked={staySignedIn}
              data-account-stay-signed-switch="true"
              onClick={handleStaySignedToggleClick}
              className={`relative inline-flex h-[30px] w-[50px] shrink-0 items-center rounded-full p-0.5 transition ${
                staySignedIn ? 'bg-[#34C759]' : 'bg-[#E5E5EA]'
              }`}
            >
              <span
                className={`h-[26px] w-[26px] rounded-full bg-white shadow-sm transition-transform ${
                  staySignedIn ? 'translate-x-[20px]' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          <p className="text-[12.5px] leading-relaxed text-[#6E6E73]">{aDict.staySignedBody}</p>
          <p className="text-[11.5px] font-medium text-[#8E8E93]">{aDict.staySignedWarn}</p>
        </div>
      </section>

      <AccountConfirmModal
        confirmKind={confirmKind}
        totalAccountUnsynced={totalAccountUnsynced}
        onClose={() => setConfirmKind(null)}
        onConfirm={handleConfirmSheetAction}
      />
    </div>
  );
}
