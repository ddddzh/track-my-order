import {
  Check,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  Folder,
  KeyRound,
  Mail,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import { lazyComponent } from '../../ui/LazyBoundary';

const SharedUnlockGuideSvg = lazyComponent(() =>
  import('../OnboardingSvgGuides').then((m) => m.SharedUnlockGuideSvg),
);

export type AccessBlockedCopiedKey = 'email' | 'folder' | 'sheet' | 'message';

interface AccessBlockedUnlockCardProps {
  dbName?: string;
  prioritizeRequest: boolean;
  isBusy: boolean;
  onUnlockViaPicker: () => Promise<void>;
}

export function AccessBlockedUnlockCard({
  dbName,
  prioritizeRequest,
  isBusy,
  onUnlockViaPicker,
}: AccessBlockedUnlockCardProps) {
  const { dict } = useI18n();

  return (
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

      {!prioritizeRequest && <SharedUnlockGuideSvg dbName={dbName} />}

      <button
        type="button"
        disabled={isBusy}
        onClick={() => void onUnlockViaPicker()}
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
  );
}

interface CopyableResourceRowProps {
  kind: 'folder' | 'sheet';
  url: string;
  copiedKey: AccessBlockedCopiedKey | null;
  onCopy: (key: AccessBlockedCopiedKey, value: string) => Promise<void>;
}

function CopyableResourceRow({ kind, url, copiedKey, onCopy }: CopyableResourceRowProps) {
  const { dict } = useI18n();
  const isCopied = copiedKey === kind;

  return (
    <div className="flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-2.5 py-2 ring-1 ring-black/[0.05]">
      {kind === 'folder' ? (
        <Folder className="h-3.5 w-3.5 shrink-0 text-[#FF9500]" />
      ) : (
        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-[#34C759]" />
      )}
      <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[#1C1C1E]">{url}</code>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        title={dict.app.openInDrive}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-[#007AFF] shadow-sm ring-1 ring-black/[0.05] transition hover:bg-[#007AFF]/5"
      >
        <ExternalLink className="h-3.5 w-3.5" />
      </a>
      <button
        type="button"
        onClick={() => void onCopy(kind, url)}
        title={dict.app.copy}
        className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold shadow-sm ring-1 ring-black/[0.05] transition active:scale-95 ${
          isCopied
            ? 'bg-[#34C759] text-white'
            : 'bg-white text-[#1C1C1E] hover:bg-black/[0.03]'
        }`}
      >
        {isCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        <span>{isCopied ? dict.app.copied : dict.app.copy}</span>
      </button>
    </div>
  );
}

interface AccessBlockedRequestCardProps {
  prioritizeRequest: boolean;
  folderUrl: string | null;
  sheetUrl: string;
  userEmail: string;
  desiredRole: 'writer' | 'reader';
  onDesiredRoleChange: (role: 'writer' | 'reader') => void;
  requestMessage: string;
  copiedKey: AccessBlockedCopiedKey | null;
  onCopy: (key: AccessBlockedCopiedKey, value: string) => Promise<void>;
}

export function AccessBlockedRequestCard({
  prioritizeRequest,
  folderUrl,
  sheetUrl,
  userEmail,
  desiredRole,
  onDesiredRoleChange,
  requestMessage,
  copiedKey,
  onCopy,
}: AccessBlockedRequestCardProps) {
  const { dict } = useI18n();

  return (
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
        <div className="space-y-1.5">
          <div className="flex items-start gap-2 text-[12.5px] leading-snug text-[#48484A]">
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#007AFF]/12 text-[10.5px] font-bold text-[#007AFF]">
              1
            </span>
            <span>{dict.accessBlocked.requestStep1}</span>
          </div>

          {folderUrl && (
            <CopyableResourceRow
              kind="folder"
              url={folderUrl}
              copiedKey={copiedKey}
              onCopy={onCopy}
            />
          )}
          <CopyableResourceRow kind="sheet" url={sheetUrl} copiedKey={copiedKey} onCopy={onCopy} />
        </div>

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
                onClick={() => void onCopy('email', userEmail)}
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

        <div className="space-y-1.5 pt-0.5">
          <div className="grid grid-cols-2 rounded-[10px] bg-[#E5E5EA]/75 p-0.5 text-[12px] font-medium">
            <button
              type="button"
              onClick={() => onDesiredRoleChange('writer')}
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
              onClick={() => onDesiredRoleChange('reader')}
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

        <div className="rounded-xl bg-[#F2F2F7] p-3 ring-1 ring-black/[0.05]">
          <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[#1C1C1E]">
            {requestMessage}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onCopy('message', requestMessage)}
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
}
