import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import type { DatabaseMeta, WorkspaceDescriptor } from '../../../types/domain';
import type { TranslationDict } from '../../../i18n/en';
import { deriveWorkspaceAccessSummary } from '../../../lib/workspaceAccessState';
import {
  buildShareInviteMessage,
  buildWorkspaceAppUrl,
  buildWorkspaceLinkParams,
  getShareTargetPlan,
  getWorkspaceDisplayName,
  type ShareTargetPlan,
  type WorkspaceLinkParams,
} from '../../../lib/workspaceUrl';
import type { DrivePermission } from '../../../services/workspaceShareService';
import { useI18n, type Locale } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import { useCopyFeedback } from '../../ui/useCopyFeedback';

const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseEmailList(raw: string): { valid: string[]; invalid: string[] } {
  const parts = raw
    .split(/[,;\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const email of parts) {
    const lower = email.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    if (BASIC_EMAIL_RE.test(email)) {
      valid.push(email);
    } else {
      invalid.push(email);
    }
  }
  return { valid, invalid };
}

type ListSharePermissionsFn = ReturnType<typeof useAppStore.getState>['listSharePermissions'];
type GrantWorkspaceShareAccessFn = ReturnType<
  typeof useAppStore.getState
>['grantWorkspaceShareAccess'];
type UpdateWorkspaceShareRoleFn = ReturnType<
  typeof useAppStore.getState
>['updateWorkspaceShareRole'];
type RemoveWorkspaceShareAccessFn = ReturnType<
  typeof useAppStore.getState
>['removeWorkspaceShareAccess'];

function useSharePermissionsList(params: {
  isOpen: boolean;
  shareTargetId: string;
  canManageSharing: boolean;
  shareSessionEpochRef: MutableRefObject<number>;
  listSharePermissions: ListSharePermissionsFn;
}) {
  const { isOpen, shareTargetId, canManageSharing, shareSessionEpochRef, listSharePermissions } =
    params;

  const [permissions, setPermissions] = useState<DrivePermission[]>([]);
  const [loadingPermissions, setLoadingPermissions] = useState(false);
  const [permissionsUnavailable, setPermissionsUnavailable] = useState(false);
  const [memberActionError, setMemberActionError] = useState<string | null>(null);
  const [busyPermissionId, setBusyPermissionId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const fetchPermissions = useCallback(async () => {
    if (!shareTargetId || !canManageSharing) return;
    const reqEpoch = shareSessionEpochRef.current;
    setLoadingPermissions(true);
    setPermissionsUnavailable(false);
    setMemberActionError(null);
    try {
      const list = await listSharePermissions(shareTargetId);
      if (shareSessionEpochRef.current !== reqEpoch || !list) return;
      setPermissions(list);
    } catch {
      if (shareSessionEpochRef.current !== reqEpoch) return;
      setPermissions([]);
      setPermissionsUnavailable(true);
    } finally {
      if (shareSessionEpochRef.current === reqEpoch) {
        setLoadingPermissions(false);
      }
    }
  }, [shareTargetId, canManageSharing, listSharePermissions, shareSessionEpochRef]);

  useEffect(() => {
    if (!isOpen || !shareTargetId || !canManageSharing) {
      setPermissions([]);
      setLoadingPermissions(false);
      return;
    }
    let cancelled = false;
    setLoadingPermissions(true);
    setPermissionsUnavailable(false);
    setMemberActionError(null);

    listSharePermissions(shareTargetId)
      .then((list) => {
        if (!cancelled && list) setPermissions(list);
      })
      .catch(() => {
        if (cancelled) return;
        setPermissions([]);
        setPermissionsUnavailable(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingPermissions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, shareTargetId, canManageSharing, listSharePermissions]);

  return {
    permissions,
    setPermissions,
    loadingPermissions,
    permissionsUnavailable,
    memberActionError,
    setMemberActionError,
    busyPermissionId,
    setBusyPermissionId,
    confirmRemoveId,
    setConfirmRemoveId,
    fetchPermissions,
  };
}

function useShareInviteFormState(params: {
  isOpen: boolean;
  shareTargetId: string;
  dbName: string;
  appName: string;
  appUrl: string;
  locale: Locale;
  shareSessionEpochRef: MutableRefObject<number>;
  onResetPermBusyState: () => void;
}) {
  const {
    isOpen,
    shareTargetId,
    dbName,
    appName,
    appUrl,
    locale,
    shareSessionEpochRef,
    onResetPermBusyState,
  } = params;

  const [emailInput, setEmailInput] = useState('');
  const [role, setRole] = useState<'writer' | 'reader'>('writer');
  const [sendNotificationEmail, setSendNotificationEmail] = useState(true);
  const [messageEdited, setMessageEdited] = useState(false);
  const [inviteMessage, setInviteMessage] = useState('');
  const [submittingInvite, setSubmittingInvite] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const defaultInviteMessage = useMemo(() => {
    if (!appUrl) return '';
    return buildShareInviteMessage({
      dbName: dbName || appName,
      appUrl,
      role,
      locale,
    });
  }, [dbName, appName, appUrl, role, locale]);

  useEffect(() => {
    return () => {
      shareSessionEpochRef.current += 1;
    };
  }, [shareSessionEpochRef]);

  useEffect(() => {
    shareSessionEpochRef.current += 1;
    setSubmittingInvite(false);
    onResetPermBusyState();
    if (!isOpen || !shareTargetId) return;
    setEmailInput('');
    setRole('writer');
    setSendNotificationEmail(true);
    setMessageEdited(false);
    setInviteSuccess(null);
    setInviteError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, shareTargetId]);

  useEffect(() => {
    if (isOpen && !messageEdited) setInviteMessage(defaultInviteMessage);
  }, [isOpen, messageEdited, defaultInviteMessage]);

  const parsedEmailResult = useMemo(() => parseEmailList(emailInput), [emailInput]);

  const publicFields = {
    emailInput,
    setEmailInput,
    role,
    setRole,
    sendNotificationEmail,
    setSendNotificationEmail,
    messageEdited,
    inviteMessage,
    updateInviteMessage: (next: string) => {
      setInviteMessage(next);
      setMessageEdited(true);
    },
    resetMessageToDefault: () => {
      setMessageEdited(false);
      setInviteMessage(defaultInviteMessage);
    },
    submittingInvite,
    inviteSuccess,
    inviteError,
    parsedEmailResult,
  };

  return {
    ...publicFields,
    publicFields,
    setSubmittingInvite,
    setInviteSuccess,
    setInviteError,
  };
}

function createShareMemberMutators(params: {
  targetWs: WorkspaceDescriptor | null;
  targetMeta: DatabaseMeta | null;
  sharePlan: ShareTargetPlan | null;
  shareTargetId: string;
  busyPermissionId: string | null;
  shareSessionEpochRef: MutableRefObject<number>;
  dict: TranslationDict;
  isInheritedSharePermissionError: (err: unknown) => boolean;
  updateWorkspaceShareRole: UpdateWorkspaceShareRoleFn;
  removeWorkspaceShareAccess: RemoveWorkspaceShareAccessFn;
  setBusyPermissionId: (id: string | null) => void;
  setMemberActionError: (msg: string | null) => void;
  setPermissions: React.Dispatch<React.SetStateAction<DrivePermission[]>>;
  setConfirmRemoveId: (id: string | null) => void;
}) {
  const formatMemberActionError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    return params.isInheritedSharePermissionError(err)
      ? `${params.dict.shareModal.inheritedActionError} (${raw})`
      : raw;
  };

  const handleRoleUpdate = async (perm: DrivePermission, nextRole: 'reader' | 'writer') => {
    if (
      !params.targetWs ||
      !params.sharePlan ||
      !params.shareTargetId ||
      params.busyPermissionId ||
      perm.role === nextRole
    ) {
      return;
    }
    const reqEpoch = params.shareSessionEpochRef.current;
    params.setBusyPermissionId(perm.id);
    params.setMemberActionError(null);
    try {
      const expectedParentFolderId =
        params.targetWs.rootFolderId || params.targetMeta?.root_folder_id || undefined;
      const res = await params.updateWorkspaceShareRole({
        sharePlan: params.sharePlan,
        permissionId: perm.id,
        emailAddress: perm.emailAddress,
        nextRole,
        expectedParentFolderId,
      });
      if (!res || params.shareSessionEpochRef.current !== reqEpoch) return;
      params.setPermissions((prev) =>
        prev.map((item) => (item.id === perm.id ? { ...item, ...res.updatedPermission } : item)),
      );
      if (res.companionSyncFailed) {
        params.setMemberActionError(params.dict.shareModal.companionSyncWarnMutate);
      }
    } catch (err) {
      if (params.shareSessionEpochRef.current === reqEpoch) {
        params.setMemberActionError(formatMemberActionError(err));
      }
    } finally {
      if (params.shareSessionEpochRef.current === reqEpoch) {
        params.setBusyPermissionId(null);
      }
    }
  };

  const handleRemovePermission = async (perm: DrivePermission) => {
    if (
      !params.targetWs ||
      !params.sharePlan ||
      !params.shareTargetId ||
      params.busyPermissionId
    ) {
      return;
    }
    const reqEpoch = params.shareSessionEpochRef.current;
    params.setBusyPermissionId(perm.id);
    params.setMemberActionError(null);
    try {
      const expectedParentFolderId =
        params.targetWs.rootFolderId || params.targetMeta?.root_folder_id || undefined;
      const res = await params.removeWorkspaceShareAccess({
        sharePlan: params.sharePlan,
        permissionId: perm.id,
        emailAddress: perm.emailAddress,
        expectedParentFolderId,
      });
      if (!res || params.shareSessionEpochRef.current !== reqEpoch) return;
      params.setPermissions((prev) => prev.filter((item) => item.id !== perm.id));
      params.setConfirmRemoveId(null);
      if (res.companionSyncFailed) {
        params.setMemberActionError(params.dict.shareModal.companionSyncWarnMutate);
      }
    } catch (err) {
      if (params.shareSessionEpochRef.current === reqEpoch) {
        params.setMemberActionError(formatMemberActionError(err));
      }
    } finally {
      if (params.shareSessionEpochRef.current === reqEpoch) {
        params.setBusyPermissionId(null);
      }
    }
  };

  return { handleRoleUpdate, handleRemovePermission };
}

async function executeShareInviteGrant(params: {
  targetWs: WorkspaceDescriptor;
  targetMeta: DatabaseMeta | null;
  sharePlan: ShareTargetPlan;
  validEmails: string[];
  role: 'writer' | 'reader';
  sendNotificationEmail: boolean;
  inviteMessage: string;
  shareSessionEpochRef: MutableRefObject<number>;
  dict: TranslationDict;
  fmt: (template: string, vars?: Record<string, string | number>) => string;
  grantWorkspaceShareAccess: GrantWorkspaceShareAccessFn;
  fetchPermissions: () => Promise<void>;
  setSubmittingInvite: (submitting: boolean) => void;
  setInviteSuccess: (msg: string | null) => void;
  setInviteError: (msg: string | null) => void;
  setEmailInput: (val: string) => void;
}): Promise<void> {
  const reqEpoch = params.shareSessionEpochRef.current;
  params.setSubmittingInvite(true);
  params.setInviteSuccess(null);
  params.setInviteError(null);

  try {
    const expectedParentFolderId =
      params.targetWs.rootFolderId || params.targetMeta?.root_folder_id || undefined;
    const grantRes = await params.grantWorkspaceShareAccess({
      workspaceId: params.targetWs.id,
      sharePlan: params.sharePlan,
      emails: params.validEmails,
      role: params.role,
      sendNotificationEmail: params.sendNotificationEmail,
      emailMessage: params.inviteMessage,
      expectedParentFolderId,
    });
    if (!grantRes || params.shareSessionEpochRef.current !== reqEpoch) return;

    const { succeeded, failedEmails, errorMessages, companionFailedEmails } = grantRes;
    const companionWarnings = companionFailedEmails.map((email) =>
      params.fmt(params.dict.shareModal.companionSyncWarnGrant, { email }),
    );

    if (succeeded.length > 0) {
      const roleLabel =
        params.role === 'writer'
          ? params.dict.shareModal.roleWriter
          : params.dict.shareModal.roleReader;
      params.setInviteSuccess(
        params.fmt(params.dict.shareModal.inviteSuccess, {
          role: roleLabel,
          email: succeeded.join(', '),
        }),
      );
      params.setEmailInput(failedEmails.join(', '));
      await params.fetchPermissions();
      if (params.shareSessionEpochRef.current !== reqEpoch) return;
    }

    const combinedWarnings = [...errorMessages, ...companionWarnings];
    if (combinedWarnings.length > 0) {
      params.setInviteError(combinedWarnings.join(' · '));
    }
  } finally {
    if (params.shareSessionEpochRef.current === reqEpoch) {
      params.setSubmittingInvite(false);
    }
  }
}

export function useShareWorkspaceController() {
  const { locale, dict, fmt } = useI18n();
  const {
    shareModalOpen,
    shareTargetWorkspace,
    activeWorkspace,
    snapshot,
    userProfile,
    closeShareModal,
    listSharePermissions,
    grantWorkspaceShareAccess,
    updateWorkspaceShareRole,
    removeWorkspaceShareAccess,
    isInheritedSharePermissionError,
  } = useAppStore();

  const targetWs = shareTargetWorkspace ?? activeWorkspace;
  const isOpen = Boolean(shareModalOpen && targetWs && targetWs.mode === 'google');
  const isActiveTarget = Boolean(
    targetWs && activeWorkspace && targetWs.id === activeWorkspace.id,
  );
  const targetMeta = isActiveTarget ? snapshot?.meta ?? null : null;

  const linkParams = useMemo<WorkspaceLinkParams | null>(
    () => (targetWs && targetWs.mode === 'google' ? buildWorkspaceLinkParams(targetWs, targetMeta) : null),
    [targetWs, targetMeta],
  );
  const sharePlan = useMemo(
    () => (targetWs && targetWs.mode === 'google' ? getShareTargetPlan(targetWs, targetMeta) : null),
    [targetWs, targetMeta],
  );

  const dbName = targetWs ? getWorkspaceDisplayName(targetWs) : '';
  const appUrl = useMemo(() => (linkParams ? buildWorkspaceAppUrl(linkParams) : ''), [linkParams]);
  const shareTargetId = sharePlan?.primaryTargetId ?? '';
  const driveUrl = sharePlan?.driveUrl ?? '';
  const canManageSharing = deriveWorkspaceAccessSummary(targetWs).canShare;
  const currentUserEmail = (userProfile?.email ?? '').trim().toLowerCase();

  const { copiedKey, copyWithFeedback } = useCopyFeedback<'link' | 'message'>(1800);
  const shareSessionEpochRef = useRef(0);
  const canSystemShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const permState = useSharePermissionsList({
    isOpen,
    shareTargetId,
    canManageSharing,
    shareSessionEpochRef,
    listSharePermissions,
  });

  const inviteState = useShareInviteFormState({
    isOpen,
    shareTargetId,
    dbName,
    appName: dict.app.name,
    appUrl,
    locale,
    shareSessionEpochRef,
    onResetPermBusyState: () => {
      permState.setBusyPermissionId(null);
      if (isOpen && shareTargetId) {
        permState.setMemberActionError(null);
        permState.setConfirmRemoveId(null);
      }
    },
  });

  const handleSystemShareLink = async () => {
    if (!canSystemShare) return;
    try {
      await navigator.share({ title: dbName || dict.app.name, url: appUrl });
    } catch {
      // User dismissed share sheet or share unavailable
    }
  };

  const handleGrantAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !targetWs ||
      !sharePlan ||
      !shareTargetId ||
      !canManageSharing ||
      inviteState.submittingInvite
    ) {
      return;
    }
    if (inviteState.parsedEmailResult.invalid.length > 0) {
      inviteState.setInviteSuccess(null);
      inviteState.setInviteError(
        fmt(dict.shareModal.invalidEmailsError, {
          emails: inviteState.parsedEmailResult.invalid.join(', '),
        }),
      );
      return;
    }
    if (inviteState.parsedEmailResult.valid.length === 0) return;

    await executeShareInviteGrant({
      targetWs,
      targetMeta,
      sharePlan,
      validEmails: inviteState.parsedEmailResult.valid,
      role: inviteState.role,
      sendNotificationEmail: inviteState.sendNotificationEmail,
      inviteMessage: inviteState.inviteMessage,
      shareSessionEpochRef,
      dict,
      fmt,
      grantWorkspaceShareAccess,
      fetchPermissions: permState.fetchPermissions,
      setSubmittingInvite: inviteState.setSubmittingInvite,
      setInviteSuccess: inviteState.setInviteSuccess,
      setInviteError: inviteState.setInviteError,
      setEmailInput: inviteState.setEmailInput,
    });
  };

  const memberMutators = createShareMemberMutators({
    targetWs,
    targetMeta,
    sharePlan,
    shareTargetId,
    busyPermissionId: permState.busyPermissionId,
    shareSessionEpochRef,
    dict,
    isInheritedSharePermissionError,
    updateWorkspaceShareRole,
    removeWorkspaceShareAccess,
    setBusyPermissionId: permState.setBusyPermissionId,
    setMemberActionError: permState.setMemberActionError,
    setPermissions: permState.setPermissions,
    setConfirmRemoveId: permState.setConfirmRemoveId,
  });

  return {
    dict,
    fmt,
    closeShareModal,
    targetWs,
    isOpen,
    linkParams,
    sharePlan,
    dbName,
    appUrl,
    driveUrl,
    canManageSharing,
    currentUserEmail,
    canSystemShare,
    ...inviteState.publicFields,
    permissions: permState.permissions,
    loadingPermissions: permState.loadingPermissions,
    permissionsUnavailable: permState.permissionsUnavailable,
    memberActionError: permState.memberActionError,
    busyPermissionId: permState.busyPermissionId,
    confirmRemoveId: permState.confirmRemoveId,
    setConfirmRemoveId: permState.setConfirmRemoveId,
    copiedKey,
    fetchPermissions: permState.fetchPermissions,
    triggerCopy: async (key: 'link' | 'message', value: string) => {
      await copyWithFeedback(key, value);
    },
    handleSystemShareLink,
    handleGrantAccess,
    ...memberMutators,
  };
}
