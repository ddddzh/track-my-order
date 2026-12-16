import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { isStaySignedInEnabled, subscribeAuthStorageChanges } from './lib/google/auth';
import { syncDynamicWebAppManifest } from './lib/pwaManifest';
import { readFrame0HydrationCandidate, subscribeCrossTabCacheChanges } from './lib/snapshotCache';
import { parseWorkspaceLinkFromLocation } from './lib/workspaceUrl';
import { useI18n } from './i18n';
import { useAppStore } from './store/useAppStore';
import { AppShell } from './components/layout/AppShell';
import { lazyComponent } from './components/ui/LazyBoundary';
import { InboxView } from './components/views/InboxView';
import { OrdersView } from './components/views/OrdersView';

const ConnectScreen = lazyComponent(
  () => import('./components/workspace/ConnectScreen').then((m) => m.ConnectScreen),
  { fallback: <div className="min-h-screen bg-[#F2F2F7]" aria-busy="true" /> },
);
const SettingsView = lazyComponent(
  () => import('./components/views/SettingsView').then((m) => m.SettingsView),
  {
    fallback: (
      <div className="space-y-3 pt-2" aria-busy="true">
        <div className="h-24 animate-pulse rounded-2xl bg-white/75" />
        <div className="h-28 animate-pulse rounded-2xl bg-white/75" />
      </div>
    ),
  },
);
const OrderDetailSheet = lazyComponent(() =>
  import('./components/orders/OrderDetailSheet').then((m) => m.OrderDetailSheet),
);
const ShipmentDetailSheet = lazyComponent(() =>
  import('./components/orders/ShipmentDetailSheet').then((m) => m.ShipmentDetailSheet),
);
const ReturnDetailSheet = lazyComponent(() =>
  import('./components/orders/ReturnDetailSheet').then((m) => m.ReturnDetailSheet),
);
const OrderFormSheet = lazyComponent(() =>
  import('./components/forms/OrderFormSheet').then((m) => m.OrderFormSheet),
);
const GoogleConfigModal = lazyComponent(() =>
  import('./components/workspace/GoogleConfigModal').then((m) => m.GoogleConfigModal),
);
const ShareWorkspaceModal = lazyComponent(() =>
  import('./components/workspace/ShareWorkspaceModal').then((m) => m.ShareWorkspaceModal),
);

function useAppLifecycleEffects() {
  const {
    toastMessage,
    toastAction,
    restoreSessionIfPresent,
    checkSessionStatus,
    syncAuthFromOtherTab,
    applyCrossTabCacheUpdate,
    clearToast,
  } = useAppStore();

  useEffect(() => {
    void restoreSessionIfPresent();
  }, [restoreSessionIfPresent]);

  useEffect(() => {
    return subscribeAuthStorageChanges({
      onSessionRefreshed: (token) => syncAuthFromOtherTab({ kind: 'refreshed', token }),
      onSignedOut: () => syncAuthFromOtherTab({ kind: 'signed_out' }),
    });
  }, [syncAuthFromOtherTab]);

  useEffect(() => {
    return subscribeCrossTabCacheChanges((event) => {
      if (event.kind === 'updated') {
        void applyCrossTabCacheUpdate(event.accountEmail, event.workspaceId, event.revision);
      } else if (event.kind === 'cleared') {
        const nextStay = isStaySignedInEnabled();
        if (useAppStore.getState().staySignedIn !== nextStay) {
          useAppStore.setState({
            staySignedIn: nextStay,
            ...(nextStay ? {} : { rememberedAccount: null }),
          });
        }
      }
    });
  }, [applyCrossTabCacheUpdate]);

  useEffect(() => {
    let lastResumeCheckMs = 0;
    const triggerCoalescedCheck = () => {
      const now = Date.now();
      if (now - lastResumeCheckMs < 350) return;
      lastResumeCheckMs = now;
      checkSessionStatus();
    };
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        triggerCoalescedCheck();
      }
    };
    const handleFocus = () => triggerCoalescedCheck();
    const handleOnline = () => {
      lastResumeCheckMs = Date.now();
      checkSessionStatus();
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
    };
  }, [checkSessionStatus]);

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash;
      if (hash.includes('access_token=') || (!hash.startsWith('#/') && hash.includes('error='))) {
        return;
      }
      const link = parseWorkspaceLinkFromLocation(window.location.hash, window.location.search);
      if (!link) return;
      const state = useAppStore.getState();
      if (state.activeWorkspace?.id === link.sheetId) return;
      syncDynamicWebAppManifest(link, link.name);
      if (state.isAuthenticated) {
        const email = state.userProfile?.email || state.rememberedAccount?.email;
        const hasCachedTarget = Boolean(
          readFrame0HydrationCandidate({
            expectedAccountEmail: email,
            targetSheetId: link.sheetId,
            staySignedIn: state.staySignedIn,
          }),
        );
        if (!state.sessionExpired || hasCachedTarget) {
          void state.openGoogleWorkspaceByLink(link);
        } else {
          state.closeWorkspace();
          useAppStore.setState({ pendingLink: link });
          syncDynamicWebAppManifest(link, link.name);
        }
      } else {
        useAppStore.setState({ pendingLink: link });
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const durationMs = toastAction ? 9000 : 3200;
    const timer = window.setTimeout(() => clearToast(), durationMs);
    return () => window.clearTimeout(timer);
  }, [toastMessage, toastAction, clearToast]);
}

