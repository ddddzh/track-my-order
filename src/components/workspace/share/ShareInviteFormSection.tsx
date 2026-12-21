import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RotateCcw,
  Send,
  UserPlus,
} from 'lucide-react';
import type { DrivePermission } from '../../../services/workspaceShareService';
import { useI18n } from '../../../i18n';
import { ShareMembersSection } from './ShareMembersSection';

interface ShareDirectInviteFormCardProps {
  emailInput: string;
  onEmailInputChange: (val: string) => void;
  role: 'writer' | 'reader';
  onRoleChange: (role: 'writer' | 'reader') => void;
  sendNotificationEmail: boolean;
  onSendNotificationEmailChange: (checked: boolean) => void;
  messageEdited: boolean;
  inviteMessage: string;
  onInviteMessageChange: (val: string) => void;
  onResetMessage: () => void;
  submittingInvite: boolean;
  inviteSuccess: string | null;
  inviteError: string | null;
  hasAnyTypedEmails: boolean;
  onGrantAccess: (e: React.FormEvent) => Promise<void>;
}

function ShareDirectInviteFormCard({
  emailInput,
  onEmailInputChange,
  role,
  onRoleChange,
  sendNotificationEmail,
  onSendNotificationEmailChange,
  messageEdited,
  inviteMessage,
  onInviteMessageChange,
  onResetMessage,
  submittingInvite,
  inviteSuccess,
  inviteError,
  hasAnyTypedEmails,
  onGrantAccess,
}: ShareDirectInviteFormCardProps) {
  const { dict } = useI18n();

  return (
    <form onSubmit={(e) => void onGrantAccess(e)} className="ios-card space-y-3.5 p-4">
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
          onChange={(e) => onEmailInputChange(e.target.value)}
          placeholder={dict.shareModal.emailPlaceholder}
          className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
      </div>

      <div>
        <span className="mb-1.5 block text-[12px] font-semibold text-[#48484A]">
          {dict.shareModal.roleLabel}
        </span>
        <div className="grid grid-cols-2 rounded-[10px] bg-[#E5E5EA]/75 p-0.5 text-[12.5px] font-medium">
          <button
            type="button"
            onClick={() => onRoleChange('writer')}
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
            onClick={() => onRoleChange('reader')}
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

      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-[#F2F2F7]/70 px-3 py-2.5 text-[12.5px] leading-snug text-[#48484A]">
        <input
          type="checkbox"
          checked={sendNotificationEmail}
          onChange={(e) => onSendNotificationEmailChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]"
        />
        <span>{dict.shareModal.notifyToggle}</span>
      </label>

      {sendNotificationEmail && (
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
                onClick={onResetMessage}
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
            onChange={(e) => onInviteMessageChange(e.target.value)}
            className="w-full resize-y rounded-xl bg-[#F2F2F7] px-3 py-2.5 leading-relaxed text-[#1C1C1E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
          />
        </div>
      )}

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
          <p className="pl-6 text-[11.5px] text-[#6E6E73]">{dict.shareModal.secFallback}</p>
        </div>
      )}

      <button
        type="submit"
        disabled={submittingInvite || !hasAnyTypedEmails}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#007AFF] px-4 py-3 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-45"
      >
        {submittingInvite ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Send className="h-4 w-4" />
        )}
        <span>
          {sendNotificationEmail ? dict.shareModal.sendInviteBtn : dict.shareModal.grantOnlyBtn}
        </span>
      </button>
    </form>
  );
}

interface ShareInviteFormSectionProps extends ShareDirectInviteFormCardProps {
  targetType: 'folder' | 'sheet';
  canManageSharing: boolean;
  permissions: readonly DrivePermission[];
  loadingPermissions: boolean;
  permissionsUnavailable: boolean;
  memberActionError: string | null;
  currentUserEmail: string;
  busyPermissionId: string | null;
  confirmRemoveId: string | null;
  onSetConfirmRemoveId: (id: string | null) => void;
  onRefreshPermissions: () => Promise<void>;
  onRoleUpdate: (perm: DrivePermission, nextRole: 'reader' | 'writer') => Promise<void>;
  onRemovePermission: (perm: DrivePermission) => Promise<void>;
}

export function ShareInviteFormSection(props: ShareInviteFormSectionProps) {
  const { dict } = useI18n();

  return (
    <section className="space-y-3">
      <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        <UserPlus className="h-3.5 w-3.5 text-[#34C759]" />
        <span>{dict.shareModal.secDirectInvite}</span>
      </h3>

      {props.targetType === 'sheet' && (
        <div className="flex items-start gap-2 rounded-xl bg-[#FF9500]/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-[#9A5B00]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9500]" />
          <span>{dict.shareModal.flatSheetOnlyNotice}</span>
        </div>
      )}

      {!props.canManageSharing ? (
        <div className="ios-card flex items-start gap-2.5 px-4 py-3.5 text-[12.5px] leading-relaxed text-[#6E6E73]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#007AFF]" />
          <span>{dict.shareModal.noSharePermissionNotice}</span>
        </div>
      ) : (
        <>
          <ShareDirectInviteFormCard
            emailInput={props.emailInput}
            onEmailInputChange={props.onEmailInputChange}
            role={props.role}
            onRoleChange={props.onRoleChange}
            sendNotificationEmail={props.sendNotificationEmail}
            onSendNotificationEmailChange={props.onSendNotificationEmailChange}
            messageEdited={props.messageEdited}
            inviteMessage={props.inviteMessage}
            onInviteMessageChange={props.onInviteMessageChange}
            onResetMessage={props.onResetMessage}
            submittingInvite={props.submittingInvite}
            inviteSuccess={props.inviteSuccess}
            inviteError={props.inviteError}
            hasAnyTypedEmails={props.hasAnyTypedEmails}
            onGrantAccess={props.onGrantAccess}
          />

          <ShareMembersSection
            permissions={props.permissions}
            loadingPermissions={props.loadingPermissions}
            permissionsUnavailable={props.permissionsUnavailable}
            memberActionError={props.memberActionError}
            currentUserEmail={props.currentUserEmail}
            busyPermissionId={props.busyPermissionId}
            confirmRemoveId={props.confirmRemoveId}
            onSetConfirmRemoveId={props.onSetConfirmRemoveId}
            onRefresh={props.onRefreshPermissions}
            onRoleUpdate={props.onRoleUpdate}
            onRemovePermission={props.onRemovePermission}
          />
        </>
      )}
    </section>
  );
}
