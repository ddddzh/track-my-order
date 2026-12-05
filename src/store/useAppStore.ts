import { create } from 'zustand';
import type {
  AttachmentCategory,
  AttachmentTargetType,
  DatabaseSnapshot,
  GoogleUserProfile,
  ItemDecision,
  ItemRecord,
  ReturnStatus,
  ShipmentStatus,
  WorkspaceDescriptor,
} from '../types/domain';
import {
  consumeOAuthRedirectHash,
  getCachedSession,
  preloadGisScript,
  requestGoogleAccessToken,
  signOutGoogle,
} from '../lib/google/auth';
import { pickDriveFolder, pickDriveSpreadsheet } from '../lib/google/picker';
import {
  createDemoWorkspaceDescriptor,
  createGoogleFolderWorkspace,
  createQuickGoogleFolderWorkspace,
  DEMO_WORKSPACE_ID,
  listGoogleAppWorkspaces,
  loadDemoSnapshot,
  loadRecentWorkspaces,
  openGoogleWorkspace,
  persistAddItemsToOrder,
  persistCreateReturnWithBinding,
  persistCreateShipmentWithBinding,
  persistDeleteItems,
  persistDeleteOrderCascade,
  persistDeleteReturn,
  persistDeleteShipment,
  persistImportedMarkdownOrders,
  persistItemDecisions,
  persistNewOrder,
  persistReturnStatusChange,
  persistShipmentStatusChange,
  persistUpdateItem,
  persistUpdateOrder,
  persistUpdateReturn,
  persistUpdateShipment,
  persistUploadItemImage,
  persistUploadOrderAttachment,
  resetDemoSnapshot,
  saveDemoSnapshot,
  type NewItemInput,
  type NewOrderInput,
} from '../services/workspaceService';
import type { ParsedMarkdownOrder } from '../lib/markdownImporter';

export type ActiveTab = 'inbox' | 'orders' | 'refunds' | 'settings';

interface AppState {
  // Navigation & Global Sheets
  activeTab: ActiveTab;
  selectedOrderId: string | null;
  newOrderSheetOpen: boolean;
  importSheetOpen: boolean;
  configModalOpen: boolean;

  // Auth
  isAuthenticated: boolean;
  userProfile: GoogleUserProfile | null;
  sessionExpired: boolean;

  // Workspaces
  discoveredWorkspaces: WorkspaceDescriptor[];
  recentWorkspaces: WorkspaceDescriptor[];
  activeWorkspace: WorkspaceDescriptor | null;
  snapshot: DatabaseSnapshot | null;

  // UI feedback
  busyMessage: string | null;
  errorMessage: string | null;
  toastMessage: string | null;

  // UI setters
  setActiveTab: (tab: ActiveTab) => void;
  setSelectedOrderId: (id: string | null) => void;
  setNewOrderSheetOpen: (open: boolean) => void;
  setImportSheetOpen: (open: boolean) => void;
  setConfigModalOpen: (open: boolean) => void;
  clearError: () => void;
  clearToast: () => void;

  // Auth & Workspace Lifecycle
  restoreSessionIfPresent: () => Promise<void>;
  signInWithGoogle: (preferRedirect?: boolean) => Promise<void>;
  reconnectGoogle: () => Promise<void>;
  signOut: () => void;
  refreshDiscoveredWorkspaces: () => Promise<void>;
  openDemoWorkspace: () => void;
  resetDemoWorkspace: () => void;
  createWorkspaceInPickedFolder: (customName?: string) => Promise<void>;
  createQuickWorkspaceFolder: (folderName: string) => Promise<void>;
  openWorkspaceViaPicker: () => Promise<void>;
  openGoogleWorkspaceById: (spreadsheetId: string) => Promise<void>;
  syncActiveWorkspace: () => Promise<void>;
  closeWorkspace: () => void;

  // Full Phase 2 CRUD actions
  addOrder: (input: NewOrderInput) => Promise<string | null>;
  importMarkdownOrders: (parsedOrders: ParsedMarkdownOrder[]) => Promise<number>;
  updateOrder: (
    orderId: string,
    patch: Parameters<typeof persistUpdateOrder>[3],
  ) => Promise<void>;
  deleteOrder: (orderId: string) => Promise<void>;

