import { type KeyboardEvent, type MouseEvent } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { sanitizeExternalHttpUrl } from '../../lib/attachmentPreview';
import { resolveTracking } from '../../lib/carrier';
import { useI18n } from '../../i18n';
import { useCopyFeedback } from './useCopyFeedback';

interface TrackingLinkWithCopyProps {
  seq?: number | string;
  customLabel?: string;
  carrier?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  linkColor?: string;
  compact?: boolean;
  framed?: boolean;
  /**
   * Enables smart middle truncation (e.g. `1Z999…6784`) for compact list rows.
   * Defaults to `false` so detail sheets preserve the full tracking number on touch devices.
   */
  truncate?: boolean;
  /** Maximum characters before middle truncation applies (default: `10`, e.g. `1Z999…6784`). */
  maxTrackingChars?: number;
  className?: string;
}

const DEFAULT_MAX_TRACKING_CHARS = 10;

/**
 * Smart middle truncation for carrier tracking numbers (e.g. `1Z999AA10123456784` -> `1Z999…6784`).
 * Preserves the carrier prefix and the searchable last 4 digits while honoring any finite `maxChars`.
 */
export function formatTruncatedTracking(
  trackingNumber: string,
  maxChars = DEFAULT_MAX_TRACKING_CHARS,
): string {
  const clean = trackingNumber.trim();
  if (!clean) return '';
  if (maxChars === Number.POSITIVE_INFINITY) return clean;

  const limit = Number.isFinite(maxChars) ? Math.floor(maxChars) : DEFAULT_MAX_TRACKING_CHARS;
  if (clean.length <= limit) return clean;

  if (limit >= 10) {
    const suffixLen = 4;
    const prefixLen = Math.max(4, limit - suffixLen - 1);
    return `${clean.slice(0, prefixLen)}…${clean.slice(-suffixLen)}`;
  }

  const effectiveMax = Math.max(5, limit);
  const suffixLen = Math.min(4, Math.floor((effectiveMax - 1) / 2));
  const prefixLen = Math.max(2, effectiveMax - 1 - suffixLen);
  return `${clean.slice(0, prefixLen)}…${clean.slice(-suffixLen)}`;
}

export function stopTrackingLinkClick(e: Pick<MouseEvent<HTMLElement>, 'stopPropagation'>): void {
  e.stopPropagation();
}

export function stopTrackingActivationKeyDown(
  e: Pick<KeyboardEvent<HTMLElement>, 'key' | 'stopPropagation'>,
): void {
  if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
    e.stopPropagation();
  }
}

export async function handleTrackingCopyClick(
  e: Pick<MouseEvent<HTMLElement>, 'stopPropagation'>,
  textToCopy: string,
  writeText: (text: string) => Promise<void>,
  onCopied: () => void,
): Promise<boolean> {
  e.stopPropagation();
  if (!textToCopy) return false;
  try {
    await writeText(textToCopy);
    onCopied();
    return true;
  } catch {
    return false;
  }
}

function CarrierAndNumberTokens({
  carrier,
  displayTracking,
  fallbackText,
  numberWrapClass,
  showExternalIcon,
}: {
  carrier: string;
  displayTracking: string;
  fallbackText?: string;
  numberWrapClass: string;
  showExternalIcon: boolean;
}) {
  return (
    <>
      {carrier && (
        <span
          title={carrier}
          className="min-w-0 max-w-[96px] truncate leading-[1.3] font-semibold text-[#52525B]"
        >
          {carrier}
        </span>
      )}
      {carrier && displayTracking && (
        <span className="shrink-0 text-[#A1A1AA]" aria-hidden="true">
          ·
        </span>
      )}
      <span className={numberWrapClass}>{displayTracking || fallbackText}</span>
      {showExternalIcon && (
        <ExternalLink className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
      )}
    </>
  );
}

