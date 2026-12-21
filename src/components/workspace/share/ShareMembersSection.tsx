import { Globe, Info, Loader2, RefreshCw, Trash2, Users } from 'lucide-react';
import type { DrivePermission } from '../../../services/workspaceShareService';
import type { TranslationDict } from '../../../i18n/en';
import { useI18n } from '../../../i18n';

function deriveShareMemberRowView(
  perm: DrivePermission,
  currentUserEmail: string,
  dict: TranslationDict,
) {
  const isOwner = perm.role === 'owner';
  const isOrganizer = perm.role === 'organizer' || perm.role === 'fileOrganizer';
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
    !isAnyone && perm.displayName && perm.emailAddress ? perm.emailAddress : null;
  const isWriter = perm.role === 'writer' || isOrganizer;

  const avatarClass = isAnyone
    ? 'bg-[#34C759]/12 text-[#1E8739]'
    : isProtectedRole
      ? 'bg-[#FF9500]/12 text-[#B86800]'
      : 'bg-[#007AFF]/10 text-[#007AFF]';

  const roleBadgeLabel = isOwner
    ? dict.shareModal.ownerRole
    : isOrganizer
      ? dict.shareModal.organizerRole
      : isWriter
        ? dict.app.readWrite
        : dict.app.readOnly;

  return {
    isAnyone,
    isSelf,
    isInherited,
    isProtectedRole,
    canMutateRow,
    isWriter,
    primaryLabel,
    secondaryLabel,
    avatarClass,
    roleBadgeLabel,
  };
}

interface ShareMemberRowProps {
  perm: DrivePermission;
  currentUserEmail: string;
  busyPermissionId: string | null;
  confirmRemoveId: string | null;
  onSetConfirmRemoveId: (id: string | null) => void;
  onRoleUpdate: (perm: DrivePermission, nextRole: 'reader' | 'writer') => Promise<void>;
  onRemovePermission: (perm: DrivePermission) => Promise<void>;
}

function ShareMemberRow({
  perm,
  currentUserEmail,
  busyPermissionId,
  confirmRemoveId,
  onSetConfirmRemoveId,
  onRoleUpdate,
  onRemovePermission,
}: ShareMemberRowProps) {
  const { dict, fmt } = useI18n();
  const view = deriveShareMemberRowView(perm, currentUserEmail, dict);
  const isRowBusy = busyPermissionId === perm.id;
  const isConfirmingRemove = confirmRemoveId === perm.id;

  return (
    <div className="px-3.5 py-3">
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${view.avatarClass}`}
          >
            {view.isAnyone ? (
              <Globe className="h-4 w-4" />
            ) : (
              (view.primaryLabel[0] || '?').toUpperCase()
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-[13.5px] font-semibold text-[#1C1C1E]">
                {view.primaryLabel}
              </span>
              {view.isSelf && (
                <span className="rounded-full bg-[#007AFF]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#007AFF]">
                  {dict.shareModal.selfBadge}
                </span>
              )}
              {view.isInherited && (
                <span className="rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-[#6E6E73]">
                  {dict.shareModal.inheritedBadge}
                </span>
              )}
            </div>
            {view.secondaryLabel && (
              <div className="truncate font-mono text-[11px] text-[#8E8E93]">
                {view.secondaryLabel}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!view.canMutateRow ? (
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                view.isProtectedRole
                  ? 'bg-[#FF9500]/12 text-[#B86800]'
                  : 'bg-[#F2F2F7] text-[#6E6E73]'
              }`}
            >
              {view.roleBadgeLabel}
            </span>
          ) : (
            <>
              <div className="inline-flex rounded-lg bg-[#F2F2F7] p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  disabled={isRowBusy}
                  onClick={() => void onRoleUpdate(perm, 'reader')}
                  className={`rounded-md px-2 py-1 transition ${
                    !view.isWriter
                      ? 'bg-white text-[#1C1C1E] shadow-sm'
                      : 'text-[#8E8E93] hover:text-[#1C1C1E]'
                  }`}
                >
                  {dict.app.readOnly}
                </button>
                <button
                  type="button"
                  disabled={isRowBusy}
                  onClick={() => void onRoleUpdate(perm, 'writer')}
                  className={`rounded-md px-2 py-1 transition ${
                    view.isWriter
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
                onClick={() => onSetConfirmRemoveId(isConfirmingRemove ? null : perm.id)}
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

      {view.canMutateRow && isConfirmingRemove && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FF3B30]/[0.08] px-3 py-2 text-[12px]">
          <span className="min-w-0 font-medium text-[#C62828]">
            {fmt(dict.shareModal.removeMemberConfirm, {
              email: perm.emailAddress || view.primaryLabel,
            })}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isRowBusy}
              onClick={() => onSetConfirmRemoveId(null)}
              className="rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#6E6E73] ring-1 ring-black/[0.08]"
            >
              {dict.app.cancel}
            </button>
            <button
              type="button"
              disabled={isRowBusy}
              onClick={() => void onRemovePermission(perm)}
              className="rounded-lg bg-[#FF3B30] px-2.5 py-1 text-[11.5px] font-semibold text-white"
            >
              {dict.app.remove}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface ShareMembersSectionProps {
  permissions: readonly DrivePermission[];
  loadingPermissions: boolean;
  permissionsUnavailable: boolean;
  memberActionError: string | null;
  currentUserEmail: string;
  busyPermissionId: string | null;
  confirmRemoveId: string | null;
  onSetConfirmRemoveId: (id: string | null) => void;
  onRefresh: () => Promise<void>;
  onRoleUpdate: (perm: DrivePermission, nextRole: 'reader' | 'writer') => Promise<void>;
  onRemovePermission: (perm: DrivePermission) => Promise<void>;
}

export function ShareMembersSection({
  permissions,
  loadingPermissions,
  permissionsUnavailable,
  memberActionError,
  currentUserEmail,
  busyPermissionId,
  confirmRemoveId,
  onSetConfirmRemoveId,
  onRefresh,
  onRoleUpdate,
  onRemovePermission,
}: ShareMembersSectionProps) {
  const { dict } = useI18n();
  const nonOwnerCount = permissions.filter((p) => p.role !== 'owner').length;

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between px-1">
        <h4 className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          <Users className="h-3.5 w-3.5" />
          <span>{dict.shareModal.secMembers}</span>
        </h4>
        <button
          type="button"
          disabled={loadingPermissions}
          onClick={() => void onRefresh()}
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
            {permissions.map((perm) => (
              <ShareMemberRow
                key={perm.id}
                perm={perm}
                currentUserEmail={currentUserEmail}
                busyPermissionId={busyPermissionId}
                confirmRemoveId={confirmRemoveId}
                onSetConfirmRemoveId={onSetConfirmRemoveId}
                onRoleUpdate={onRoleUpdate}
                onRemovePermission={onRemovePermission}
              />
            ))}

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
  );
}
