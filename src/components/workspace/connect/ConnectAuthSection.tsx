import {
  CheckCircle2,
  KeyRound,
  Link2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import type { GoogleUserProfile } from '../../../types/domain';
import { useI18n } from '../../../i18n';

export function ConnectBrandHeader() {
  const { locale, dict, setLocale } = useI18n();

  return (
    <>
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <div
          role="group"
          aria-label={dict.app.language}
          className="inline-flex rounded-full bg-white p-0.5 shadow-sm ring-1 ring-black/[0.06]"
        >
          <button
            type="button"
            onClick={() => setLocale('en')}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              locale === 'en' ? 'bg-[#007AFF] text-white' : 'text-[#6E6E73] hover:text-[#1C1C1E]'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => setLocale('zh-CN')}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              locale === 'zh-CN' ? 'bg-[#007AFF] text-white' : 'text-[#6E6E73] hover:text-[#1C1C1E]'
            }`}
          >
            中文
          </button>
        </div>
      </div>

      <div className="text-center">
        <div className="mx-auto flex h-15 w-15 items-center justify-center rounded-[18px] bg-[#007AFF] p-3.5 text-white shadow-lg shadow-[#007AFF]/20">
          <CheckCircle2 className="h-8 w-8" />
        </div>
        <h1 className="mt-4 text-[26px] font-bold tracking-tight text-[#1C1C1E]">
          {dict.app.name}
        </h1>
        <p className="mt-1 text-[14px] text-[#6E6E73]">{dict.app.tagline}</p>
        <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#1E8739] shadow-sm ring-1 ring-black/[0.06]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#34C759]" />
          <span>{dict.app.privacyPill}</span>
        </div>
      </div>
    </>
  );
}

interface ConnectUnauthSectionProps {
  pendingLinkName: string | null | undefined;
  hasPendingLink: boolean;
  hasGoogleConfig: boolean;
  rememberedEmail: string | undefined;
  iosPwa: boolean;
  busy: boolean;
  onClearPendingLink: () => void;
  onPrimarySignIn: () => void;
  onSwitchAccountSignIn: () => void;
  onOpenConfigModal: () => void;
}

export function ConnectUnauthSection({
  pendingLinkName,
  hasPendingLink,
  hasGoogleConfig,
  rememberedEmail,
  iosPwa,
  busy,
  onClearPendingLink,
  onPrimarySignIn,
  onSwitchAccountSignIn,
  onOpenConfigModal,
}: ConnectUnauthSectionProps) {
  const { dict, fmt } = useI18n();
  const primaryButtonText = hasGoogleConfig
    ? rememberedEmail
      ? fmt(dict.connect.continueAsEmail, { email: rememberedEmail })
      : dict.connect.continueGoogle
    : dict.connect.configureGoogleFirst;

  return (
    <div className="mt-7 space-y-4">
      {hasPendingLink && (
        <div className="ios-card border border-[#007AFF]/25 bg-[#007AFF]/[0.05] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF]">
                <Link2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[#1C1C1E]">
                  {dict.connect.pendingLinkBannerTitle}
                </div>
                <p className="mt-0.5 text-[13px] leading-relaxed text-[#48484A]">
                  {fmt(dict.connect.pendingLinkBannerDesc, {
                    name: pendingLinkName || dict.connect.pendingLinkUnnamed,
                  })}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClearPendingLink}
              title={dict.connect.pendingLinkCancel}
              className="rounded-full p-1 text-[#8E8E93] hover:bg-black/[0.06] hover:text-[#1C1C1E]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="ios-card overflow-hidden">
        <div className="px-6 pb-5 pt-6 text-center">
          <h2 className="text-[17px] font-semibold text-[#1C1C1E]">{dict.connect.signInTitle}</h2>
          <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-[#6E6E73]">
            {dict.connect.signInSubtitle}
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={onPrimarySignIn}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.98] disabled:opacity-50"
          >
            {hasGoogleConfig ? (
              <LogIn className="h-4.5 w-4.5 shrink-0" />
            ) : (
              <KeyRound className="h-4.5 w-4.5 shrink-0" />
            )}
            <span className="truncate">{primaryButtonText}</span>
          </button>

          {hasGoogleConfig && rememberedEmail && (
            <button
              type="button"
              disabled={busy}
              onClick={onSwitchAccountSignIn}
              className="mt-2.5 text-[12.5px] font-medium text-[#6E6E73] transition hover:text-[#1C1C1E] disabled:opacity-50"
            >
              {dict.connect.useAnotherAccount}
            </button>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-black/[0.06] bg-[#FAFAFC] px-5 py-2.5 text-[12px] text-[#8E8E93]">
          <span>{iosPwa ? dict.connect.iosPwaDetected : dict.connect.supportsMobile}</span>
          <button
            type="button"
            onClick={onOpenConfigModal}
            className="font-medium text-[#8E8E93] underline decoration-dotted hover:text-[#1C1C1E]"
          >
            {dict.connect.apiConfig}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ConnectSignedInAccountBarProps {
  userProfile: GoogleUserProfile | null;
  sessionExpired: boolean;
  busy: boolean;
  onSwitchAccount: () => void;
  onSignOut: () => void;
  onReconnect: () => void;
}

export function ConnectSignedInAccountBar({
  userProfile,
  sessionExpired,
  busy,
  onSwitchAccount,
  onSignOut,
  onReconnect,
}: ConnectSignedInAccountBarProps) {
  const { dict, fmt } = useI18n();

  return (
    <>
      <div className="ios-card flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {userProfile?.picture ? (
            <img
              src={userProfile.picture}
              alt={userProfile.name}
              className="h-6.5 w-6.5 shrink-0 rounded-full ring-1 ring-black/[0.08]"
            />
          ) : (
            <div className="flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-full bg-[#34C759]/12 p-1 text-[#1E8739]">
              <UserCheck className="h-3.5 w-3.5" />
            </div>
          )}
          <span className="truncate text-[13px] font-medium text-[#1C1C1E]">
            {fmt(dict.connect.signedInBanner, { email: userProfile?.email || 'Google' })}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={onSwitchAccount}
            className="rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[12px] font-medium text-[#3A3A3C] hover:bg-[#E5E5EA] disabled:opacity-50"
          >
            {dict.connect.switchAccount}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1 rounded-full bg-[#FF3B30]/10 px-2.5 py-1 text-[12px] font-medium text-[#FF3B30] hover:bg-[#FF3B30]/15"
          >
            <LogOut className="h-3 w-3" />
            <span>{dict.connect.signOutBtn}</span>
          </button>
        </div>
      </div>

      {sessionExpired && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-[#FF9500]/14 px-4 py-2.5 text-[12.5px] font-medium text-[#9A5200] ring-1 ring-[#FF9500]/25">
          <span>{dict.app.sessionExpired}</span>
          <button
            type="button"
            disabled={busy}
            onClick={onReconnect}
            className="shrink-0 rounded-full bg-[#FF9500] px-3 py-1 text-[12px] font-semibold text-white shadow-sm transition hover:bg-[#E08600] disabled:opacity-50"
          >
            {dict.app.reconnect}
          </button>
        </div>
      )}
    </>
  );
}

export function ConnectOpeningDirectDbCard({ pendingName }: { pendingName?: string | null }) {
  const { dict, fmt } = useI18n();

  return (
    <div className="ios-card px-6 py-10 text-center">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#007AFF]/10 text-[#007AFF]">
        <RefreshCw className="h-5 w-5 animate-spin" />
      </div>
      <div className="mt-3.5 text-[15px] font-semibold text-[#1C1C1E]">
        {pendingName
          ? fmt(dict.sync.openingDirectDb, { name: pendingName })
          : dict.sync.openingDirectDbUnnamed}
      </div>
    </div>
  );
}