interface TrackingCoreDisplayProps {
  hasTracking: boolean;
  safeResolvedUrl: string;
  carrier: string;
  rawTrackingNumber: string;
  displayTracking: string;
  linkColor: string;
  textSizeClass: string;
  numberWrapClass: string;
}

function TrackingCoreDisplay({
  hasTracking,
  safeResolvedUrl,
  carrier,
  rawTrackingNumber,
  displayTracking,
  linkColor,
  textSizeClass,
  numberWrapClass,
}: TrackingCoreDisplayProps) {
  const { dict } = useI18n();

  if (!hasTracking) {
    return (
      <span className={`font-mono leading-[1.3] text-[#8E8E93] ${textSizeClass}`}>
        {dict.app.noTracking}
      </span>
    );
  }

  if (safeResolvedUrl) {
    const ariaLabel = rawTrackingNumber
      ? `${dict.inbox.openTracking}: ${carrier ? `${carrier} ` : ''}${rawTrackingNumber}`
      : dict.inbox.openTracking;

    return (
      <a
        href={safeResolvedUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={stopTrackingLinkClick}
        onKeyDown={stopTrackingActivationKeyDown}
        title={rawTrackingNumber || dict.inbox.openTracking}
        aria-label={ariaLabel}
        style={{ color: linkColor }}
        className={`inline-flex min-w-0 max-w-full items-center gap-1 overflow-hidden font-medium leading-[1.3] hover:underline focus-visible:outline-none focus-visible:underline ${textSizeClass}`}
      >
        <CarrierAndNumberTokens
          carrier={carrier}
          displayTracking={displayTracking}
          fallbackText={dict.detail.trackParcel}
          numberWrapClass={numberWrapClass}
          showExternalIcon={!displayTracking}
        />
      </a>
    );
  }

  return (
    <span
      title={rawTrackingNumber}
      className={`inline-flex min-w-0 max-w-full items-center gap-1 overflow-hidden leading-[1.3] text-[#3A3A3C] ${textSizeClass}`}
    >
      <CarrierAndNumberTokens
        carrier={carrier}
        displayTracking={displayTracking}
        numberWrapClass={numberWrapClass}
        showExternalIcon={false}
      />
    </span>
  );
}

function TrackingCopyActionButton({
  framed,
  copied,
  label,
  onCopy,
}: {
  framed: boolean;
  copied: boolean;
  label: string;
  onCopy: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  const baseClass = framed
    ? `relative inline-flex min-h-[24px] min-w-[28px] shrink-0 items-center justify-center self-stretch rounded-r-[5px] border-l border-black/[0.08] px-1.5 transition active:scale-95 after:absolute after:-inset-y-2 after:-inset-x-1.5 after:content-[''] md:after:inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#007AFF]/40`
    : `relative inline-flex h-6 w-6 min-h-[24px] min-w-[24px] shrink-0 items-center justify-center rounded-[5px] transition active:scale-95 after:absolute after:-inset-2 after:content-[''] md:after:inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40`;
  const stateClass = copied
    ? 'bg-[#DCFCE7] text-[#15803D]'
    : framed
      ? 'text-[#71717A] hover:bg-black/[0.05] hover:text-[#1C1C1E]'
      : 'text-[#71717A] hover:bg-black/[0.06] hover:text-[#1C1C1E]';

  return (
    <button
      type="button"
      data-u4b-copy="true"
      onClick={onCopy}
      onKeyDown={stopTrackingActivationKeyDown}
      aria-label={label}
      title={label}
      className={`${baseClass} ${stateClass}`}
    >
      {copied ? (
        <Check className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
      ) : (
        <Copy className="h-3 w-3" strokeWidth={1.9} aria-hidden="true" />
      )}
    </button>
  );
}

/**
 * Locked `U4b` integrated light-gray micro-framed tracking pill:
 * `[ Carrier · 1Z999…6784 | monochrome SVG Copy ]`
 */
export function TrackingLinkWithCopy({
  seq,
  customLabel,
  carrier,
  trackingNumber,
  trackingUrl,
  linkColor = '#3A3A3C',
  compact = false,
  framed = true,
  truncate = false,
  maxTrackingChars = DEFAULT_MAX_TRACKING_CHARS,
  className = '',
}: TrackingLinkWithCopyProps) {
  const { dict } = useI18n();
  const { copiedKey, markCopied } = useCopyFeedback(1500);
  const copied = copiedKey === 'copied';

  const resolved = resolveTracking({ carrier, trackingNumber, trackingUrl });
  const hasSeq = seq !== undefined && seq !== null && seq !== '';
  const hasTracking = Boolean(resolved.trackingNumber || resolved.url);
  const displayTracking =
    resolved.trackingNumber && truncate
      ? formatTruncatedTracking(resolved.trackingNumber, maxTrackingChars)
      : resolved.trackingNumber;

  const handleCopy = async (e: MouseEvent<HTMLButtonElement>) => {
    const textToCopy = resolved.trackingNumber || resolved.url || '';
    await handleTrackingCopyClick(
      e,
      textToCopy,
      (text) => navigator.clipboard.writeText(text),
      () => markCopied('copied'),
    );
  };

  const trackingContent = (
    <TrackingCoreDisplay
      hasTracking={hasTracking}
      safeResolvedUrl={resolved.url ? sanitizeExternalHttpUrl(resolved.url) : ''}
      carrier={resolved.carrier}
      rawTrackingNumber={resolved.trackingNumber}
      displayTracking={displayTracking}
      linkColor={linkColor}
      textSizeClass={compact ? 'text-[11px]' : 'text-[11.5px]'}
      numberWrapClass={
        truncate
          ? 'min-w-0 truncate leading-[1.3] font-mono tracking-tight'
          : 'min-w-0 break-all leading-[1.3] font-mono tracking-tight'
      }
    />
  );

  const copyLabel = copied ? dict.app.copied : dict.inbox.copyTracking;

  if (!framed) {
    return (
      <div
        data-u4b-tracking="true"
        data-u4b-framed="false"
        className={`inline-flex min-w-0 max-w-full items-center gap-1.5 ${className}`}
      >
        {hasSeq && (
          <span className="shrink-0 font-mono text-[11.5px] font-bold text-[#1C1C1E]">#{seq}</span>
        )}
        {customLabel && (
          <span className="min-w-0 max-w-[120px] truncate leading-[1.3] text-[12px] font-semibold text-[#1C1C1E]">
            {customLabel}
          </span>
        )}
        {trackingContent}
        {resolved.trackingNumber && (
          <TrackingCopyActionButton
            framed={false}
            copied={copied}
            label={copyLabel}
            onCopy={(e) => void handleCopy(e)}
          />
        )}
      </div>
    );
  }

  return (
    <div
      data-u4b-tracking="true"
      data-u4b-framed="true"
      className={`u4b-pill inline-flex max-w-full min-w-0 items-center rounded-[6px] leading-[1.3] ${className}`}
    >
      {hasSeq && (
        <span className="inline-flex shrink-0 items-center border-r border-black/[0.08] px-1.5 py-1 font-mono text-[11px] font-bold text-[#1C1C1E]">
          #{seq}
        </span>
      )}
      {customLabel && (
        <span className="inline-flex min-w-0 max-w-[120px] shrink-0 items-center overflow-hidden border-r border-black/[0.08] px-1.5 py-1 text-[11.5px] font-semibold text-[#1C1C1E]">
          <span className="min-w-0 truncate leading-[1.3]">{customLabel}</span>
        </span>
      )}
      <span className="inline-flex min-w-0 flex-1 items-center overflow-hidden px-2 py-1">
        {trackingContent}
      </span>
      {resolved.trackingNumber && (
        <TrackingCopyActionButton
          framed
          copied={copied}
          label={copyLabel}
          onCopy={(e) => void handleCopy(e)}
        />
      )}
    </div>
  );
}
