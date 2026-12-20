import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAppStoreForTests } from './testCleanupHelpers';
import { createSeedDemoDatabase } from '../demoData';
import { createEmptySyncMeta } from '../snapshotCache';
import { createMemoryWorkspaceDescriptor } from '../../services/workspaceService';
import { finalizeFlushStateAndNotices } from '../../store/flushSteps';
import { useAppStore } from '../../store/useAppStore';
import type { AppState, StoreSet } from '../../store/storeTypes';
import { AppNotifications } from '../../components/ui/AppNotifications';
import {
  ACTION_TOAST_DURATION_MS,
  buildNotificationMotionStyle,
  computeNotificationDragOffset,
  computeNotificationDragOpacity,
  computeRemainingDurationOnPause,
  computeResumedDurationMs,
  createInitialPresenceState,
  DEFAULT_TOAST_DURATION_MS,
  derivePresenceTransition,
  EXIT_FALLBACK_TIMEOUT_MS,
  isInteractiveNotificationTarget,
  MIN_RESUME_DURATION_MS,
  resolveToastDurationMs,
  shouldDismissOnSwipeEnd,
  SWIPE_DISMISS_FLICK_OFFSET_PX,
  SWIPE_DISMISS_OFFSET_PX,
  SWIPE_DISMISS_VELOCITY_PX_PER_MS,
} from '../../components/ui/notifications/useNotificationMotion';

const REPO_ROOT = resolve(__dirname, '../../..');

// Tailwind v3.4 default opacity scale + custom extensions declared in tailwind.config.js
const ALLOWED_TAILWIND_OPACITIES = new Set([
  '0',
  '5',
  '8',
  '10',
  '12',
  '14',
  '15',
  '16',
  '18',
  '20',
  '22',
  '25',
  '30',
  '35',
  '40',
  '45',
  '50',
  '55',
  '60',
  '65',
  '70',
  '75',
  '80',
  '85',
  '90',
  '92',
  '95',
  '100',
]);

function setupMemoryStore() {
  const snapshot = createSeedDemoDatabase();
  const ws = createMemoryWorkspaceDescriptor();
  useAppStore.setState({
    activeTab: 'inbox',
    activeWorkspace: ws,
    snapshot,
    baseSnapshot: snapshot,
    syncMeta: createEmptySyncMeta(),
    entities: snapshot.entities ?? [],
    busyMessage: null,
    errorMessage: null,
    toastMessage: null,
    toastAction: null,
    toastSeq: 0,
  });
  return { ws, snapshot };
}

