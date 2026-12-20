import { AlertTriangle, KeyRound } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

export function SyncPermissionBanners() {
  const { dict, fmt } = useI18n();
  const {
    activeWorkspace,
    missingDriveScope,
    syncState,
    unsyncedCount,
    busyMessage,
    grantDrivePermission,
    syncActiveWorkspace,
    discardLocalChangesAndLoadRemote,
  } = useAppStore();

  if (!activeWorkspace || activeWorkspace.mode !== 'google') {
    return null;
  }

  const isBusy = syncState === 'syncing' || Boolean(busyMessage);

  if (missingDriveScope) {
    const bannerText =
      unsyncedCount > 0
        ? fmt(dict.sync.missingDriveScopeBannerUnsynced, { count: unsyncedCount })
        : dict.sync.missingDriveScopeBanner;

    return (
      <div
        data-drive-scope-banner="true"
        className="pt-safe sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2.5 border-b border-[#FF9500]/25 bg-[#FFF7ED] px-4 py-2.5 text-[12.5px] font-medium text-[#9A3412]"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 shrink-0 text-[#EA580C]" aria-hidden="true" />
          <span>{bannerText}</span>
        </div>
        <button
          type="button"
          disabled={isBusy}
          data-drive-banner-grant-btn="true"
          onClick={() => void grantDrivePermission()}
          className="rounded-full bg-[#007AFF] px-3.5 py-1 text-[12px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-50"
        >
          {dict.sync.grantDriveBannerBtn}
        </button>
      </div>
    );
  }

  if (syncState === 'permission_denied' && unsyncedCount > 0) {
    return (
      <div
        data-permission-denied-banner="true"
        className="pt-safe sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2.5 border-b border-[#FF9500]/25 bg-[#FFF7ED] px-4 py-2.5 text-[12.5px] font-medium text-[#9A3412]"
      >
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" aria-hidden="true" />
          <div className="space-y-0.5">
            <div>{fmt(dict.sync.permissionDeniedTitle, { count: unsyncedCount })}</div>
            <div className="text-[11.5px] font-normal text-[#B45309]">
              {dict.sync.permissionDeniedOwnerHint}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void syncActiveWorkspace()}
            className="rounded-full bg-[#EA580C] px-3 py-1 text-[12px] font-semibold text-white shadow-sm disabled:opacity-50"
          >
            {dict.sync.permissionDeniedRetry}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void discardLocalChangesAndLoadRemote()}
            className="rounded-full bg-black/[0.06] px-3 py-1 text-[12px] font-semibold text-[#7C2D12] disabled:opacity-50"
          >
            {dict.sync.permissionDeniedDiscard}
          </button>
        </div>
      </div>
    );
  }

  return null;
}
