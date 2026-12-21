import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildShareInviteMessage,
  buildWorkspaceAppUrl,
  buildWorkspaceLinkParams,
  getShareTargetPlan,
  type WorkspaceLinkParams,
} from '../../../lib/workspaceUrl';
import type { DrivePermission } from '../../../services/workspaceShareService';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import { copyTextSafely } from '../copyTextSafely';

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

  const linkParams = useMemo<WorkspaceLinkParams | null>(() => {
    if (!targetWs || targetWs.mode !== 'google') return null;
    return buildWorkspaceLinkParams(targetWs, targetMeta);
  }, [targetWs, targetMeta]);

  const sharePlan = useMemo(() => {
    if (!targetWs || targetWs.mode !== 'google') return null;
    return getShareTargetPlan(targetWs, targetMeta);
  }, [targetWs, targetMeta]);

  const dbName = targetWs
    ? targetWs.isDedicatedRootFolder
      ? targetWs.rootFolderName || targetWs.name
      : targetWs.name
    : '';
  const appUrl = useMemo(() => (linkParams ? buildWorkspaceAppUrl(linkParams) : ''), [linkParams]);
  const shareTargetId = sharePlan?.primaryTargetId ?? '';
  const driveUrl = sharePlan?.driveUrl ?? '';
  const canManageSharing = targetWs
    ? targetWs.canShare !== undefined
      ? targetWs.canShare
      : targetWs.canEdit
    : false;
  const currentUserEmail = (userProfile?.email ?? '').trim().toLowerCase();

  const [emailInput, setEmailInput] = useState('');
  const [role, setRole] = useState<'writer' | 'reader'>('writer');
  const [sendNotificationEmail, setSendNotificationEmail] = useState(true);
  const [messageEdited, setMessageEdited] = useState(false);
  const [inviteMessage, setInviteMessage] = useState('');
  const [submittingInvite, setSubmittingInvite] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [permissions, setPermissions] = useState<DrivePermission[]>([]);
  const [loadingPermissions, setLoadingPermissions] = useState(false);
  const [permissionsUnavailable, setPermissionsUnavailable] = useState(false);
  const [memberActionError, setMemberActionError] = useState<string | null>(null);
  const [busyPermissionId, setBusyPermissionId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<'link' | 'message' | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const shareSessionEpochRef = useRef(0);

  const canSystemShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const defaultInviteMessage = useMemo(() => {
    if (!appUrl) return '';
    return buildShareInviteMessage({
      dbName: dbName || dict.app.name,
      appUrl,
      role,
      locale,
    });
  }, [dbName, dict.app.name, appUrl, role, locale]);

  useEffect(() => {
    return () => {
      shareSessionEpochRef.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    shareSessionEpochRef.current += 1;
    setSubmittingInvite(false);
    setBusyPermissionId(null);
    if (!isOpen || !shareTargetId) return;
    setEmailInput('');
    setRole('writer');
    setSendNotificationEmail(true);
    setMessageEdited(false);
    setInviteSuccess(null);
    setInviteError(null);
    setMemberActionError(null);
    setConfirmRemoveId(null);
  }, [isOpen, shareTargetId]);

  useEffect(() => {
    if (!isOpen) return;
    if (!messageEdited) {
      setInviteMessage(defaultInviteMessage);
    }
  }, [isOpen, messageEdited, defaultInviteMessage]);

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
  }, [shareTargetId, canManageSharing, listSharePermissions]);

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
        if (cancelled || !list) return;
        setPermissions(list);
      })
      .catch(() => {
        if (cancelled) return;
        setPermissions([]);
        setPermissionsUnavailable(true);
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingPermissions(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, shareTargetId, canManageSharing, listSharePermissions]);

  const parsedEmailResult = useMemo(() => parseEmailList(emailInput), [emailInput]);

  const triggerCopy = async (key: 'link' | 'message', value: string) => {
    const ok = await copyTextSafely(value);
    if (!ok) return;
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
      copyTimerRef.current = null;
    }, 1800);
  };

  const handleSystemShareLink = async () => {
    if (!canSystemShare) return;
    try {
      await navigator.share({
        title: dbName || dict.app.name,
        url: appUrl,
      });
    } catch {
      // User dismissed share sheet or share unavailable
    }
  };

  const handleGrantAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetWs || !sharePlan || !shareTargetId || !canManageSharing || submittingInvite) return;
    if (parsedEmailResult.invalid.length > 0) {
      setInviteSuccess(null);
      setInviteError(
        fmt(dict.shareModal.invalidEmailsError, {
          emails: parsedEmailResult.invalid.join(', '),
        }),
      );
      return;
    }
    if (parsedEmailResult.valid.length === 0) return;

    const reqEpoch = shareSessionEpochRef.current;
    setSubmittingInvite(true);
    setInviteSuccess(null);
    setInviteError(null);

    try {
      const expectedParentFolderId =
        targetWs.rootFolderId || targetMeta?.root_folder_id || undefined;
      const grantRes = await grantWorkspaceShareAccess({
        workspaceId: targetWs.id,
        sharePlan,
        emails: parsedEmailResult.valid,
        role,
        sendNotificationEmail,
        emailMessage: inviteMessage,
        expectedParentFolderId,
      });
      if (!grantRes || shareSessionEpochRef.current !== reqEpoch) return;

      const { succeeded, failedEmails, errorMessages, companionFailedEmails } = grantRes;
      const companionWarnings = companionFailedEmails.map((email) =>
        fmt(dict.shareModal.companionSyncWarnGrant, { email }),
      );

      if (succeeded.length > 0) {
        const roleLabel =
          role === 'writer' ? dict.shareModal.roleWriter : dict.shareModal.roleReader;
        setInviteSuccess(
          fmt(dict.shareModal.inviteSuccess, {
            role: roleLabel,
            email: succeeded.join(', '),
          }),
        );
        setEmailInput(failedEmails.join(', '));
        await fetchPermissions();
        if (shareSessionEpochRef.current !== reqEpoch) return;
      }

      const combinedWarnings = [...errorMessages, ...companionWarnings];
      if (combinedWarnings.length > 0) {
        setInviteError(combinedWarnings.join(' · '));
      }
    } finally {
      if (shareSessionEpochRef.current === reqEpoch) {
        setSubmittingInvite(false);
      }
    }
  };

  const formatMemberActionError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    if (isInheritedSharePermissionError(err)) {
      return `${dict.shareModal.inheritedActionError} (${raw})`;
    }
    return raw;
  };

  const handleRoleUpdate = async (perm: DrivePermission, nextRole: 'reader' | 'writer') => {
    if (!targetWs || !sharePlan || !shareTargetId || busyPermissionId || perm.role === nextRole) {
      return;
    }
    const reqEpoch = shareSessionEpochRef.current;
    setBusyPermissionId(perm.id);
    setMemberActionError(null);
    try {
      const expectedParentFolderId =
        targetWs.rootFolderId || targetMeta?.root_folder_id || undefined;
      const res = await updateWorkspaceShareRole({
        sharePlan,
        permissionId: perm.id,
        emailAddress: perm.emailAddress,
        nextRole,
        expectedParentFolderId,
      });
      if (!res || shareSessionEpochRef.current !== reqEpoch) return;
      setPermissions((prev) =>
        prev.map((item) => (item.id === perm.id ? { ...item, ...res.updatedPermission } : item)),
      );
      if (res.companionSyncFailed) {
        setMemberActionError(dict.shareModal.companionSyncWarnMutate);
      }
    } catch (err) {
      if (shareSessionEpochRef.current === reqEpoch) {
        setMemberActionError(formatMemberActionError(err));
      }
    } finally {
      if (shareSessionEpochRef.current === reqEpoch) {
        setBusyPermissionId(null);
      }
    }
  };

  const handleRemovePermission = async (perm: DrivePermission) => {
    if (!targetWs || !sharePlan || !shareTargetId || busyPermissionId) return;
    const reqEpoch = shareSessionEpochRef.current;
    setBusyPermissionId(perm.id);
    setMemberActionError(null);
    try {
      const expectedParentFolderId =
        targetWs.rootFolderId || targetMeta?.root_folder_id || undefined;
      const res = await removeWorkspaceShareAccess({
        sharePlan,
        permissionId: perm.id,
        emailAddress: perm.emailAddress,
        expectedParentFolderId,
      });
      if (!res || shareSessionEpochRef.current !== reqEpoch) return;
      setPermissions((prev) => prev.filter((item) => item.id !== perm.id));
      setConfirmRemoveId(null);
      if (res.companionSyncFailed) {
        setMemberActionError(dict.shareModal.companionSyncWarnMutate);
      }
    } catch (err) {
      if (shareSessionEpochRef.current === reqEpoch) {
        setMemberActionError(formatMemberActionError(err));
      }
    } finally {
      if (shareSessionEpochRef.current === reqEpoch) {
        setBusyPermissionId(null);
      }
    }
  };

  const resetMessageToDefault = () => {
    setMessageEdited(false);
    setInviteMessage(defaultInviteMessage);
  };

  const updateInviteMessage = (next: string) => {
    setInviteMessage(next);
    setMessageEdited(true);
  };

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
    emailInput,
    setEmailInput,
    role,
    setRole,
    sendNotificationEmail,
    setSendNotificationEmail,
    messageEdited,
    inviteMessage,
    updateInviteMessage,
    resetMessageToDefault,
    submittingInvite,
    inviteSuccess,
    inviteError,
    parsedEmailResult,
    permissions,
    loadingPermissions,
    permissionsUnavailable,
    memberActionError,
    busyPermissionId,
    confirmRemoveId,
    setConfirmRemoveId,
    copiedKey,
    fetchPermissions,
    triggerCopy,
    handleSystemShareLink,
    handleGrantAccess,
    handleRoleUpdate,
    handleRemovePermission,
  };
}
