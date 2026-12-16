import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  Folder,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import {
  buildPermissionRequestMessage,
  getPrimaryResourceInfo,
  getWorkspaceResourceLinks,
} from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { copyTextSafely } from './copyTextSafely';
import {
  AccessBlockedRequestCard,
  AccessBlockedUnlockCard,
  type AccessBlockedCopiedKey,
} from './access/AccessBlockedActionCards';

interface SummaryResourceLinkProps {
  kind: 'folder' | 'sheet';
  label: string;
  url: string;
  copiedKey: AccessBlockedCopiedKey | null;
  onCopy: (key: AccessBlockedCopiedKey, value: string) => Promise<void>;
  openInDriveTitle: string;
  copyTitle: string;
}

function SummaryResourceLink({
  kind,
  label,
  url,
  copiedKey,
  onCopy,
  openInDriveTitle,
  copyTitle,
}: SummaryResourceLinkProps) {
  const isCopied = copiedKey === kind;
  const badgeClass =
    kind === 'folder'
      ? 'bg-[#FF9500]/12 text-[#B86800]'
      : 'bg-[#34C759]/12 text-[#1E8739]';

  return (
    <div className="space-y-1">
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${badgeClass}`}
      >
        {kind === 'folder' ? (
          <Folder className="h-3 w-3" />
        ) : (
          <FileSpreadsheet className="h-3 w-3" />
        )}
        {label}
      </span>
      <div className="flex items-center gap-1.5">
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[#007AFF] hover:underline"
        >
          {url}
        </a>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          title={openInDriveTitle}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-[#007AFF] ring-1 ring-black/[0.07] transition hover:bg-[#007AFF]/5"
        >
          <ExternalLink className="h-3 w-3" />
        </a>
        <button
          type="button"
          onClick={() => void onCopy(kind, url)}
          title={copyTitle}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-[#6E6E73] ring-1 ring-black/[0.07] transition hover:text-[#007AFF]"
        >
          {isCopied ? (
            <Check className="h-3 w-3 text-[#34C759]" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
        </button>
      </div>
    </div>
  );
}

export function AccessBlockedView() {
  const { locale, dict } = useI18n();
  const {
    accessBlocked,
    userProfile,
    busyMessage,
    openGoogleWorkspaceByLink,
    unlockBlockedWorkspaceViaPicker,
    dismissAccessBlocked,
    signInWithGoogle,
  } = useAppStore();

  const [desiredRole, setDesiredRole] = useState<'writer' | 'reader'>('writer');
  const [copiedKey, setCopiedKey] = useState<AccessBlockedCopiedKey | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!accessBlocked) return null;

  const { link, code, unlockAttempt } = accessBlocked;
  const resource = getPrimaryResourceInfo(link);
  const resourceLinks = getWorkspaceResourceLinks(link);
  const userEmail = userProfile?.email?.trim() || '';
  const isBusy = Boolean(busyMessage);
  const isReadOnlyUninit = code === 'READ_ONLY_UNINIT';
  const triedUnlock = unlockAttempt !== 'none';
  const prioritizeRequest = isReadOnlyUninit || triedUnlock;

  const subtitleText = isReadOnlyUninit
    ? dict.accessBlocked.subtitleReadOnlyUninit
    : unlockAttempt === 'picked_still_blocked'
      ? dict.accessBlocked.subtitlePickedStillBlocked
      : unlockAttempt === 'empty_or_cancelled'
        ? dict.accessBlocked.subtitleAfterUnlock
        : code === 'NOT_FOUND'
          ? dict.accessBlocked.subtitleNotFound
          : dict.accessBlocked.subtitle;

  const requestMessage = buildPermissionRequestMessage({
    dbName: link.name,
    resourceUrl: resource.url,
    resourceType: resource.resourceType,
    userEmail: userEmail || 'your-email@gmail.com',
    desiredRole,
    locale,
  });

  const handleCopy = async (key: AccessBlockedCopiedKey, value: string) => {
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

  const unlockCard = !isReadOnlyUninit ? (
    <AccessBlockedUnlockCard
      dbName={link.name}
      prioritizeRequest={prioritizeRequest}
      isBusy={isBusy}
      onUnlockViaPicker={unlockBlockedWorkspaceViaPicker}
    />
  ) : null;

  const requestCard = (
    <AccessBlockedRequestCard
      prioritizeRequest={prioritizeRequest}
      folderUrl={resourceLinks.folderUrl}
      sheetUrl={resourceLinks.sheetUrl}
      userEmail={userEmail}
      desiredRole={desiredRole}
      onDesiredRoleChange={setDesiredRole}
      requestMessage={requestMessage}
      copiedKey={copiedKey}
      onCopy={handleCopy}
    />
  );

  return (
    <div className="mt-7 w-full space-y-4">
      <div className="ios-card overflow-hidden">
        <div className="p-5">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                prioritizeRequest
                  ? 'bg-[#FF3B30]/12 text-[#FF3B30]'
                  : 'bg-[#FF9500]/14 text-[#FF9500]'
              }`}
            >
              <ShieldAlert className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-[18px] font-bold tracking-tight text-[#1C1C1E]">
                {dict.accessBlocked.title}
              </h2>
              <p className="mt-1 text-[13px] leading-relaxed text-[#6E6E73]">{subtitleText}</p>
            </div>
          </div>
        </div>

        <div className="divide-y divide-black/[0.06] border-t border-black/[0.06] bg-[#FAFAFC] text-[12.5px]">
          {link.name && (
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="shrink-0 text-[#8E8E93]">{dict.accessBlocked.targetDbLabel}</span>
              <span className="truncate font-semibold text-[#1C1C1E]">{link.name}</span>
            </div>
          )}

          {userEmail && (
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="shrink-0 text-[#8E8E93]">
                {dict.accessBlocked.currentAccountLabel}
              </span>
              <div className="flex min-w-0 items-center gap-1.5">
                <code className="truncate font-mono text-[12px] font-medium text-[#1C1C1E]">
                  {userEmail}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopy('email', userEmail)}
                  aria-label={dict.app.copy}
                  title={dict.app.copy}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-[#6E6E73] ring-1 ring-black/[0.07] transition hover:text-[#007AFF]"
                >
                  {copiedKey === 'email' ? (
                    <Check className="h-3 w-3 text-[#34C759]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2 px-4 py-2.5">
            <span className="text-[#8E8E93]">{dict.accessBlocked.resourceUrlLabel}</span>

            {resourceLinks.folderUrl && (
              <SummaryResourceLink
                kind="folder"
                label={dict.accessBlocked.resourceTypeFolder}
                url={resourceLinks.folderUrl}
                copiedKey={copiedKey}
                onCopy={handleCopy}
                openInDriveTitle={dict.app.openInDrive}
                copyTitle={dict.app.copy}
              />
            )}

            <SummaryResourceLink
              kind="sheet"
              label={dict.accessBlocked.resourceTypeSheet}
              url={resourceLinks.sheetUrl}
              copiedKey={copiedKey}
              onCopy={handleCopy}
              openInDriveTitle={dict.app.openInDrive}
              copyTitle={dict.app.copy}
            />
          </div>
        </div>
      </div>

      {prioritizeRequest ? (
        <>
          {requestCard}
          {unlockCard}
        </>
      ) : (
        <>
          {unlockCard}
          {requestCard}
        </>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void openGoogleWorkspaceByLink(link)}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 py-2.5 text-[13px] font-semibold text-[#007AFF] shadow-sm ring-1 ring-black/[0.07] transition hover:bg-[#007AFF]/[0.04] active:scale-[0.98] disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" />
          <span>{dict.app.retry}</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => void signInWithGoogle({ switchAccount: true })}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 py-2.5 text-[13px] font-semibold text-[#1C1C1E] shadow-sm ring-1 ring-black/[0.07] transition hover:bg-black/[0.02] active:scale-[0.98] disabled:opacity-50"
        >
          <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#6E6E73]" />
          <span>{dict.connect.switchAccount}</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={dismissAccessBlocked}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 py-2.5 text-[13px] font-semibold text-[#6E6E73] shadow-sm ring-1 ring-black/[0.07] transition hover:text-[#1C1C1E] active:scale-[0.98] disabled:opacity-50"
        >
          <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
          <span>{dict.accessBlocked.backToHome}</span>
        </button>
      </div>
    </div>
  );
}
