import { useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import { isStaySignedInEnabled, subscribeAuthStorageChanges } from './lib/google/auth';
import { syncDynamicWebAppManifest } from './lib/pwaManifest';
import { readFrame0HydrationCandidate, subscribeCrossTabCacheChanges } from './lib/snapshotCache';
import { parseWorkspaceLinkFromLocation } from './lib/workspaceUrl';
import { useI18n } from './i18n';
import { useAppStore } from './store/useAppStore';
import { AppShell } from './components/layout/AppShell';
import { AppNotifications } from './components/ui/AppNotifications';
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
const ShareWorkspaceModal = lazyComponent(() =>
  import('./components/workspace/ShareWorkspaceModal').then((m) => m.ShareWorkspaceModal),
);

function useAppLifecycleEffects() {
  const {
    restoreSessionIfPresent,
    checkSessionStatus,
    syncAuthFromOtherTab,
    applyCrossTabCacheUpdate,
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
        if ((!state.sessionExpired && !state.missingDriveScope) || hasCachedTarget) {
          void state.openGoogleWorkspaceByLink(link);
        } else {
          if (state.activeWorkspace) {
            state.closeWorkspace();
          }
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
    shareModalOpen,
    busyMessage,
    errorMessage,
    toastMessage,
    toastAction,
    toastSeq,
    setNewOrderSheetOpen,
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
      {shareModalOpen && <ShareWorkspaceModal />}

      <AppNotifications
        errorMessage={errorMessage}
        toastMessage={toastMessage}
        toastAction={toastAction}
        toastSeq={toastSeq}
        closeLabel={dict.app.close}
        onClearError={clearError}
        onClearToast={clearToast}
      />
    </AppShell>
  );
}
