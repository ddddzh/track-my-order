import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink, Info, Link2, Share2 } from 'lucide-react';
import { SheetModal } from '../ui/SheetModal';
import { ShareInviteFormSection } from './share/ShareInviteFormSection';
import { useShareWorkspaceController } from './share/useShareWorkspaceController';

export function ShareWorkspaceModal() {
  const ctrl = useShareWorkspaceController();
  const {
    dict,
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
  } = ctrl;

  const [manualGuideOpen, setManualGuideOpen] = useState(false);

  if (!isOpen || !targetWs || !linkParams || !sharePlan) return null;

  const hasAnyTypedEmails =
    parsedEmailResult.valid.length > 0 || parsedEmailResult.invalid.length > 0;
  const showManualGuide =
    manualGuideOpen || permissionsUnavailable || Boolean(inviteError) || !canManageSharing;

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
                <span>{copiedKey === 'link' ? dict.app.copied : dict.shareModal.copyLinkBtn}</span>
              </button>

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

        {/* Section B: Grant Access & Collaborator List */}
        <ShareInviteFormSection
          targetType={sharePlan.targetType}
          canManageSharing={canManageSharing}
          emailInput={emailInput}
          onEmailInputChange={setEmailInput}
          role={role}
          onRoleChange={setRole}
          sendNotificationEmail={sendNotificationEmail}
          onSendNotificationEmailChange={setSendNotificationEmail}
          messageEdited={messageEdited}
          inviteMessage={inviteMessage}
          onInviteMessageChange={updateInviteMessage}
          onResetMessage={resetMessageToDefault}
          submittingInvite={submittingInvite}
          inviteSuccess={inviteSuccess}
          inviteError={inviteError}
          hasAnyTypedEmails={hasAnyTypedEmails}
          onGrantAccess={handleGrantAccess}
          permissions={permissions}
          loadingPermissions={loadingPermissions}
          permissionsUnavailable={permissionsUnavailable}
          memberActionError={memberActionError}
          currentUserEmail={currentUserEmail}
          busyPermissionId={busyPermissionId}
          confirmRemoveId={confirmRemoveId}
          onSetConfirmRemoveId={setConfirmRemoveId}
          onRefreshPermissions={fetchPermissions}
          onRoleUpdate={handleRoleUpdate}
          onRemovePermission={handleRemovePermission}
        />

        {/* Section C: Alternative — Copy Message or Expand Manual Google Drive Web Guide */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {dict.shareModal.secFallback}
          </h3>
          <div className="ios-card space-y-3 p-4">
            <button
              type="button"
              onClick={() => void triggerCopy('message', inviteMessage)}
              className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold transition active:scale-[0.98] ${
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

            <button
              type="button"
              aria-expanded={showManualGuide}
              onClick={() => setManualGuideOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#F2F2F7]/80 px-3 py-2 text-left text-[12px] font-semibold text-[#007AFF] transition hover:bg-[#E5E5EA]"
            >
              <span>
                {showManualGuide
                  ? dict.shareModal.manualGuideHide
                  : dict.shareModal.manualGuideShow}
              </span>
              {showManualGuide ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
            </button>

            {showManualGuide && (
              <div className="space-y-2.5 pt-0.5">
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
            )}
          </div>
        </section>
      </div>
    </SheetModal>
  );
}
