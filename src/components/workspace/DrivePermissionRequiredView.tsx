import {
  AlertCircle,
  KeyRound,
  Link2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

function DriveConsentGuideSvg() {
  const { dict } = useI18n();
  const d = dict.drivePermission;

  return (
    <div className="rounded-2xl bg-[#F2F2F7] p-3 ring-1 ring-black/[0.05]">
      <style>{`
        @keyframes tmoConsentCursor {
          0%, 10% { transform: translate(34px, 72px); }
          25%, 48% { transform: translate(34px, 72px); }
          68%, 92% { transform: translate(354px, 114px); }
          100% { transform: translate(34px, 72px); }
        }
        @keyframes tmoConsentCheckbox {
          0%, 22% { fill: #FFFFFF; stroke: #8E8E93; }
          28%, 94% { fill: #007AFF; stroke: #007AFF; }
          100% { fill: #FFFFFF; stroke: #8E8E93; }
        }
        @keyframes tmoConsentCheckmark {
          0%, 24% { opacity: 0; }
          30%, 94% { opacity: 1; }
          100% { opacity: 0; }
        }
        @keyframes tmoConsentRowHighlight {
          0%, 22% { fill: #FFFBEB; stroke: #F59E0B; }
          28%, 94% { fill: #EBF4FF; stroke: #007AFF; }
          100% { fill: #FFFBEB; stroke: #F59E0B; }
        }
        @keyframes tmoConsentContinuePress {
          0%, 70%, 82%, 100% { transform: scale(1); }
          75% { transform: scale(0.96); }
        }
      `}</style>

      <div className="mb-2 text-[12px] font-semibold text-[#1C1C1E]">{d.svgTitle}</div>

      <svg
        viewBox="0 0 420 142"
        className="block h-auto w-full rounded-xl bg-white ring-1 ring-black/[0.06]"
        role="img"
        aria-label={d.svgTitle}
      >
        {/* Window Header */}
        <rect x="0" y="0" width="420" height="30" rx="10" fill="#FAFAFC" />
        <line x1="0" y1="30" x2="420" y2="30" stroke="#E5E5EA" strokeWidth="1" />
        <circle cx="15" cy="15" r="4" fill="#34C759" />
        <text x="27" y="19" fill="#3A3A3C" fontSize="11" fontWeight="600">
          {d.svgHeader}
        </text>

        {/* Drive Permission Checkbox Row */}
        <rect
          x="14"
          y="40"
          width="392"
          height="52"
          rx="9"
          strokeWidth="1.5"
          style={{ animation: 'tmoConsentRowHighlight 4.8s ease-in-out infinite' }}
        />
        <rect
          x="26"
          y="58"
          width="16"
          height="16"
          rx="4"
          strokeWidth="1.6"
          style={{ animation: 'tmoConsentCheckbox 4.8s ease-in-out infinite' }}
        />
        <path
          d="M30 66.2l3 3 6-6.4"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ animation: 'tmoConsentCheckmark 4.8s ease-in-out infinite' }}
        />
        <text x="52" y="62" fill="#1C1C1E" fontSize="12" fontWeight="700">
          {d.svgDriveRowTitle}
        </text>
        <text x="52" y="79" fill="#6E6E73" fontSize="10.5" fontWeight="500">
          {d.svgDriveRowDesc}
        </text>

        {/* Required Badge */}
        <rect x="336" y="49" width="58" height="18" rx="9" fill="#007AFF" fillOpacity="0.12" />
        <text x="365" y="61" textAnchor="middle" fill="#007AFF" fontSize="9.5" fontWeight="700">
          {d.svgDriveScopeTag}
        </text>

        {/* Bottom Action Bar */}
        <rect x="248" y="104" width="68" height="25" rx="7" fill="#F2F2F7" />
        <text x="282" y="120" textAnchor="middle" fill="#6E6E73" fontSize="11" fontWeight="500">
          {dict.app.cancel}
        </text>

        <g
          style={{
            transformOrigin: '364px 116px',
            animation: 'tmoConsentContinuePress 4.8s ease-in-out infinite',
          }}
        >
          <rect x="322" y="104" width="84" height="25" rx="7" fill="#007AFF" />
          <text x="364" y="120" textAnchor="middle" fill="#FFFFFF" fontSize="11" fontWeight="700">
            {d.svgContinueBtn}
          </text>
        </g>

        {/* Cursor Pointer */}
        <g style={{ animation: 'tmoConsentCursor 4.8s cubic-bezier(0.4, 0, 0.2, 1) infinite' }}>
          <polygon
            points="0,0 0,16 4.6,12.2 8.2,18.5 11.2,17 7.6,10.6 13,10"
            fill="#1C1C1E"
            stroke="#FFFFFF"
            strokeWidth="1.3"
          />
        </g>
      </svg>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-medium text-[#48484A]">
        <span>{d.svgStep1}</span>
        <span className="text-[#007AFF]">{d.svgStep2}</span>
      </div>
    </div>
  );
}

export function DrivePermissionRequiredView() {
  const { dict, fmt } = useI18n();
  const {
    userProfile,
    rememberedAccount,
    pendingLink,
    driveScopeRetryNotice,
    busyMessage,
    grantDrivePermission,
    clearPendingLink,
  } = useAppStore();

  const d = dict.drivePermission;
  const email = (userProfile?.email || rememberedAccount?.email || '').trim();
  const isBusy = Boolean(busyMessage);

  return (
    <div data-testid="drive-permission-required-view" className="w-full space-y-4">
      {pendingLink && (
        <div
          data-drive-pending-link-card="true"
          className="ios-card border border-[#007AFF]/25 bg-[#007AFF]/[0.05] px-4 py-3.5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#007AFF]/12 text-[#007AFF]">
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
              <p className="text-[13px] font-medium leading-relaxed text-[#1C1C1E]">
                {fmt(d.pendingLinkNotice, {
                  name: pendingLink.name || dict.connect.pendingLinkUnnamed,
                })}
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={clearPendingLink}
              title={dict.connect.pendingLinkCancel}
              aria-label={dict.connect.pendingLinkCancel}
              className="rounded-full p-1 text-[#8E8E93] hover:bg-black/[0.06] hover:text-[#1C1C1E] disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="ios-card space-y-4 p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FF9500]/14 text-[#EA580C]">
            <KeyRound className="h-5.5 w-5.5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[18px] font-bold tracking-tight text-[#1C1C1E]">{d.title}</h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#48484A]">
              {email ? fmt(d.subtitle, { email }) : d.subtitleFallback}
            </p>
          </div>
        </div>

        <DriveConsentGuideSvg />

        <div className="flex items-start gap-2.5 rounded-xl bg-[#34C759]/[0.08] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#166534]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#34C759]" aria-hidden="true" />
          <span>{d.privacyNote}</span>
        </div>

        {driveScopeRetryNotice && (
          <div
            role="status"
            data-drive-retry-notice="true"
            className="flex items-start gap-2.5 rounded-xl border border-[#FF9500]/30 bg-[#FFF7ED] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#9A3412]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" aria-hidden="true" />
            <span>{d.retryStillUnchecked}</span>
          </div>
        )}

        <button
          type="button"
          disabled={isBusy}
          data-drive-grant-btn="true"
          onClick={() => void grantDrivePermission()}
          className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.98] disabled:opacity-50"
        >
          <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{d.authorizeBtn}</span>
        </button>
      </div>
    </div>
  );
}
