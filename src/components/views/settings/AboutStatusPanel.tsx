import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Table2,
} from 'lucide-react';
import type { DatabaseSnapshot } from '../../../types/domain';
import {
  APP_VERSION,
  detectAppRuntimeMode,
  isIosBrowserNotInstalled,
  type AppRuntimeMode,
} from '../../../lib/platform';
import { getWorkspaceDisplayName } from '../../../lib/workspaceUrl';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import { lazyComponent } from '../../ui/LazyBoundary';

const DatabaseInspector = lazyComponent(
  () => import('../../workspace/DatabaseInspector').then((m) => m.DatabaseInspector),
);

export interface AboutStatusPanelProps {
  /** Optional runtime override for deterministic SSR testing */
  runtimeModeOverride?: AppRuntimeMode;
  /** Optional initial diagnostics expanded state for deterministic SSR testing */
  defaultDiagnosticsOpen?: boolean;
}

function resolveRuntimeLabel(
  mode: AppRuntimeMode,
  abDict: ReturnType<typeof useI18n>['dict']['settings']['about'],
): string {
  if (mode === 'ios_pwa') return abDict.runtimeIosPwa;
  if (mode === 'ios_browser') return abDict.runtimeIosBrowser;
  if (mode === 'standalone') return abDict.runtimeStandalone;
  return abDict.runtimeDesktop;
}

