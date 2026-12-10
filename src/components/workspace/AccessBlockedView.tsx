import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Folder,
  FileSpreadsheet,
  KeyRound,
  Mail,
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
import { SharedUnlockGuideSvg } from './OnboardingSvgGuides';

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
  const [copiedKey, setCopiedKey] = useState<'email' | 'folder' | 'sheet' | 'message' | null>(null);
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

  const handleCopy = async (key: 'email' | 'folder' | 'sheet' | 'message', value: string) => {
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
    <section
      className={`ios-card overflow-hidden p-4 ${
        !prioritizeRequest ? 'ring-1 ring-[#007AFF]/25' : 'bg-white/85'
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
            !prioritizeRequest
              ? 'bg-[#007AFF]/12 text-[#007AFF]'
              : 'bg-black/[0.06] text-[#6E6E73]'
          }`}
        >
          <KeyRound className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-snug text-[#1C1C1E]">
            {dict.accessBlocked.unlockTitle}
          </h3>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[#6E6E73]">
            {dict.accessBlocked.unlockDesc}
          </p>
        </div>
      </div>

      {!prioritizeRequest && <SharedUnlockGuideSvg dbName={link.name} />}

      <button
        type="button"
        disabled={isBusy}
        onClick={() => void unlockBlockedWorkspaceViaPicker()}
        className={`mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-[14px] font-semibold transition active:scale-[0.99] disabled:opacity-50 ${
          !prioritizeRequest
            ? 'bg-[#007AFF] text-white shadow-sm hover:bg-[#0066D6]'
            : 'bg-[#F2F2F7] text-[#1C1C1E] hover:bg-[#E5E5EA]'
        }`}
      >
        <KeyRound className="h-4 w-4 shrink-0" />
        <span>{dict.accessBlocked.unlockBtn}</span>
      </button>
    </section>
  ) : null;

  const requestCard = (
    <section
      className={`ios-card overflow-hidden p-4 ${
        prioritizeRequest ? 'ring-1 ring-[#007AFF]/25' : ''
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
            prioritizeRequest
              ? 'bg-[#007AFF]/12 text-[#007AFF]'
              : 'bg-[#FF9500]/12 text-[#FF9500]'
          }`}
        >
          <Mail className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-snug text-[#1C1C1E]">
            {dict.accessBlocked.requestTitle}
          </h3>
        </div>
      </div>

      <div className="mt-3.5 space-y-3">
        {/* Step 1: Drive Resource URL(s) — folder (if dedicated) + database Sheet */}
        <div className="space-y-1.5">
          <div className="flex items-start gap-2 text-[12.5px] leading-snug text-[#48484A]">
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#007AFF]/12 text-[10.5px] font-bold text-[#007AFF]">
              1
            </span>
            <span>{dict.accessBlocked.requestStep1}</span>
          </div>

          {resourceLinks.folderUrl && (
            <div className="flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-2.5 py-2 ring-1 ring-black/[0.05]">
              <Folder className="h-3.5 w-3.5 shrink-0 text-[#FF9500]" />
              <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[#1C1C1E]">
                {resourceLinks.folderUrl}
              </code>
              <a
                href={resourceLinks.folderUrl}
                target="_blank"
                rel="noreferrer"
                title={dict.app.openInDrive}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-[#007AFF] shadow-sm ring-1 ring-black/[0.05] transition hover:bg-[#007AFF]/5"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                onClick={() => void handleCopy('folder', resourceLinks.folderUrl || '')}
                title={dict.app.copy}
                className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold shadow-sm ring-1 ring-black/[0.05] transition active:scale-95 ${
                  copiedKey === 'folder'
                    ? 'bg-[#34C759] text-white'
                    : 'bg-white text-[#1C1C1E] hover:bg-black/[0.03]'
                }`}
              >
                {copiedKey === 'folder' ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedKey === 'folder' ? dict.app.copied : dict.app.copy}</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-2.5 py-2 ring-1 ring-black/[0.05]">
            <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-[#34C759]" />
            <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[#1C1C1E]">
              {resourceLinks.sheetUrl}
            </code>
            <a
              href={resourceLinks.sheetUrl}
              target="_blank"
              rel="noreferrer"
              title={dict.app.openInDrive}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-[#007AFF] shadow-sm ring-1 ring-black/[0.05] transition hover:bg-[#007AFF]/5"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onClick={() => void handleCopy('sheet', resourceLinks.sheetUrl)}
              title={dict.app.copy}
              className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold shadow-sm ring-1 ring-black/[0.05] transition active:scale-95 ${
                copiedKey === 'sheet'
                  ? 'bg-[#34C759] text-white'
                  : 'bg-white text-[#1C1C1E] hover:bg-black/[0.03]'
              }`}
            >
              {copiedKey === 'sheet' ? (
                <Check className="h-3 w-3" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{copiedKey === 'sheet' ? dict.app.copied : dict.app.copy}</span>
            </button>
          </div>
        </div>

        {/* Step 2: Signed-in Gmail */}
        <div className="space-y-1.5">
          <div className="flex items-start gap-2 text-[12.5px] leading-snug text-[#48484A]">
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#007AFF]/12 text-[10.5px] font-bold text-[#007AFF]">
              2
            </span>
            <span>{dict.accessBlocked.requestStep2}</span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#007AFF]/[0.07] px-3 py-2 ring-1 ring-[#007AFF]/15">
            <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-semibold text-[#007AFF]">
              {userEmail || '—'}
            </code>
            {userEmail && (
              <button
                type="button"
                onClick={() => void handleCopy('email', userEmail)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold shadow-sm transition active:scale-95 ${
                  copiedKey === 'email'
                    ? 'bg-[#34C759] text-white'
                    : 'bg-white text-[#007AFF] ring-1 ring-black/[0.05] hover:bg-[#007AFF]/5'
                }`}
              >
                {copiedKey === 'email' ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedKey === 'email' ? dict.app.copied : dict.app.copy}</span>
              </button>
            )}
          </div>
        </div>

        {/* Role Selector Pill + Explanation */}
        <div className="space-y-1.5 pt-0.5">
          <div className="grid grid-cols-2 rounded-[10px] bg-[#E5E5EA]/75 p-0.5 text-[12px] font-medium">
            <button
              type="button"
              onClick={() => setDesiredRole('writer')}
              className={`rounded-[8px] px-2.5 py-1.5 transition ${
                desiredRole === 'writer'
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73] hover:text-[#1C1C1E]'
              }`}
            >
              {dict.shareModal.roleWriter}
            </button>
            <button
              type="button"
              onClick={() => setDesiredRole('reader')}
              className={`rounded-[8px] px-2.5 py-1.5 transition ${
                desiredRole === 'reader'
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73] hover:text-[#1C1C1E]'
              }`}
            >
              {dict.shareModal.roleReader}
            </button>
          </div>
          <p className="text-[11.5px] leading-relaxed text-[#8E8E93]">
            {dict.accessBlocked.requestRoleGuide}
          </p>
        </div>

        {/* Ready-to-send Message Preview */}
        <div className="rounded-xl bg-[#F2F2F7] p-3 ring-1 ring-black/[0.05]">
          <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[#1C1C1E]">
            {requestMessage}
          </p>
        </div>

        {/* Copy Permission Request Button */}
        <button
          type="button"
          onClick={() => void handleCopy('message', requestMessage)}
          className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-[14px] font-semibold transition active:scale-[0.99] ${
            copiedKey === 'message'
              ? 'bg-[#34C759] text-white shadow-sm'
              : prioritizeRequest
                ? 'bg-[#007AFF] text-white shadow-sm hover:bg-[#0066D6]'
                : 'bg-[#1C1C1E] text-white shadow-sm hover:bg-[#2C2C2E]'
          }`}
        >
          {copiedKey === 'message' ? (
            <Check className="h-4 w-4 shrink-0" />
          ) : (
            <Copy className="h-4 w-4 shrink-0" />
          )}
          <span>
            {copiedKey === 'message'
              ? dict.accessBlocked.copiedRequest
              : dict.accessBlocked.copyRequestBtn}
          </span>
        </button>
      </div>
    </section>
  );

  return (
    <div className="mt-7 w-full space-y-4">
      {/* Header & Summary Card */}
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

        {/* Summary Info Strip */}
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
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FF9500]/12 px-2 py-0.5 text-[10.5px] font-semibold text-[#B86800]">
                  <Folder className="h-3 w-3" />
                  {dict.accessBlocked.resourceTypeFolder}
                </span>
                <div className="flex items-center gap-1.5">
                  <a
                    href={resourceLinks.folderUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[#007AFF] hover:underline"
                  >
                    {resourceLinks.folderUrl}
                  </a>
                  <a
                    href={resourceLinks.folderUrl}
                    target="_blank"
                    rel="noreferrer"
                    title={dict.app.openInDrive}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-[#007AFF] ring-1 ring-black/[0.07] transition hover:bg-[#007AFF]/5"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopy('folder', resourceLinks.folderUrl || '')}
                    title={dict.app.copy}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-[#6E6E73] ring-1 ring-black/[0.07] transition hover:text-[#007AFF]"
                  >
                    {copiedKey === 'folder' ? (
                      <Check className="h-3 w-3 text-[#34C759]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#34C759]/12 px-2 py-0.5 text-[10.5px] font-semibold text-[#1E8739]">
                <FileSpreadsheet className="h-3 w-3" />
                {dict.accessBlocked.resourceTypeSheet}
              </span>
              <div className="flex items-center gap-1.5">
                <a
                  href={resourceLinks.sheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[#007AFF] hover:underline"
                >
                  {resourceLinks.sheetUrl}
                </a>
                <a
                  href={resourceLinks.sheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={dict.app.openInDrive}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-[#007AFF] ring-1 ring-black/[0.07] transition hover:bg-[#007AFF]/5"
                >
                  <ExternalLink className="h-3 w-3" />
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopy('sheet', resourceLinks.sheetUrl)}
                  title={dict.app.copy}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-[#6E6E73] ring-1 ring-black/[0.07] transition hover:text-[#007AFF]"
                >
                  {copiedKey === 'sheet' ? (
                    <Check className="h-3 w-3 text-[#34C759]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Prioritized Action Cards */}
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

      {/* Bottom Action Bar */}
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
