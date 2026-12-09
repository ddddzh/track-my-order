import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Info,
  Link2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  Share2,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  createDrivePermission,
  deleteDrivePermission,
  DriveApiError,
  listDrivePermissions,
  updateDrivePermissionRole,
  type DrivePermission,
} from '../../lib/google/driveClient';
import { syncCompanionFolderPermissions } from '../../lib/google/shareSync';
import {
  buildShareInviteMessage,
  buildWorkspaceAppUrl,
  buildWorkspaceLinkParams,
  getShareTargetPlan,
  type WorkspaceLinkParams,
} from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';

async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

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

export function ShareWorkspaceModal() {
  const { locale, dict, fmt } = useI18n();
  const {
    shareModalOpen,
    shareTargetWorkspace,
    activeWorkspace,
    snapshot,
    userProfile,
    closeShareModal,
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
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Reset modal form state whenever opened for a target resource
  useEffect(() => {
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

  // Keep invite message in sync with default unless user manually edited it
  useEffect(() => {
    if (!isOpen) return;
    if (!messageEdited) {
      setInviteMessage(defaultInviteMessage);
    }
  }, [isOpen, messageEdited, defaultInviteMessage]);

  const fetchPermissions = useCallback(async () => {
    if (!shareTargetId || !canManageSharing) return;
    setLoadingPermissions(true);
    setPermissionsUnavailable(false);
    setMemberActionError(null);
    try {
      const list = await listDrivePermissions(shareTargetId);
      setPermissions(list);
    } catch {
      setPermissions([]);
      setPermissionsUnavailable(true);
    } finally {
      setLoadingPermissions(false);
    }
  }, [shareTargetId, canManageSharing]);

  // Load Drive permissions on modal open (only when user can manage sharing)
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

    listDrivePermissions(shareTargetId)
      .then((list) => {
        if (cancelled) return;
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
  }, [isOpen, shareTargetId, canManageSharing]);

  const parsedEmailResult = useMemo(() => parseEmailList(emailInput), [emailInput]);

  if (!isOpen || !targetWs || !linkParams || !sharePlan) return null;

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

  const handleSystemShareMessage = async () => {
    if (!canSystemShare) return;
    try {
      const includesUrl = inviteMessage.includes(appUrl);
      await navigator.share(
        includesUrl
          ? { title: dbName || dict.app.name, text: inviteMessage }
          : { title: dbName || dict.app.name, text: inviteMessage, url: appUrl },
      );
    } catch {
      // User dismissed share sheet or share unavailable
    }
  };

  const handleGrantAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareTargetId || !canManageSharing || submittingInvite) return;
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

    setSubmittingInvite(true);
    setInviteSuccess(null);
    setInviteError(null);

    const succeeded: string[] = [];
    const failedEmails: string[] = [];
    const errorMessages: string[] = [];
    const companionWarnings: string[] = [];
    const expectedParentFolderId =
      targetWs.rootFolderId || targetMeta?.root_folder_id || undefined;

    for (const email of parsedEmailResult.valid) {
      try {
        await createDrivePermission(shareTargetId, {
          emailAddress: email,
          role,
          sendNotificationEmail,
          emailMessage: inviteMessage,
        });
        // R1 + S1 + S2: For non-dedicated flat DBs, verify and grant matching access to app-owned
        // images/ & attachments/ subfolders; surface any sync failure instead of swallowing it.
        if (sharePlan.targetType === 'sheet' && sharePlan.companionFolderIds.length > 0) {
          const syncRes = await syncCompanionFolderPermissions({
            action: 'grant',
            companionFolderIds: sharePlan.companionFolderIds,
            emailAddress: email,
            role,
            expectedParentFolderId,
          });
          if (syncRes.failedFolders.length > 0) {
            companionWarnings.push(
              fmt(dict.shareModal.companionSyncWarnGrant, { email }),
            );
          }
        }
        succeeded.push(email);
      } catch (err) {
        failedEmails.push(email);
        const msg = err instanceof Error ? err.message : String(err);
        errorMessages.push(`${email}: ${msg}`);
      }
    }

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
    }

    const combinedWarnings = [...errorMessages, ...companionWarnings];
    if (combinedWarnings.length > 0) {
      setInviteError(combinedWarnings.join(' · '));
    }

    setSubmittingInvite(false);
  };

  const formatMemberActionError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    if (
      (err instanceof DriveApiError && err.status === 403) ||
      /inherited|cannotModifyInherited/i.test(raw)
    ) {
      return `${dict.shareModal.inheritedActionError} (${raw})`;
    }
    return raw;
  };

  const handleRoleUpdate = async (perm: DrivePermission, nextRole: 'reader' | 'writer') => {
    if (!shareTargetId || busyPermissionId || perm.role === nextRole) return;
    setBusyPermissionId(perm.id);
    setMemberActionError(null);
    try {
      const updated = await updateDrivePermissionRole(shareTargetId, perm.id, nextRole);
      setPermissions((prev) =>
        prev.map((item) => (item.id === perm.id ? { ...item, ...updated } : item)),
      );
      // R1: Synchronize role changes to companion images/ & attachments/ subfolders on flat DBs
      if (
        sharePlan.targetType === 'sheet' &&
        sharePlan.companionFolderIds.length > 0 &&
        perm.emailAddress
      ) {
        const expectedParentFolderId =
          targetWs.rootFolderId || targetMeta?.root_folder_id || undefined;
        const syncRes = await syncCompanionFolderPermissions({
          action: 'update',
          companionFolderIds: sharePlan.companionFolderIds,
          emailAddress: perm.emailAddress,
          role: nextRole,
          expectedParentFolderId,
        });
        if (syncRes.failedFolders.length > 0) {
          setMemberActionError(dict.shareModal.companionSyncWarnMutate);
        }
      }
    } catch (err) {
      setMemberActionError(formatMemberActionError(err));
    } finally {
      setBusyPermissionId(null);
    }
  };

  const handleRemovePermission = async (perm: DrivePermission) => {
    if (!shareTargetId || busyPermissionId) return;
    setBusyPermissionId(perm.id);
    setMemberActionError(null);
    try {
      await deleteDrivePermission(shareTargetId, perm.id);
      setPermissions((prev) => prev.filter((item) => item.id !== perm.id));
      setConfirmRemoveId(null);
      // R1: Revoke access on companion images/ & attachments/ subfolders too so invoices/receipts aren't left exposed
      if (
        sharePlan.targetType === 'sheet' &&
        sharePlan.companionFolderIds.length > 0 &&
        perm.emailAddress
      ) {
        const expectedParentFolderId =
          targetWs.rootFolderId || targetMeta?.root_folder_id || undefined;
        const syncRes = await syncCompanionFolderPermissions({
          action: 'remove',
          companionFolderIds: sharePlan.companionFolderIds,
          emailAddress: perm.emailAddress,
          expectedParentFolderId,
        });
        if (syncRes.failedFolders.length > 0) {
          setMemberActionError(dict.shareModal.companionSyncWarnMutate);
        }
      }
    } catch (err) {
      setMemberActionError(formatMemberActionError(err));
    } finally {
      setBusyPermissionId(null);
    }
  };

  const nonOwnerCount = permissions.filter((p) => p.role !== 'owner').length;

  return (
    <SheetModal
      open={isOpen}
      onClose={closeShareModal}
      title={dict.shareModal.title}
      subtitle={dbName ? `${dbName} · ${dict.shareModal.subtitle}` : dict.shareModal.subtitle}
      variant="sheet"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            onClick={closeShareModal}
            className="rounded-xl bg-[#007AFF] px-5 py-2 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.98]"
          >
            {dict.app.close}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Section A: Direct App Link (Complex URL) */}
        <section>
          <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            <Link2 className="h-3.5 w-3.5 text-[#007AFF]" />
            <span>{dict.shareModal.secAppUrl}</span>
          </h3>
          <div className="ios-card space-y-3 p-4">
            <p className="text-[12.5px] leading-relaxed text-[#6E6E73]">
              {dict.shareModal.appUrlHint}
            </p>

            <div className="rounded-xl bg-[#F2F2F7] px-3 py-2.5 ring-1 ring-black/[0.06]">
              <code className="block select-all break-all font-mono text-[11.5px] leading-relaxed text-[#1C1C1E]">
                {appUrl}
              </code>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void triggerCopy('link', appUrl)}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold shadow-sm transition active:scale-[0.98] ${
                  copiedKey === 'link'
                    ? 'bg-[#34C759] text-white'
                    : 'bg-[#007AFF] text-white hover:bg-[#0066D6]'
                }`}
              >
                {copiedKey === 'link' ? (
                  <Check className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {copiedKey === 'link' ? dict.app.copied : dict.shareModal.copyLinkBtn}
                </span>
              </button>

              <a
                href={appUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[13px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] active:scale-[0.98]"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#007AFF]" />
                <span>{dict.shareModal.openNewTabBtn}</span>
              </a>

              {canSystemShare && (
                <button
                  type="button"
                  onClick={() => void handleSystemShareLink()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[13px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] active:scale-[0.98]"
                >
                  <Share2 className="h-3.5 w-3.5 shrink-0 text-[#007AFF]" />
                  <span>{dict.shareModal.systemShareBtn}</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Section B: Grant Access & Send Google Drive Notification Email */}
        <section className="space-y-3">
          <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            <UserPlus className="h-3.5 w-3.5 text-[#34C759]" />
            <span>{dict.shareModal.secDirectInvite}</span>
          </h3>

          {sharePlan.targetType === 'sheet' && (
            <div className="flex items-start gap-2 rounded-xl bg-[#FF9500]/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-[#9A5B00]">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9500]" />
              <span>{dict.shareModal.flatSheetOnlyNotice}</span>
            </div>
          )}

          {!canManageSharing ? (
            <div className="ios-card flex items-start gap-2.5 px-4 py-3.5 text-[12.5px] leading-relaxed text-[#6E6E73]">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#007AFF]" />
              <span>{dict.shareModal.noSharePermissionNotice}</span>
            </div>
          ) : (
            <>
              <form
                onSubmit={(e) => void handleGrantAccess(e)}
                className="ios-card space-y-3.5 p-4"
              >
            {/* Recipient Emails */}
            <div>
              <label
                htmlFor="share-recipient-email"
                className="mb-1.5 block text-[12px] font-semibold text-[#48484A]"
              >
                {dict.shareModal.emailLabel}
              </label>
              <input
                id="share-recipient-email"
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder={dict.shareModal.emailPlaceholder}
                className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
              />
            </div>

            {/* Permission Role Segmented Control */}
            <div>
              <span className="mb-1.5 block text-[12px] font-semibold text-[#48484A]">
                {dict.shareModal.roleLabel}
              </span>
              <div className="grid grid-cols-2 rounded-[10px] bg-[#E5E5EA]/75 p-0.5 text-[12.5px] font-medium">
                <button
                  type="button"
                  onClick={() => setRole('writer')}
                  className={`rounded-[8px] px-2.5 py-1.5 transition ${
                    role === 'writer'
                      ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                      : 'text-[#6E6E73] hover:text-[#1C1C1E]'
                  }`}
                >
                  {dict.shareModal.roleWriter}
                </button>
                <button
                  type="button"
                  onClick={() => setRole('reader')}
                  className={`rounded-[8px] px-2.5 py-1.5 transition ${
                    role === 'reader'
                      ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                      : 'text-[#6E6E73] hover:text-[#1C1C1E]'
                  }`}
                >
                  {dict.shareModal.roleReader}
                </button>
              </div>
            </div>

            {/* Send Notification Email Checkbox */}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-[#F2F2F7]/70 px-3 py-2.5 text-[12.5px] leading-snug text-[#48484A]">
              <input
                type="checkbox"
                checked={sendNotificationEmail}
                onChange={(e) => setSendNotificationEmail(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]"
              />
              <span>{dict.shareModal.notifyToggle}</span>
            </label>

            {/* Editable Invitation Message */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="share-invite-message"
                  className="text-[12px] font-semibold text-[#48484A]"
                >
                  {dict.shareModal.messageLabel}
                </label>
                {messageEdited && (
                  <button
                    type="button"
                    onClick={() => {
                      setMessageEdited(false);
                      setInviteMessage(defaultInviteMessage);
                    }}
                    className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#007AFF] hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{dict.shareModal.resetMessageBtn}</span>
                  </button>
                )}
              </div>
              <textarea
                id="share-invite-message"
                rows={4}
                value={inviteMessage}
                onChange={(e) => {
                  setInviteMessage(e.target.value);
                  setMessageEdited(true);
                }}
                className={`w-full resize-y rounded-xl bg-[#F2F2F7] px-3 py-2.5 leading-relaxed text-[#1C1C1E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 ${
                  !sendNotificationEmail ? 'opacity-75' : ''
                }`}
              />
            </div>

            {/* Inline Feedback Banners */}
            {inviteSuccess && (
              <div className="flex items-start gap-2 rounded-xl bg-[#34C759]/12 px-3 py-2.5 text-[12.5px] font-medium text-[#146C2E]">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#34C759]" />
                <span className="min-w-0 break-words">{inviteSuccess}</span>
              </div>
            )}

            {inviteError && (
              <div className="space-y-1 rounded-xl bg-[#FF3B30]/10 px-3 py-2.5 text-[12px] text-[#C62828]">
                <div className="flex items-start gap-2 font-medium">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF3B30]" />
                  <span className="min-w-0 break-words">{inviteError}</span>
                </div>
                <p className="pl-6 text-[11.5px] text-[#6E6E73]">
                  {dict.shareModal.secFallback}
                </p>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={
                submittingInvite ||
                (parsedEmailResult.valid.length === 0 && parsedEmailResult.invalid.length === 0)
              }
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#007AFF] px-4 py-3 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-45"
            >
              {submittingInvite ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span>
                {sendNotificationEmail
                  ? dict.shareModal.sendInviteBtn
                  : dict.shareModal.grantOnlyBtn}
              </span>
            </button>
          </form>

          {/* Current Collaborators List */}
          <div>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <h4 className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                <Users className="h-3.5 w-3.5" />
                <span>{dict.shareModal.secMembers}</span>
              </h4>
              <button
                type="button"
                disabled={loadingPermissions}
                onClick={() => void fetchPermissions()}
                className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#007AFF] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loadingPermissions ? 'animate-spin' : ''}`} />
                <span>{dict.connect.refresh}</span>
              </button>
            </div>

            <div className="ios-card overflow-hidden">
              {loadingPermissions && permissions.length === 0 ? (
                <div className="flex items-center justify-center gap-2 px-4 py-5 text-[13px] text-[#8E8E93]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#007AFF]" />
                  <span>{dict.shareModal.membersLoading}</span>
                </div>
              ) : permissionsUnavailable ? (
                <div className="flex items-start gap-2.5 px-4 py-3.5 text-[12.5px] leading-relaxed text-[#6E6E73]">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9500]" />
                  <span>{dict.shareModal.membersUnavailable}</span>
                </div>
              ) : permissions.length === 0 ? (
                <div className="px-4 py-4 text-center text-[13px] text-[#8E8E93]">
                  {dict.shareModal.membersEmpty}
                </div>
              ) : (
                <div className="divide-y divide-black/[0.06]">
                  {permissions.map((perm) => {
                    const isOwner = perm.role === 'owner';
                    const isOrganizer =
                      perm.role === 'organizer' || perm.role === 'fileOrganizer';
                    const isProtectedRole = isOwner || isOrganizer;
                    const isAnyone = perm.type === 'anyone';
                    const isSelf = Boolean(
                      currentUserEmail &&
                        perm.emailAddress &&
                        perm.emailAddress.trim().toLowerCase() === currentUserEmail,
                    );
                    const isInherited = Boolean(
                      perm.permissionDetails?.some((detail) => detail.inherited === true),
                    );
                    const canMutateRow = !isProtectedRole && !isSelf && !isInherited;
                    const primaryLabel = isAnyone
                      ? dict.shareModal.anyoneRole
                      : perm.displayName || perm.emailAddress || perm.id;
                    const secondaryLabel =
                      !isAnyone && perm.displayName && perm.emailAddress
                        ? perm.emailAddress
                        : null;
                    const isRowBusy = busyPermissionId === perm.id;
                    const isConfirmingRemove = confirmRemoveId === perm.id;
                    const isWriter = perm.role === 'writer' || isOrganizer;

                    return (
                      <div key={perm.id} className="px-3.5 py-3">
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <div
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
                                isAnyone
                                  ? 'bg-[#34C759]/12 text-[#1E8739]'
                                  : isProtectedRole
                                    ? 'bg-[#FF9500]/12 text-[#B86800]'
                                    : 'bg-[#007AFF]/10 text-[#007AFF]'
                              }`}
                            >
                              {isAnyone ? (
                                <Globe className="h-4 w-4" />
                              ) : (
                                (primaryLabel[0] || '?').toUpperCase()
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-[13.5px] font-semibold text-[#1C1C1E]">
                                  {primaryLabel}
                                </span>
                                {isSelf && (
                                  <span className="rounded-full bg-[#007AFF]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#007AFF]">
                                    {dict.shareModal.selfBadge}
                                  </span>
                                )}
                                {isInherited && (
                                  <span className="rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-[#6E6E73]">
                                    {dict.shareModal.inheritedBadge}
                                  </span>
                                )}
                              </div>
                              {secondaryLabel && (
                                <div className="truncate font-mono text-[11px] text-[#8E8E93]">
                                  {secondaryLabel}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {!canMutateRow ? (
                              <span
                                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                                  isProtectedRole
                                    ? 'bg-[#FF9500]/12 text-[#B86800]'
                                    : 'bg-[#F2F2F7] text-[#6E6E73]'
                                }`}
                              >
                                {isOwner
                                  ? dict.shareModal.ownerRole
                                  : isOrganizer
                                    ? dict.shareModal.organizerRole
                                    : isWriter
                                      ? dict.app.readWrite
                                      : dict.app.readOnly}
                              </span>
                            ) : (
                              <>
                                <div className="inline-flex rounded-lg bg-[#F2F2F7] p-0.5 text-[11px] font-semibold">
                                  <button
                                    type="button"
                                    disabled={isRowBusy}
                                    onClick={() => void handleRoleUpdate(perm, 'reader')}
                                    className={`rounded-md px-2 py-1 transition ${
                                      !isWriter
                                        ? 'bg-white text-[#1C1C1E] shadow-sm'
                                        : 'text-[#8E8E93] hover:text-[#1C1C1E]'
                                    }`}
                                  >
                                    {dict.app.readOnly}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isRowBusy}
                                    onClick={() => void handleRoleUpdate(perm, 'writer')}
                                    className={`rounded-md px-2 py-1 transition ${
                                      isWriter
                                        ? 'bg-white text-[#007AFF] shadow-sm'
                                        : 'text-[#8E8E93] hover:text-[#1C1C1E]'
                                    }`}
                                  >
                                    {dict.app.readWrite}
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() =>
                                    setConfirmRemoveId(isConfirmingRemove ? null : perm.id)
                                  }
                                  title={dict.app.remove}
                                  aria-label={dict.app.remove}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8E8E93] transition hover:bg-[#FF3B30]/10 hover:text-[#FF3B30] disabled:opacity-40"
                                >
                                  {isRowBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {canMutateRow && isConfirmingRemove && (
                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FF3B30]/[0.08] px-3 py-2 text-[12px]">
                            <span className="min-w-0 font-medium text-[#C62828]">
                              {fmt(dict.shareModal.removeMemberConfirm, {
                                email: perm.emailAddress || primaryLabel,
                              })}
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => setConfirmRemoveId(null)}
                                className="rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#6E6E73] ring-1 ring-black/[0.08]"
                              >
                                {dict.app.cancel}
                              </button>
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => void handleRemovePermission(perm)}
                                className="rounded-lg bg-[#FF3B30] px-2.5 py-1 text-[11.5px] font-semibold text-white"
                              >
                                {dict.app.remove}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {nonOwnerCount === 0 && (
                    <div className="bg-[#FAFAFC] px-4 py-2.5 text-center text-[12px] text-[#8E8E93]">
                      {dict.shareModal.membersEmpty}
                    </div>
                  )}
                </div>
              )}

              {memberActionError && (
                <div className="border-t border-black/[0.06] bg-[#FF3B30]/10 px-3.5 py-2.5 text-[12px] text-[#C62828]">
                  {memberActionError}
                </div>
              )}
            </div>
          </div>
            </>
          )}
        </section>

        {/* Section C: Alternative — Copy Message or Open Google Drive Web */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {dict.shareModal.secFallback}
          </h3>
          <div className="ios-card space-y-3 p-4">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void triggerCopy('message', inviteMessage)}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold transition active:scale-[0.98] ${
                  copiedKey === 'message'
                    ? 'bg-[#34C759] text-white shadow-sm'
                    : 'bg-[#1C1C1E] text-white shadow-sm hover:bg-[#2C2C2E]'
                }`}
              >
                {copiedKey === 'message' ? (
                  <Check className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {copiedKey === 'message' ? dict.app.copied : dict.shareModal.copyMessageBtn}
                </span>
              </button>

              {canSystemShare && (
                <button
                  type="button"
                  onClick={() => void handleSystemShareMessage()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[13px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] active:scale-[0.98]"
                >
                  <Share2 className="h-3.5 w-3.5 shrink-0 text-[#007AFF]" />
                  <span>{dict.shareModal.systemShareBtn}</span>
                </button>
              )}
            </div>

            <a
              href={driveUrl}
              target="_blank"
              rel="noreferrer"
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[13px] font-semibold text-[#007AFF] transition hover:bg-[#E5E5EA] active:scale-[0.99]"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              <span>
                {sharePlan.targetType === 'folder'
                  ? dict.shareModal.openDriveGuideBtn
                  : dict.shareModal.openSheetGuideBtn}
              </span>
            </a>

            <p className="text-[12px] leading-relaxed text-[#6E6E73]">
              {dict.shareModal.driveGuideSteps}
            </p>

            <div className="flex items-start gap-2 rounded-xl bg-[#007AFF]/[0.07] px-3 py-2.5 text-[12px] leading-relaxed text-[#0055B3]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#007AFF]" />
              <span>{dict.shareModal.firstTimeTip}</span>
            </div>
          </div>
        </section>
      </div>
    </SheetModal>
  );
}