function AboutDiagnosticsSection({
  snapshot,
  staySignedIn,
  unsyncedCount,
  pendingFiles,
  defaultOpen,
}: {
  snapshot: DatabaseSnapshot;
  staySignedIn: boolean;
  unsyncedCount: number;
  pendingFiles: number;
  defaultOpen: boolean;
}) {
  const { dict, fmt } = useI18n();
  const abDict = dict.settings.about;
  const [diagOpen, setDiagOpen] = useState(defaultOpen);
  const [rawPreviewOpen, setRawPreviewOpen] = useState(false);

  const migrationStatus = snapshot.schemaMigrationStatus?.status;
  const mismatchCount = snapshot.schemaMigrationStatus?.mismatches?.length ?? 0;
  let diagHeadersLine = abDict.diagHeadersOk;
  if (migrationStatus === 'header_validation_failed') {
    diagHeadersLine = fmt(abDict.diagHeadersMismatch, { count: Math.max(1, mismatchCount) });
  } else if (migrationStatus === 'read_only_legacy') {
    diagHeadersLine = abDict.diagHeadersLegacy;
  }

  const pendingRows = Math.max(0, unsyncedCount - pendingFiles);
  const diagQueueLine =
    unsyncedCount > 0
      ? fmt(abDict.diagQueuePending, {
          total: unsyncedCount,
          rows: pendingRows,
          files: pendingFiles,
        })
      : abDict.diagQueueClean;

  return (
    <section>
      <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {abDict.secDiagnostics}
      </h3>
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        <button
          type="button"
          aria-expanded={diagOpen}
          data-about-diagnostics-toggle="true"
          onClick={() => setDiagOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left text-[13.5px] font-medium text-[#1C1C1E] hover:bg-black/[0.02]"
        >
          <span className="flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#34C759]" aria-hidden="true" />
            <span>{abDict.diagToggleLabel}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[12px] font-semibold text-[#007AFF]">
            <span>{diagOpen ? abDict.collapseBtn : abDict.expandBtn}</span>
            {diagOpen ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
        </button>

        {diagOpen && (
          <div data-about-diagnostics-body="true" className="space-y-3 bg-[#F9F9FB] p-4">
            <ul className="space-y-1.5 font-mono text-[12px] leading-relaxed text-[#3A3A3C]">
              <li>• {diagHeadersLine}</li>
              <li>• {diagQueueLine}</li>
              <li>• {staySignedIn ? abDict.diagCacheOn : abDict.diagCacheOff}</li>
              <li>• {abDict.diagRawActive}</li>
            </ul>

            <button
              type="button"
              data-about-raw-inspector-toggle="true"
              onClick={() => setRawPreviewOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#007AFF] ring-1 ring-black/[0.08] hover:bg-[#F2F2F7]"
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{rawPreviewOpen ? abDict.rawInspectorHide : abDict.rawInspectorShow}</span>
            </button>

            {rawPreviewOpen && <DatabaseInspector />}
          </div>
        )}
      </div>
    </section>
  );
}

export function AboutStatusPanel({
  runtimeModeOverride,
  defaultDiagnosticsOpen = false,
}: AboutStatusPanelProps) {
  const { dict, fmt } = useI18n();
  const abDict = dict.settings.about;
  const { activeWorkspace, snapshot, staySignedIn, unsyncedCount, syncMeta } = useAppStore();

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);

  if (!activeWorkspace || !snapshot) return null;

  const runtimeMode = runtimeModeOverride ?? detectAppRuntimeMode();
  const showIosInstallGuide =
    runtimeModeOverride !== undefined
      ? runtimeModeOverride === 'ios_browser'
      : isIosBrowserNotInstalled();

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateNotice(null);
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting) {
            setUpdateNotice(abDict.updateReadyToast);
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            return;
          }
        }
      }
      setUpdateNotice(fmt(abDict.upToDateToast, { version: APP_VERSION }));
    } catch {
      setUpdateNotice(fmt(abDict.upToDateToast, { version: APP_VERSION }));
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div data-testid="about-status-panel" className="space-y-5">
      <h2 className="text-[20px] font-bold tracking-tight text-[#1C1C1E]">{abDict.title}</h2>

      <section>
        <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {abDict.secVersion}
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden text-[13.5px]">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-[#8E8E93]">{dict.settings.versionLabel}</span>
              <span
                data-settings-app-version="true"
                className="font-mono text-[13px] font-semibold tabular-nums text-[#1C1C1E]"
              >
                v{APP_VERSION}
              </span>
            </div>
            <button
              type="button"
              disabled={checkingUpdate}
              data-about-check-update="true"
              onClick={() => void handleCheckUpdate()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF]/10 px-3 py-1 text-[12px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/18 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${checkingUpdate ? 'animate-spin' : ''}`} />
              <span>{checkingUpdate ? abDict.checkingUpdateBtn : abDict.checkUpdateBtn}</span>
            </button>
          </div>

          {updateNotice && (
            <div
              data-about-update-notice="true"
              className="flex items-center gap-2 bg-[#34C759]/[0.08] px-4 py-2 text-[12px] font-medium text-[#146C2E]"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34C759]" aria-hidden="true" />
              <span>{updateNotice}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-[#8E8E93]">{abDict.schemaLabel}</span>
            <span className="font-mono text-[12.5px] font-medium text-[#1C1C1E]">
              {fmt(abDict.schemaValue, { version: snapshot.meta.schema_version })}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-[#8E8E93]">{abDict.runtimeLabel}</span>
            <span data-about-runtime-mode={runtimeMode} className="font-medium text-[#1C1C1E]">
              {resolveRuntimeLabel(runtimeMode, abDict)}
            </span>
          </div>
        </div>
      </section>

      {showIosInstallGuide && (
        <section data-about-ios-pwa-guide="true">
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {abDict.secPwaGuide}
          </h3>
          <div className="ios-card p-4 text-[13px] leading-relaxed text-[#6E6E73]">
            <div className="flex items-start gap-2.5">
              <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
              <div>
                <p className="font-semibold text-[#1C1C1E]">
                  {fmt(abDict.pwaGuideTitle, { name: getWorkspaceDisplayName(activeWorkspace) })}
                </p>
                <p className="mt-1">{abDict.pwaGuideBody}</p>
              </div>
            </div>
          </div>
        </section>
      )}

      <AboutDiagnosticsSection
        snapshot={snapshot}
        staySignedIn={staySignedIn}
        unsyncedCount={unsyncedCount}
        pendingFiles={syncMeta.pendingAttachmentCount ?? 0}
        defaultOpen={defaultDiagnosticsOpen}
      />
    </div>
  );
}