  addItemsToOrder: (orderId: string, items: NewItemInput[]) => Promise<void>;
  updateItem: (
    itemId: string,
    patch: Parameters<typeof persistUpdateItem>[2],
    syncImageToSiblingIds?: string[],
  ) => Promise<void>;
  uploadItemImage: (file: File, orderId?: string) => Promise<string | null>;
  deleteItems: (itemIds: string[]) => Promise<void>;
  setItemsDecision: (itemIds: string[], decision: ItemDecision) => Promise<void>;

  createShipmentForOrder: (
    orderId: string,
    input: Parameters<typeof persistCreateShipmentWithBinding>[2],
    bindings: Array<{ item: ItemRecord; bindQty: number }>,
  ) => Promise<void>;
  updateShipment: (
    shipmentId: string,
    patch: Parameters<typeof persistUpdateShipment>[2],
  ) => Promise<void>;
  updateShipmentStatus: (shipmentId: string, status: ShipmentStatus, date?: string) => Promise<void>;
  deleteShipment: (shipmentId: string) => Promise<void>;

  createReturnForOrder: (
    orderId: string,
    input: Parameters<typeof persistCreateReturnWithBinding>[2],
    bindings: Array<{ item: ItemRecord; bindQty: number }>,
  ) => Promise<void>;
  updateReturn: (
    returnId: string,
    patch: Parameters<typeof persistUpdateReturn>[2],
  ) => Promise<void>;
  updateReturnStatus: (
    returnId: string,
    status: ReturnStatus,
    options?: { date?: string; refundAmount?: number | null },
  ) => Promise<void>;
  deleteReturn: (returnId: string) => Promise<void>;

  uploadAttachment: (
    orderId: string,
    options: {
      file: File;
      targetType: AttachmentTargetType;
      targetId: string;
      category: AttachmentCategory;
      notes?: string;
    },
  ) => Promise<void>;
}

function handleErrorMessage(err: unknown): { message: string; isSessionExpired: boolean } {
  const msg = err instanceof Error ? err.message : String(err);
  const isSessionExpired = msg.startsWith('SESSION_EXPIRED:');
  return {
    message: isSessionExpired ? msg.replace('SESSION_EXPIRED:', '').trim() : msg,
    isSessionExpired,
  };
}

