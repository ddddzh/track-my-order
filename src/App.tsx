import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import {
  getTokenExpiresInSeconds,
  subscribeAuthStorageChanges,
} from './lib/google/auth';
import { parseWorkspaceLinkFromLocation } from './lib/workspaceUrl';
import { useI18n } from './i18n';
import { useAppStore } from './store/useAppStore';
import { AppShell } from './components/layout/AppShell';
import { ConnectScreen } from './components/workspace/ConnectScreen';
import { GoogleConfigModal } from './components/workspace/GoogleConfigModal';
import { ShareWorkspaceModal } from './components/workspace/ShareWorkspaceModal';
import { InboxView } from './components/views/InboxView';
import { OrdersView } from './components/views/OrdersView';
import { SettingsView } from './components/views/SettingsView';
import { OrderDetailSheet } from './components/orders/OrderDetailSheet';
import { ShipmentDetailSheet } from './components/orders/ShipmentDetailSheet';
import { ReturnDetailSheet } from './components/orders/ReturnDetailSheet';
import { OrderFormSheet } from './components/forms/OrderFormSheet';

export default function App() {
  const { dict } = useI18n();
  const {
    activeTab,
    activeWorkspace,
    isAuthenticated,
    sessionExpired,
    newOrderSheetOpen,
    configModalOpen,
    busyMessage,
    errorMessage,
    toastMessage,
    restoreSessionIfPresent,
    checkSessionStatus,
    syncAuthFromOtherTab,
    setNewOrderSheetOpen,
    setConfigModalOpen,
    clearError,
    clearToast,
  } = useAppStore();

  useEffect(() => {
    void restoreSessionIfPresent();
  }, [restoreSessionIfPresent]);

  // Synchronize refreshed tokens & sign-outs across browser tabs
  useEffect(() => {
    return subscribeAuthStorageChanges({
      onSessionRefreshed: (token) => syncAuthFromOtherTab({ kind: 'refreshed', token }),
      onSignedOut: () => syncAuthFromOtherTab({ kind: 'signed_out' }),
    });
  }, [syncAuthFromOtherTab]);

  // Re-check session status when returning to a backgrounded tab or window
  useEffect(() => {
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        checkSessionStatus();
      }
    };
    const handleFocus = () => checkSessionStatus();
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleFocus);
    };
  }, [checkSessionStatus]);

  // Proactively mark session expired right when the 1-hour OAuth access token runs out
  useEffect(() => {
    if (!isAuthenticated || sessionExpired) return;
    let timerId: number | null = null;
    const schedule = () => {
      const remainingSec = getTokenExpiresInSeconds();
      if (remainingSec <= 0) {
        checkSessionStatus();
        return;
      }
      // Wake up right around the 15s expiry margin (capped at 60m to stay safe across timer clamping)
      const delayMs = Math.min(remainingSec * 1000 + 1000, 60 * 60 * 1000);
      timerId = window.setTimeout(() => {
        checkSessionStatus();
        if (useAppStore.getState().isAuthenticated && !useAppStore.getState().sessionExpired) {
          schedule();
        }
      }, delayMs);
    };
    schedule();
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isAuthenticated, sessionExpired, checkSessionStatus]);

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
      if (state.isAuthenticated) {
        void state.openGoogleWorkspaceByLink(link);
      } else {
        useAppStore.setState({ pendingLink: link });
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => clearToast(), 3200);
    return () => window.clearTimeout(timer);
  }, [toastMessage, clearToast]);

  return (
    <AppShell>
      {/* Inline Busy Banner */}
      {busyMessage && (
        <div className="mb-4">
          <div className="flex items-center gap-2.5 rounded-2xl bg-[#007AFF]/10 px-4 py-2.5 text-[13px] font-medium text-[#007AFF]">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span>{busyMessage}</span>
          </div>
        </div>
      )}

      {/* Main Routed View */}
      {!activeWorkspace ? (
        <ConnectScreen />
      ) : (
        <>
          {activeTab === 'orders' ? (
            <OrdersView />
          ) : activeTab === 'settings' ? (
            <SettingsView />
          ) : (
            <InboxView />
          )}
        </>
      )}

      {/* Global Order / Focused Shipment / Focused Return Drawers & New Order Sheet */}
      <OrderDetailSheet />
      <ShipmentDetailSheet />
      <ReturnDetailSheet />
      <OrderFormSheet
        open={newOrderSheetOpen}
        onClose={() => setNewOrderSheetOpen(false)}
      />

      {/* Google Cloud Config Modal */}
      <GoogleConfigModal
        open={configModalOpen}
        onClose={() => setConfigModalOpen(false)}
      />

      {/* Global Share Database Modal */}
      <ShareWorkspaceModal />

      {/* Global Floating Error Banner (above z-50 drawers so drawer/upload failures are never hidden) */}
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
            onClick={clearError}
            aria-label={dict.app.close}
            className="rounded-full p-0.5 text-[#B91C1C] hover:bg-[#FF3B30]/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* iOS Pill Toast */}
      {toastMessage && (
        <div className="fixed bottom-20 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#1C1C1E]/92 px-4 py-2 text-[13px] font-medium text-white shadow-xl backdrop-blur lg:bottom-6">
          <CheckCircle2 className="h-4 w-4 text-[#34C759]" />
          <span className="whitespace-nowrap">{toastMessage}</span>
        </div>
      )}
    </AppShell>
  );
}