describe('AppNotifications rendering, Scheme 3 visual contract, ARIA & CSS animations', () => {
  it('renders nothing when both errorMessage and toastMessage are null', () => {
    const html = renderToStaticMarkup(
      createElement(AppNotifications, {
        errorMessage: null,
        toastMessage: null,
        toastAction: null,
        toastSeq: 0,
        closeLabel: 'Close',
        onClearError: vi.fn(),
        onClearToast: vi.fn(),
      }),
    );
    expect(html).toBe('');
  });

  it('renders Scheme 3 success pastel pill at top z-[90] with polite status ARIA and natural wrapping (no close button)', () => {
    const longMsg = '商品已更新，图片已自动同步至其余 3 个同款尺码，支持自然换行显示完整内容';
    const html = renderToStaticMarkup(
      createElement(AppNotifications, {
        errorMessage: null,
        toastMessage: longMsg,
        toastAction: null,
        toastSeq: 1,
        closeLabel: '关闭',
        onClearError: vi.fn(),
        onClearToast: vi.fn(),
      }),
    );

    expect(html).toContain('pt-notification-safe');
    expect(html).toContain('fixed inset-x-0 top-0 z-[90]');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('bg-[#ECFDF5]');
    expect(html).toContain('text-[#065F46]');
    expect(html).toContain('bg-[#10B981]');
    expect(html).toContain('rounded-full');
    expect(html).toContain('break-words');
    expect(html).not.toContain('truncate');
    expect(html).toContain('animate-notification-in');
    expect(html).toContain(longMsg);
    expect(html).not.toContain('<button');
  });

  it('renders Scheme 3 action pastel card with blue palette, action button, and accessible close button', () => {
    const html = renderToStaticMarkup(
      createElement(AppNotifications, {
        errorMessage: null,
        toastMessage: '「UPS 包裹 #2」已在其他设备删除',
        toastAction: { label: '重新恢复', onAction: vi.fn() },
        toastSeq: 2,
        closeLabel: '关闭',
        onClearError: vi.fn(),
        onClearToast: vi.fn(),
      }),
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('bg-[#EFF6FF]');
    expect(html).toContain('text-[#1E40AF]');
    expect(html).toContain('bg-[#2563EB]');
    expect(html).toContain('rounded-2xl');
    expect(html).toContain('重新恢复');
    expect(html).toContain('aria-label="关闭"');
  });

  it('renders Scheme 3 error pastel alert card and stacks cleanly above toast inside the unified top container', () => {
    const html = renderToStaticMarkup(
      createElement(AppNotifications, {
        errorMessage: '同步失败：网络中断，请稍后重试',
        toastMessage: '已标记送达',
        toastAction: null,
        toastSeq: 3,
        closeLabel: '关闭',
        onClearError: vi.fn(),
        onClearToast: vi.fn(),
      }),
    );

    const alertIdx = html.indexOf('role="alert"');
    const statusIdx = html.indexOf('role="status"');
    expect(alertIdx).toBeGreaterThan(-1);
    expect(statusIdx).toBeGreaterThan(alertIdx);
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain('bg-[#FEF2F2]');
    expect(html).toContain('text-[#991B1B]');
    expect(html).toContain('bg-[#DC2626]');
    expect(html).toContain('gap-2');
    expect(html).toContain('同步失败：网络中断，请稍后重试');
    expect(html).toContain('已标记送达');
  });

  it('enforces valid Tailwind opacity tokens and exact iOS spring / exit / reduced-motion CSS contracts', () => {
    const compSource = readFileSync(
      resolve(REPO_ROOT, 'src/components/ui/AppNotifications.tsx'),
      'utf8',
    );
    const appSource = readFileSync(resolve(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const cssSource = readFileSync(resolve(REPO_ROOT, 'src/index.css'), 'utf8');

    // Guard against the historical bg-[#1C1C1E]/94 bug and any undefined Tailwind opacity suffix
    expect(compSource).not.toContain('/94');
    expect(appSource).not.toContain('/94');
    const opacityMatches = Array.from(
      compSource.matchAll(/\b(?:bg|text|border|ring|from|to|via)-\[[^\]]+\]\/(\d+)\b/g),
    );
    for (const match of opacityMatches) {
      expect(ALLOWED_TAILWIND_OPACITIES.has(match[1])).toBe(true);
    }

    // Safe area & iOS spring keyframes + unified exit + reduced motion fallback
    expect(cssSource).toContain('.pt-notification-safe');
    expect(cssSource).toContain('padding-top: calc(env(safe-area-inset-top, 0px) + 12px)');
    expect(cssSource).toContain('@keyframes notificationSpringIn');
    expect(cssSource).toContain('translate3d(0, calc(-100% - 22px), 0) scale(0.94)');
    expect(cssSource).toContain('translate3d(0, 3px, 0) scale(1.01)');
    expect(cssSource).toContain('notificationSpringIn 380ms cubic-bezier(0.22, 1, 0.36, 1)');
    expect(cssSource).toContain('@keyframes notificationSlideOutUp');
    expect(cssSource).toContain('translate3d(0, calc(-100% - 24px), 0)');
    expect(cssSource).toContain('notificationSlideOutUp 205ms cubic-bezier(0.4, 0, 1, 1)');
    expect(cssSource).toContain('@media (prefers-reduced-motion: reduce)');
    expect(cssSource).toContain('notificationFadeIn');
    expect(cssSource).toContain('notificationFadeOut');
  });
});

describe('useNotificationMotion pure countdown, swipe gesture, and presence state machine helpers', () => {
  it('computes toast durations, pause subtraction, and >= 1200ms resume floor accurately', () => {
    expect(resolveToastDurationMs(false)).toBe(DEFAULT_TOAST_DURATION_MS);
    expect(resolveToastDurationMs(true)).toBe(ACTION_TOAST_DURATION_MS);
    expect(DEFAULT_TOAST_DURATION_MS).toBe(3200);
    expect(ACTION_TOAST_DURATION_MS).toBe(9000);
    expect(MIN_RESUME_DURATION_MS).toBe(1200);
    expect(EXIT_FALLBACK_TIMEOUT_MS).toBeGreaterThanOrEqual(205);

    expect(computeRemainingDurationOnPause(3200, 1000, 1700)).toBe(2500);
    expect(computeRemainingDurationOnPause(500, 1000, 2200)).toBe(0);
    expect(computeRemainingDurationOnPause(3200, 2000, 1500)).toBe(3200);

    // Resuming with < 1200ms left extends to 1200ms; > 1200ms is preserved untouched
    expect(computeResumedDurationMs(350)).toBe(1200);
    expect(computeResumedDurationMs(0)).toBe(1200);
    expect(computeResumedDurationMs(2400)).toBe(2400);
  });

  it('tracks upward drag 1:1, damps downward rubber-band rebound, and evaluates swipe-up dismiss thresholds', () => {
    expect(computeNotificationDragOffset(0)).toBe(0);
    expect(computeNotificationDragOffset(-24)).toBe(-24);
    expect(computeNotificationDragOffset(-240)).toBe(-160);
    expect(computeNotificationDragOffset(Number.NaN)).toBe(0);

    const smallDown = computeNotificationDragOffset(12);
    const largeDown = computeNotificationDragOffset(120);
    expect(smallDown).toBeGreaterThan(0);
    expect(smallDown).toBeLessThan(12);
    expect(largeDown).toBeLessThanOrEqual(22);

    expect(computeNotificationDragOpacity(0)).toBe(1);
    expect(computeNotificationDragOpacity(10)).toBe(1);
    expect(computeNotificationDragOpacity(-55)).toBeCloseTo(0.5, 2);
    expect(computeNotificationDragOpacity(-200)).toBe(0.35);

    expect(shouldDismissOnSwipeEnd(SWIPE_DISMISS_OFFSET_PX, 0)).toBe(true);
    expect(shouldDismissOnSwipeEnd(-45, -0.05)).toBe(true);
    expect(
      shouldDismissOnSwipeEnd(SWIPE_DISMISS_FLICK_OFFSET_PX, SWIPE_DISMISS_VELOCITY_PX_PER_MS),
    ).toBe(true);
    expect(shouldDismissOnSwipeEnd(-16, -0.1)).toBe(false);
    expect(shouldDismissOnSwipeEnd(10, -0.8)).toBe(false);
  });

  it('detects interactive child targets so tapping action/close buttons is never hijacked by swipe', () => {
    expect(isInteractiveNotificationTarget(null)).toBe(false);
    expect(isInteractiveNotificationTarget({ closest: () => ({}) } as unknown as EventTarget)).toBe(
      true,
    );
    expect(isInteractiveNotificationTarget({ closest: () => null } as unknown as EventTarget)).toBe(
      false,
    );
  });

  it('drives presence lifecycle: enter -> exit preserving rendered content -> interrupt exit on new/repeated message', () => {
    const s0 = createInitialPresenceState<string>(null, null);
    expect(s0).toMatchObject({ rendered: null, phase: 'idle', mountNonce: 0 });

    // Message arrives -> enters
    const s1 = derivePresenceTransition(s0, 'Saved', '1:Saved');
    expect(s1).toMatchObject({ rendered: 'Saved', phase: 'entering', mountNonce: 1 });

    // Same prop re-render -> referentially identical (no loop / no restart)
    expect(derivePresenceTransition(s1, 'Saved', '1:Saved')).toBe(s1);

    // Same text repeated with incremented toastSeq -> bumps mountNonce & replays enter
    const s2 = derivePresenceTransition({ ...s1, phase: 'open' }, 'Saved', '2:Saved');
    expect(s2).toMatchObject({ rendered: 'Saved', phase: 'entering', mountNonce: 2 });

    // Swipe-initiated exit -> clearing prop preserves rendered content, mountNonce, and swipe exitOrigin
    const swipingExit = {
      ...s2,
      phase: 'exiting' as const,
      exitOrigin: { offsetY: -36, opacity: 0.67 },
    };
    const s3 = derivePresenceTransition(swipingExit, null, null);
    expect(s3).toMatchObject({
      rendered: 'Saved',
      phase: 'exiting',
      mountNonce: 2,
      exitOrigin: { offsetY: -36, opacity: 0.67 },
      lastPropNonNull: false,
    });

    // Mid-exit interruption by new (or identical after null) message -> immediately re-enters with fresh mountNonce
    const s4 = derivePresenceTransition(s3, 'Saved', '3:Saved');
    expect(s4).toMatchObject({
      rendered: 'Saved',
      phase: 'entering',
      mountNonce: 3,
      exitOrigin: { offsetY: 0, opacity: 1 },
      lastPropNonNull: true,
    });
  });

  it('builds seamless CSS styles across entering, dragging, open rebound, and exiting states', () => {
    expect(
      buildNotificationMotionStyle({
        phase: 'entering',
        isDragging: false,
        dragOffsetY: 0,
        dragOpacity: 1,
        exitOrigin: { offsetY: 0, opacity: 1 },
      }),
    ).toBeUndefined();

    expect(
      buildNotificationMotionStyle({
        phase: 'open',
        isDragging: true,
        dragOffsetY: -20,
        dragOpacity: 0.818,
        exitOrigin: { offsetY: 0, opacity: 1 },
      }),
    ).toEqual({
      transform: 'translate3d(0, -20px, 0)',
      opacity: 0.818,
      transition: 'none',
    });

    const exitStyle = buildNotificationMotionStyle({
      phase: 'exiting',
      isDragging: false,
      dragOffsetY: 0,
      dragOpacity: 1,
      exitOrigin: { offsetY: -40, opacity: 0.636 },
    }) as Record<string, string>;
    expect(exitStyle['--notification-exit-y']).toBe('-40px');
    expect(exitStyle['--notification-exit-opacity']).toBe('0.636');
  });
});

describe('useAppStore toastSeq increment & silent background sync non-retrigger guarantees', () => {
  beforeEach(() => {
    setupMemoryStore();
  });

  afterEach(() => {
    resetAppStoreForTests();
  });

  it('increments toastSeq on every consecutive write of identical toastMessage and never on clearToast or unrelated updates', async () => {
    const orderId = useAppStore.getState().snapshot!.orders[0].order_id;
    expect(useAppStore.getState().toastSeq).toBe(0);

    await useAppStore.getState().updateOrder(orderId, { notes: 'first save' });
    const firstMsg = useAppStore.getState().toastMessage;
    const firstSeq = useAppStore.getState().toastSeq;
    expect(firstMsg).toBeTruthy();
    expect(firstSeq).toBe(1);

    // Repeating the exact same operation produces the same toastMessage text but MUST bump toastSeq
    await useAppStore.getState().updateOrder(orderId, { notes: 'second save' });
    expect(useAppStore.getState().toastMessage).toBe(firstMsg);
    expect(useAppStore.getState().toastSeq).toBe(2);

    // Unrelated state updates must NOT bump toastSeq
    useAppStore.getState().setActiveTab('orders');
    useAppStore.getState().setNewOrderSheetOpen(true);
    useAppStore.getState().clearError();
    expect(useAppStore.getState().toastSeq).toBe(2);

    // clearToast clears message & action without bumping toastSeq
    useAppStore.getState().clearToast();
    expect(useAppStore.getState().toastMessage).toBeNull();
    expect(useAppStore.getState().toastAction).toBeNull();
    expect(useAppStore.getState().toastSeq).toBe(2);
  });

  it('does not re-emit toastMessage or bump toastSeq during silent background flush with no merge notices', async () => {
    const { ws, snapshot } = setupMemoryStore();
    const undoAction = { label: 'Restore', onAction: vi.fn() };
    useAppStore.setState({
      toastMessage: 'Existing action notice',
      toastAction: undoAction,
      toastSeq: 5,
    });

    const capturedPatches: Array<Partial<AppState>> = [];
    const spyingSet: StoreSet = (partial) => {
      if (typeof partial === 'function') {
        const next = partial(useAppStore.getState());
        capturedPatches.push(next);
        useAppStore.setState(next);
        return;
      }
      capturedPatches.push(partial);
      if (
        'toastMessage' in partial &&
        typeof partial.toastMessage === 'string' &&
        partial.toastMessage.trim().length > 0
      ) {
        useAppStore.setState((s) => ({ ...partial, toastSeq: s.toastSeq + 1 }));
      } else {
        useAppStore.setState(partial);
      }
    };

    await finalizeFlushStateAndNotices({
      set: spyingSet,
      get: useAppStore.getState,
      persistCurrentBundleToCache: async () => undefined,
      finalWs: ws,
      confirmedRemoteSnap: snapshot,
      currentQueuedList: [],
      uxNotices: [],
      allUploadFailures: [],
      initialCapturedSeq: 0,
      initialQueuedIds: new Set(),
      email: 'test@example.com',
      silent: true,
    });

    // Silent flush with no notices must omit toastMessage completely and preserve existing toast + seq
    expect(capturedPatches.every((p) => !('toastMessage' in p))).toBe(true);
    expect(useAppStore.getState().toastMessage).toBe('Existing action notice');
    expect(useAppStore.getState().toastAction).toBe(undoAction);
    expect(useAppStore.getState().toastSeq).toBe(5);

    // Non-silent manual sync DOES emit refreshed toast and bump toastSeq
    await finalizeFlushStateAndNotices({
      set: spyingSet,
      get: useAppStore.getState,
      persistCurrentBundleToCache: async () => undefined,
      finalWs: ws,
      confirmedRemoteSnap: snapshot,
      currentQueuedList: [],
      uxNotices: [],
      allUploadFailures: [],
      initialCapturedSeq: 0,
      initialQueuedIds: new Set(),
      email: 'test@example.com',
      silent: false,
    });
    expect(useAppStore.getState().toastSeq).toBe(6);
    expect(useAppStore.getState().toastAction).toBeNull();
  });

  it('does not re-emit toastMessage or wipe toastAction when silentSuccessToast attachment upload succeeds', async () => {
    const { snapshot } = setupMemoryStore();
    const order = snapshot.orders[0];
    const existingAction = { label: 'Undo', onAction: vi.fn() };
    useAppStore.setState({
      toastMessage: 'Status updated',
      toastAction: existingAction,
      toastSeq: 9,
    });

    const fakeFile = new File([new Uint8Array([1, 2, 3, 4])], 'proof.png', { type: 'image/png' });
    const res = await useAppStore.getState().uploadAttachments(
      order.order_id,
      [
        {
          file: fakeFile,
          targetType: 'order',
          targetId: order.order_id,
          category: 'order_screenshot',
        },
      ],
      { silentSuccessToast: true },
    );

    expect(res.uploaded).toHaveLength(1);
    expect(res.failed).toHaveLength(0);
    expect(useAppStore.getState().toastMessage).toBe('Status updated');
    expect(useAppStore.getState().toastAction).toBe(existingAction);
    expect(useAppStore.getState().toastSeq).toBe(9);
  });

  it('contains zero silent get().toastMessage re-echo paths across flushSteps, attachmentsCrudSlice, and workspaceDiscoverySlice', () => {
    const watchedFiles = [
      'src/store/flushSteps.ts',
      'src/store/slices/attachmentsCrudSlice.ts',
      'src/store/slices/workspaceDiscoverySlice.ts',
    ];
    for (const rel of watchedFiles) {
      const source = readFileSync(resolve(REPO_ROOT, rel), 'utf8');
      expect(source).not.toMatch(/get\(\)\.toastMessage/);
    }
  });
});