function AppGlobalNotifications({
  errorMessage,
  toastMessage,
  toastAction,
  closeLabel,
  onClearError,
  onClearToast,
}: {
  errorMessage: string | null;
  toastMessage: string | null;
  toastAction: { label: string; onAction: () => void } | null;
  closeLabel: string;
  onClearError: () => void;
  onClearToast: () => void;
}) {
  return (
    <>
      {errorMessage && (
        <div
          role="alert"
          className="fixed top-3 left-1/2 z-[70] flex w-[min(92vw,32rem)] -translate-x-1/2 items-start justify-between gap-3 rounded-2xl border border-[#FF3B30]/25 bg-[#FFF2F1]/95 px-4 py-3 text-[13px] text-[#B91C1C] shadow-xl backdrop-blur"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF3B30]" />
            <span className="break-words">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={onClearError}
            aria-label={closeLabel}
            className="rounded-full p-0.5 text-[#B91C1C] hover:bg-[#FF3B30]/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {toastMessage && (
        <div
          className={`fixed bottom-20 left-1/2 z-[70] flex -translate-x-1/2 bg-[#1C1C1E]/94 text-[13px] font-medium text-white shadow-xl backdrop-blur lg:bottom-6 ${
            toastAction
              ? 'w-[min(92vw,28rem)] items-start justify-between gap-3 rounded-2xl px-4 py-3'
              : 'max-w-[92vw] items-center gap-2.5 rounded-full px-4 py-2'
          }`}
        >
          <div className="flex min-w-0 items-start gap-2.5">
            {toastAction ? (
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0A84FF]" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34C759]" />
            )}
            <span className={toastAction ? 'break-words leading-snug' : 'truncate'}>
              {toastMessage}
            </span>
          </div>
          {toastAction && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const action = toastAction.onAction;
                  onClearToast();
                  action();
                }}
                className="shrink-0 rounded-full bg-[#0A84FF] px-3 py-1 text-[12px] font-semibold text-white transition hover:bg-[#007AFF]"
              >
                {toastAction.label}
              </button>
              <button
                type="button"
                onClick={onClearToast}
                aria-label={closeLabel}
                className="shrink-0 rounded-full p-1 text-white/70 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export default function App() {
  const { dict } = useI18n();
  const {
    activeTab,
    activeWorkspace,
    snapshot,
    isHydratingCache,
    selectedOrderId,
    activeShipmentId,
    activeReturnId,
    newOrderSheetOpen,
    configModalOpen,
    shareModalOpen,
    busyMessage,
    errorMessage,
    toastMessage,
    toastAction,
    setNewOrderSheetOpen,
    setConfigModalOpen,
    clearError,
    clearToast,
  } = useAppStore();

  useAppLifecycleEffects();

  return (
    <AppShell>
      {busyMessage && (
        <div className="mb-4">
          <div className="flex items-center gap-2.5 rounded-2xl bg-[#007AFF]/10 px-4 py-2.5 text-[13px] font-medium text-[#007AFF]">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span>{busyMessage}</span>
          </div>
        </div>
      )}

      {!activeWorkspace ? (
        <ConnectScreen />
      ) : isHydratingCache && !snapshot ? (
        <div className="space-y-3 pt-2" aria-busy="true">
          <div className="h-20 animate-pulse rounded-2xl bg-white/75" />
          <div className="h-24 animate-pulse rounded-2xl bg-white/75" />
          <div className="h-24 animate-pulse rounded-2xl bg-white/75" />
        </div>
      ) : activeTab === 'orders' ? (
        <OrdersView />
      ) : activeTab === 'settings' ? (
        <SettingsView />
      ) : (
        <InboxView />
      )}

      {selectedOrderId && <OrderDetailSheet />}
      {activeShipmentId && <ShipmentDetailSheet />}
      {activeReturnId && <ReturnDetailSheet />}
      {newOrderSheetOpen && (
        <OrderFormSheet open={newOrderSheetOpen} onClose={() => setNewOrderSheetOpen(false)} />
      )}
      {configModalOpen && (
        <GoogleConfigModal open={configModalOpen} onClose={() => setConfigModalOpen(false)} />
      )}
      {shareModalOpen && <ShareWorkspaceModal />}

      <AppGlobalNotifications
        errorMessage={errorMessage}
        toastMessage={toastMessage}
        toastAction={toastAction}
        closeLabel={dict.app.close}
        onClearError={clearError}
        onClearToast={clearToast}
      />
    </AppShell>
  );
}