function syncDemoIfNeeded(workspace: WorkspaceDescriptor | null, snapshot: DatabaseSnapshot | null) {
  if (workspace?.mode === 'demo' && snapshot) {
    saveDemoSnapshot(snapshot);
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: 'inbox',
  selectedOrderId: null,
  newOrderSheetOpen: false,
  importSheetOpen: false,
  configModalOpen: false,

  isAuthenticated: false,
  userProfile: null,
  sessionExpired: false,

  discoveredWorkspaces: [],
  recentWorkspaces: loadRecentWorkspaces(),
  activeWorkspace: null,
  snapshot: null,

  busyMessage: null,
  errorMessage: null,
  toastMessage: null,

  setActiveTab: (tab) => set({ activeTab: tab }),
  setSelectedOrderId: (id) => set({ selectedOrderId: id }),
  setNewOrderSheetOpen: (open) => set({ newOrderSheetOpen: open }),
  setImportSheetOpen: (open) => set({ importSheetOpen: open }),
  setConfigModalOpen: (open) => set({ configModalOpen: open }),
  clearError: () => set({ errorMessage: null }),
  clearToast: () => set({ toastMessage: null }),

  restoreSessionIfPresent: async () => {
    preloadGisScript();

    // 1. Check OAuth redirect callback hash first (iOS Standalone PWA flow)
    try {
      const redirected = await consumeOAuthRedirectHash();
      if (redirected) {
        set({
          isAuthenticated: true,
          userProfile: redirected.profile,
          sessionExpired: false,
          toastMessage: redirected.profile
            ? `已登录 ${redirected.profile.email}`
            : 'Google 授权成功',
        });
        await get().refreshDiscoveredWorkspaces();
        return;
      }
    } catch (err) {
      const { message } = handleErrorMessage(err);
      set({ errorMessage: message });
    }

    // 2. Check URL hash `#/db/demo-local` even if not Google-signed-in
    const hashMatch = window.location.hash.match(/^#\/db\/([a-zA-Z0-9_-]+)/);
    if (hashMatch?.[1] === DEMO_WORKSPACE_ID) {
      get().openDemoWorkspace();
      return;
    }

    // 3. Restore cached Google session
    const cached = getCachedSession();
    if (!cached) return;
    set({
      isAuthenticated: true,
      userProfile: cached.profile,
      sessionExpired: false,
    });
    await get().refreshDiscoveredWorkspaces();

    if (hashMatch?.[1]) {
      await get().openGoogleWorkspaceById(hashMatch[1]);
    }
  },

  signInWithGoogle: async (preferRedirect = false) => {
    set({ busyMessage: '正在连接 Google 账号...', errorMessage: null });
    try {
      const { profile } = await requestGoogleAccessToken({
        interactive: true,
        prompt: 'select_account',
        preferRedirect,
      });
      set({
        isAuthenticated: true,
        userProfile: profile,
        sessionExpired: false,
        toastMessage: profile ? `已登录 ${profile.email}` : 'Google 授权成功',
      });
      await get().refreshDiscoveredWorkspaces();
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  reconnectGoogle: async () => {
    set({ busyMessage: '正在重新授权 Google 会话...', errorMessage: null });
    try {
      const { profile } = await requestGoogleAccessToken({
        interactive: true,
        prompt: '',
      });
      set({
        isAuthenticated: true,
        userProfile: profile ?? get().userProfile,
        sessionExpired: false,
        toastMessage: 'Google 会话已续期',
      });
    } catch (err) {
      const { message } = handleErrorMessage(err);
      set({ errorMessage: message });
    } finally {
      set({ busyMessage: null });
    }
  },

  signOut: () => {
    signOutGoogle();
    window.location.hash = '';
    set({
      isAuthenticated: false,
      userProfile: null,
      sessionExpired: false,
      discoveredWorkspaces: [],
      activeWorkspace: null,
      snapshot: null,
      selectedOrderId: null,
      toastMessage: '已退出 Google 账号',
    });
  },

  refreshDiscoveredWorkspaces: async () => {
    try {
      const discovered = await listGoogleAppWorkspaces();
      set({ discoveredWorkspaces: discovered, recentWorkspaces: loadRecentWorkspaces() });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    }
  },

  openDemoWorkspace: () => {
    const snapshot = loadDemoSnapshot();
    const workspace = createDemoWorkspaceDescriptor();
    window.location.hash = `#/db/${DEMO_WORKSPACE_ID}`;
    set({
      activeWorkspace: workspace,
      snapshot,
      activeTab: 'inbox',
      selectedOrderId: null,
      errorMessage: null,
    });
  },

  resetDemoWorkspace: () => {
    if (get().activeWorkspace?.mode !== 'demo') return;
    const snapshot = resetDemoSnapshot();
    set({
      snapshot,
      selectedOrderId: null,
      toastMessage: '已重置为 4 个真实示例订单',
    });
  },

  createWorkspaceInPickedFolder: async (customName?: string) => {
    set({ busyMessage: '请在弹窗中选择目标 Google Drive 文件夹...', errorMessage: null });
    try {
      const folder = await pickDriveFolder();
      if (!folder) {
        set({ busyMessage: null });
        return;
      }

      set({
        busyMessage: `正在文件夹「${folder.name}」中初始化数据库与附件目录...`,
      });
      const { workspace, snapshot } = await createGoogleFolderWorkspace({
        rootFolderId: folder.id,
        rootFolderName: folder.name,
        databaseName: customName,
      });

      window.location.hash = `#/db/${workspace.id}`;
      set({
        activeWorkspace: workspace,
        snapshot,
        activeTab: 'inbox',
        recentWorkspaces: loadRecentWorkspaces(),
        toastMessage: `已在「${folder.name}」创建订单数据库`,
      });
      await get().refreshDiscoveredWorkspaces();
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createQuickWorkspaceFolder: async (folderName: string) => {
    set({ busyMessage: `正在云盘创建「${folderName || 'OrderVault'}」目录并建库...`, errorMessage: null });
    try {
      const { workspace, snapshot } = await createQuickGoogleFolderWorkspace(folderName);
      window.location.hash = `#/db/${workspace.id}`;
      set({
        activeWorkspace: workspace,
        snapshot,
        activeTab: 'inbox',
        recentWorkspaces: loadRecentWorkspaces(),
        toastMessage: `已创建数据库「${workspace.name}」`,
      });
      await get().refreshDiscoveredWorkspaces();
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  openWorkspaceViaPicker: async () => {
    set({ busyMessage: '请在弹窗中选择订单数据库 Sheet...', errorMessage: null });
    try {
      const file = await pickDriveSpreadsheet();
      if (!file) {
        set({ busyMessage: null });
        return;
      }
      await get().openGoogleWorkspaceById(file.id);
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      set({ busyMessage: null });
    }
  },

  openGoogleWorkspaceById: async (spreadsheetId: string) => {
    set({ busyMessage: '正在同步数据库...', errorMessage: null });
    try {
      const { workspace, snapshot } = await openGoogleWorkspace(spreadsheetId);
      window.location.hash = `#/db/${workspace.id}`;
      set({
        activeWorkspace: workspace,
        snapshot,
        recentWorkspaces: loadRecentWorkspaces(),
        selectedOrderId: null,
        toastMessage: workspace.canEdit
          ? `已打开「${workspace.name}」`
          : `已以只读模式打开「${workspace.name}」`,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  syncActiveWorkspace: async () => {
    const ws = get().activeWorkspace;
    if (!ws) return;
    if (ws.mode === 'demo') {
      set({ snapshot: loadDemoSnapshot(), toastMessage: '已刷新' });
      return;
    }
    await get().openGoogleWorkspaceById(ws.id);
  },

  closeWorkspace: () => {
    window.location.hash = '';
    set({ activeWorkspace: null, snapshot: null, selectedOrderId: null });
  },

  addOrder: async (input) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({ busyMessage: '正在保存新订单...', errorMessage: null });
    try {
      const { order, items, nextMeta } = await persistNewOrder(activeWorkspace, snapshot, input);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        orders: [order, ...snapshot.orders],
        items: [...snapshot.items, ...items],
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({
        snapshot: nextSnapshot,
        selectedOrderId: order.order_id,
        newOrderSheetOpen: false,
        toastMessage: `已创建 ${order.merchant} 订单`,
      });
      return order.order_id;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  importMarkdownOrders: async (parsedOrders) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit || parsedOrders.length === 0) {
      return 0;
    }
    set({ busyMessage: `正在批量导入 ${parsedOrders.length} 笔 Markdown 订单...`, errorMessage: null });
    try {
      const { orders, items, shipments, returns, nextMeta } = await persistImportedMarkdownOrders(
        activeWorkspace,
        snapshot,
        parsedOrders,
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        orders: [...orders, ...snapshot.orders],
        items: [...snapshot.items, ...items],
        shipments: [...snapshot.shipments, ...shipments],
        returns: [...snapshot.returns, ...returns],
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({
        snapshot: nextSnapshot,
        importSheetOpen: false,
        selectedOrderId: orders.length === 1 ? orders[0].order_id : get().selectedOrderId,
        toastMessage: `已导入 ${orders.length} 笔订单（${items.length} 条商品 · ${shipments.length} 个包裹）`,
      });
      return orders.length;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return 0;
    } finally {
      set({ busyMessage: null });
    }
  },

  updateOrder: async (orderId, patch) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const existing = snapshot.orders.find((o) => o.order_id === orderId);
    if (!existing) return;

    set({ busyMessage: '正在更新订单信息...', errorMessage: null });
    try {
      const { order, nextMeta } = await persistUpdateOrder(activeWorkspace, snapshot, existing, patch);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        orders: snapshot.orders.map((o) => (o.order_id === orderId ? order : o)),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: '订单信息已更新' });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteOrder: async (orderId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    set({ busyMessage: '正在删除订单...', errorMessage: null });
    try {
      await persistDeleteOrderCascade(activeWorkspace, snapshot, orderId);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        orders: snapshot.orders.filter((o) => o.order_id !== orderId),
        items: snapshot.items.filter((i) => i.order_id !== orderId),
        shipments: snapshot.shipments.filter((s) => s.order_id !== orderId),
        returns: snapshot.returns.filter((r) => r.order_id !== orderId),
        attachments: snapshot.attachments.filter((a) => a.order_id !== orderId),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({
        snapshot: nextSnapshot,
        selectedOrderId: get().selectedOrderId === orderId ? null : get().selectedOrderId,
        toastMessage: '订单已删除',
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  addItemsToOrder: async (orderId, newItems) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    set({ busyMessage: '正在添加商品...', errorMessage: null });
    try {
      const created = await persistAddItemsToOrder(activeWorkspace, orderId, newItems);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        items: [...snapshot.items, ...created],
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: `已添加 ${created.length} 条商品` });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateItem: async (itemId, patch, syncImageToSiblingIds = []) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const existing = snapshot.items.find((i) => i.item_id === itemId);
    if (!existing) return;

    const siblingIdSet = new Set(syncImageToSiblingIds);
    const siblings = snapshot.items.filter((i) => siblingIdSet.has(i.item_id));

    set({ busyMessage: '正在保存商品修改...', errorMessage: null });
    try {
      const updatedRows = await persistUpdateItem(activeWorkspace, existing, patch, siblings);
      const updatedMap = new Map(updatedRows.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        items: snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({
        snapshot: nextSnapshot,
        toastMessage:
          updatedRows.length > 1
            ? `商品已更新，图片已同步至其余 ${updatedRows.length - 1} 个同款尺码`
            : '商品已更新',
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  uploadItemImage: async (file, orderId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    const order = orderId ? snapshot.orders.find((o) => o.order_id === orderId) : undefined;
    set({ busyMessage: '正在处理并上传商品图片...', errorMessage: null });
    try {
      const { imageUrl, updatedOrder, updatedMeta } = await persistUploadItemImage(
        activeWorkspace,
        snapshot.meta,
        file,
        order,
      );
      if (updatedOrder || updatedMeta) {
        const nextSnapshot: DatabaseSnapshot = {
          ...snapshot,
          meta: updatedMeta ?? snapshot.meta,
          orders: updatedOrder
            ? snapshot.orders.map((o) => (o.order_id === updatedOrder.order_id ? updatedOrder : o))
            : snapshot.orders,
        };
        syncDemoIfNeeded(activeWorkspace, nextSnapshot);
        set({ snapshot: nextSnapshot });
      }
      set({ toastMessage: '商品图片已就绪' });
      return imageUrl;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteItems: async (itemIds) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit || itemIds.length === 0) return;
    const idSet = new Set(itemIds);
    set({ busyMessage: '正在删除商品...', errorMessage: null });
    try {
      await persistDeleteItems(activeWorkspace, itemIds);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        items: snapshot.items.filter((i) => !idSet.has(i.item_id)),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: `已删除 ${itemIds.length} 条商品` });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  setItemsDecision: async (itemIds, decision) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const idSet = new Set(itemIds);
    const targets = snapshot.items.filter((i) => idSet.has(i.item_id));
    if (targets.length === 0) return;

    set({ busyMessage: '正在保存商品决策...', errorMessage: null });
    try {
      const updated = await persistItemDecisions(activeWorkspace, targets, decision);
      const updatedMap = new Map(updated.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        items: snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: '商品状态已更新' });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createShipmentForOrder: async (orderId, input, bindings) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    set({ busyMessage: '正在添加正向快递...', errorMessage: null });
    try {
      const { shipment, updatedItems, splitNewItems } = await persistCreateShipmentWithBinding(
        activeWorkspace,
        orderId,
        input,
        bindings,
      );
      const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: [...snapshot.shipments, shipment],
        items: [...snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i), ...splitNewItems],
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({
        snapshot: nextSnapshot,
        toastMessage:
          splitNewItems.length > 0
            ? `已添加包裹并自动拆分 ${splitNewItems.length} 项剩余数量`
            : '已添加快递包裹',
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateShipment: async (shipmentId, patch) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const existing = snapshot.shipments.find((s) => s.shipment_id === shipmentId);
    if (!existing) return;

    set({ busyMessage: '正在更新快递信息...', errorMessage: null });
    try {
      const updated = await persistUpdateShipment(activeWorkspace, existing, patch);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: snapshot.shipments.map((s) => (s.shipment_id === shipmentId ? updated : s)),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: '快递信息已保存' });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateShipmentStatus: async (shipmentId, status, date) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const target = snapshot.shipments.find((s) => s.shipment_id === shipmentId);
    if (!target) return;

    set({ busyMessage: '正在更新物流状态...', errorMessage: null });
    try {
      const updated = await persistShipmentStatusChange(activeWorkspace, target, status, date);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: snapshot.shipments.map((s) => (s.shipment_id === shipmentId ? updated : s)),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: status === 'delivered' ? '已标记送达' : '物流状态已更新' });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteShipment: async (shipmentId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const boundItems = snapshot.items.filter((i) => i.shipment_id === shipmentId);

    set({ busyMessage: '正在删除快递包裹...', errorMessage: null });
    try {
      const unbound = await persistDeleteShipment(activeWorkspace, shipmentId, boundItems);
      const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: snapshot.shipments.filter((s) => s.shipment_id !== shipmentId),
        items: snapshot.items.map((i) => unboundMap.get(i.item_id) ?? i),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: '已删除包裹并释放商品归属' });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createReturnForOrder: async (orderId, input, bindings) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    set({ busyMessage: '正在创建退货单...', errorMessage: null });
    try {
      const { ret, updatedItems, splitNewItems } = await persistCreateReturnWithBinding(
        activeWorkspace,
        orderId,
        input,
        bindings,
      );
      const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: [...snapshot.returns, ret],
        items: [...snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i), ...splitNewItems],
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({
        snapshot: nextSnapshot,
        toastMessage:
          splitNewItems.length > 0
            ? `已创建退货单并自动拆分 ${splitNewItems.length} 项剩余数量`
            : '已创建退货单',
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateReturn: async (returnId, patch) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const existing = snapshot.returns.find((r) => r.return_id === returnId);
    if (!existing) return;

    set({ busyMessage: '正在更新退货单...', errorMessage: null });
    try {
      const updated = await persistUpdateReturn(activeWorkspace, existing, patch);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: snapshot.returns.map((r) => (r.return_id === returnId ? updated : r)),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: '退货单已更新' });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateReturnStatus: async (returnId, status, options) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const target = snapshot.returns.find((r) => r.return_id === returnId);
    if (!target) return;

    set({ busyMessage: '正在更新退货进度...', errorMessage: null });
    try {
      const updated = await persistReturnStatusChange(activeWorkspace, target, status, options);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: snapshot.returns.map((r) => (r.return_id === returnId ? updated : r)),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({
        snapshot: nextSnapshot,
        toastMessage: status === 'refunded' ? '已确认退款并完结' : '退货进度已更新',
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteReturn: async (returnId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const boundItems = snapshot.items.filter((i) => i.return_id === returnId);

    set({ busyMessage: '正在删除退货单...', errorMessage: null });
    try {
      const unbound = await persistDeleteReturn(activeWorkspace, returnId, boundItems);
      const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: snapshot.returns.filter((r) => r.return_id !== returnId),
        items: snapshot.items.map((i) => unboundMap.get(i.item_id) ?? i),
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: '已删除退货单' });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  uploadAttachment: async (orderId, options) => {
    const { activeWorkspace, snapshot, userProfile } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const order = snapshot.orders.find((o) => o.order_id === orderId);
    if (!order) return;

    set({ busyMessage: `正在上传「${options.file.name}」...`, errorMessage: null });
    try {
      const { attachment, updatedOrder, updatedMeta } = await persistUploadOrderAttachment(
        activeWorkspace,
        snapshot.meta,
        order,
        {
          ...options,
          uploadedBy: userProfile?.email || 'demo@local',
        },
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: updatedMeta ?? snapshot.meta,
        orders: updatedOrder
          ? snapshot.orders.map((o) => (o.order_id === orderId ? updatedOrder : o))
          : snapshot.orders,
        attachments: [...snapshot.attachments, attachment],
      };
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
      set({ snapshot: nextSnapshot, toastMessage: `已上传「${attachment.file_name}」` });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },
}));
