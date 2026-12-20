import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { sanitizeExternalHttpUrl } from '../../lib/attachmentPreview';
import { resolveTracking } from '../../lib/carrier';
import { useI18n } from '../../i18n';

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
  if (!clean) {
    return '';
  }
  if (maxChars === Number.POSITIVE_INFINITY) {
    return clean;
  }

  const limit = Number.isFinite(maxChars) ? Math.floor(maxChars) : DEFAULT_MAX_TRACKING_CHARS;
  if (clean.length <= limit) {
    return clean;
  }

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

/**
 * Locked `U4b` integrated light-gray micro-framed tracking pill:
 * `[ Carrier · 1Z999…6784 | monochrome SVG Copy ]`
 * - Smart middle truncation when `truncate` is enabled (hover title & clipboard copy preserve full number);
 *   defaults to `truncate={false}` so existing detail sheets continue showing full numbers on touch screens.
 * - Monochrome SVG Copy / Check icon with expanded mobile hit area (`>= 40px` touch target).
 * - Calls `e.stopPropagation()` on both link and copy button interactions so nested rows stay safe.
 * - Preserves all existing caller prop signatures (`seq`, `customLabel`, `carrier`, `trackingNumber`,
 *   `trackingUrl`, `linkColor`, `compact`, `framed`).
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
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const resolved = resolveTracking({
    carrier,
    trackingNumber,
    trackingUrl,
  });

  const hasSeq = seq !== undefined && seq !== null && seq !== '';
  const hasTracking = Boolean(resolved.trackingNumber || resolved.url);
  const displayTracking = resolved.trackingNumber
    ? truncate
      ? formatTruncatedTracking(resolved.trackingNumber, maxTrackingChars)
      : resolved.trackingNumber
    : '';

  const handleCopy = async (e: MouseEvent<HTMLButtonElement>) => {
    const textToCopy = resolved.trackingNumber || resolved.url || '';
    await handleTrackingCopyClick(
      e,
      textToCopy,
      (text) => navigator.clipboard.writeText(text),
      () => {
        setCopied(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          setCopied(false);
          copyTimerRef.current = null;
        }, 1500);
      },
    );
  };

  const textSizeClass = compact ? 'text-[11px]' : 'text-[11.5px]';
  const numberWrapClass = truncate
    ? 'min-w-0 truncate leading-[1.3] font-mono tracking-tight'
    : 'min-w-0 break-all leading-[1.3] font-mono tracking-tight';

  const safeResolvedUrl = resolved.url ? sanitizeExternalHttpUrl(resolved.url) : '';

  const trackingContent = !hasTracking ? (
    <span className={`font-mono leading-[1.3] text-[#8E8E93] ${textSizeClass}`}>
      {dict.app.noTracking}
    </span>
  ) : safeResolvedUrl ? (
    <a
      href={safeResolvedUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={stopTrackingLinkClick}
      onKeyDown={stopTrackingActivationKeyDown}
      title={resolved.trackingNumber || dict.inbox.openTracking}
      aria-label={
        resolved.trackingNumber
          ? `${dict.inbox.openTracking}: ${resolved.carrier ? `${resolved.carrier} ` : ''}${resolved.trackingNumber}`
          : dict.inbox.openTracking
      }
      style={{ color: linkColor }}
      className={`inline-flex min-w-0 max-w-full items-center gap-1 overflow-hidden font-medium leading-[1.3] hover:underline focus-visible:outline-none focus-visible:underline ${textSizeClass}`}
    >
      {resolved.carrier && (
        <span
          title={resolved.carrier}
          className="min-w-0 max-w-[96px] truncate leading-[1.3] font-semibold text-[#52525B]"
        >
          {resolved.carrier}
        </span>
      )}
      {resolved.carrier && displayTracking && (
        <span className="shrink-0 text-[#A1A1AA]" aria-hidden="true">
          ·
        </span>
      )}
      <span className={numberWrapClass}>{displayTracking || dict.detail.trackParcel}</span>
      {!displayTracking && (
        <ExternalLink className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
      )}
    </a>
  ) : (
    <span
      title={resolved.trackingNumber}
      className={`inline-flex min-w-0 max-w-full items-center gap-1 overflow-hidden leading-[1.3] text-[#3A3A3C] ${textSizeClass}`}
    >
      {resolved.carrier && (
        <span
          title={resolved.carrier}
          className="min-w-0 max-w-[96px] truncate leading-[1.3] font-semibold text-[#52525B]"
        >
          {resolved.carrier}
        </span>
      )}
      {resolved.carrier && displayTracking && (
        <span className="shrink-0 text-[#A1A1AA]" aria-hidden="true">
          ·
        </span>
      )}
      <span className={numberWrapClass}>{displayTracking}</span>
    </span>
  );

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
          <button
            type="button"
            data-u4b-copy="true"
            onClick={handleCopy}
            onKeyDown={stopTrackingActivationKeyDown}
            aria-label={copied ? dict.app.copied : dict.inbox.copyTracking}
            title={copied ? dict.app.copied : dict.inbox.copyTracking}
            className={`relative inline-flex h-6 w-6 min-h-[24px] min-w-[24px] shrink-0 items-center justify-center rounded-[5px] transition active:scale-95 after:absolute after:-inset-2 after:content-[''] md:after:inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40 ${
              copied
                ? 'bg-[#DCFCE7] text-[#15803D]'
                : 'text-[#71717A] hover:bg-black/[0.06] hover:text-[#1C1C1E]'
            }`}
          >
            {copied ? (
              <Check className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3" strokeWidth={1.9} aria-hidden="true" />
            )}
          </button>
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
        <button
          type="button"
          data-u4b-copy="true"
          onClick={handleCopy}
          onKeyDown={stopTrackingActivationKeyDown}
          aria-label={copied ? dict.app.copied : dict.inbox.copyTracking}
          title={copied ? dict.app.copied : dict.inbox.copyTracking}
          className={`relative inline-flex min-h-[24px] min-w-[28px] shrink-0 items-center justify-center self-stretch rounded-r-[5px] border-l border-black/[0.08] px-1.5 transition active:scale-95 after:absolute after:-inset-y-2 after:-inset-x-1.5 after:content-[''] md:after:inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#007AFF]/40 ${
            copied
              ? 'bg-[#DCFCE7] text-[#15803D]'
              : 'text-[#71717A] hover:bg-black/[0.05] hover:text-[#1C1C1E]'
          }`}
        >
          {copied ? (
            <Check className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
          ) : (
            <Copy className="h-3 w-3" strokeWidth={1.9} aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}
