import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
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
}

export function TrackingLinkWithCopy({
  seq,
  customLabel,
  carrier,
  trackingNumber,
  trackingUrl,
  linkColor = '#1D4ED8',
  compact = false,
  framed = true,
}: TrackingLinkWithCopyProps) {
  const { dict } = useI18n();
  const [copied, setCopied] = useState(false);

  const resolved = resolveTracking({
    carrier,
    trackingNumber,
    trackingUrl,
  });

  const hasSeq = seq !== undefined && seq !== null && seq !== '';
  const hasTracking = Boolean(resolved.trackingNumber || resolved.url);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const textToCopy = resolved.trackingNumber || resolved.url;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const trackingContent = !hasTracking ? (
    <span className="font-mono text-[11.5px] text-[#8E8E93]">{dict.app.noTracking}</span>
  ) : resolved.url ? (
    <a
      href={resolved.url}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      style={{ color: linkColor }}
      className={`inline-flex min-w-0 items-center gap-1 break-all font-medium hover:underline ${
        compact ? 'text-[12px]' : 'text-[12.5px]'
      }`}
    >
      {resolved.carrier && <span className="shrink-0 font-bold">{resolved.carrier}</span>}
      <span className="font-mono tracking-tight">
        {resolved.trackingNumber || dict.detail.trackParcel}
      </span>
      <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
    </a>
  ) : (
    <span className="inline-flex min-w-0 items-center gap-1 break-all text-[12px] text-[#48484A]">
      {resolved.carrier && <span className="shrink-0 font-bold">{resolved.carrier}</span>}
      <span className="font-mono tracking-tight">{resolved.trackingNumber}</span>
    </span>
  );

  if (!framed) {
    return (
      <div className="inline-flex min-w-0 flex-wrap items-center gap-y-1">
        {hasSeq && (
          <span className="mr-1.5 shrink-0 font-mono text-[12px] font-bold text-[#1C1C1E]">
            #{seq}
          </span>
        )}
        {customLabel && (
          <span className="mr-1.5 shrink-0 text-[12.5px] font-semibold text-[#1C1C1E]">
            {customLabel}
          </span>
        )}
        {trackingContent}
        {resolved.trackingNumber && (
          <button
            type="button"
            onClick={handleCopy}
            title={dict.app.copy}
            className={`ml-2.5 inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition active:scale-95 ${
              copied
                ? 'bg-[#1C1C1E] text-white'
                : 'text-[#6E6E73] hover:bg-black/[0.06] hover:text-[#1C1C1E]'
            }`}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? dict.app.copied : dict.app.copy}</span>
          </button>
        )}
      </div>
    );
  }

  // Style 5: Ultra-light transparent 0.5px hairline strip [ #seq | customLabel? | carrier tracking ↗ ] + intentional gap + [ Copy ]
  return (
    <div className="inline-flex min-w-0 flex-wrap items-center gap-y-1.5">
      <div className="hairline-box inline-flex min-w-0 items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13]">
        {hasSeq && (
          <span className="inline-flex shrink-0 items-center px-2 py-0.5 font-mono text-[11.5px] font-bold text-[#1C1C1E]">
            #{seq}
          </span>
        )}
        {customLabel && (
          <span className="inline-flex shrink-0 items-center px-2 py-0.5 text-[12px] font-semibold text-[#1C1C1E]">
            {customLabel}
          </span>
        )}
        <span className="inline-flex min-w-0 items-center px-2 py-0.5">{trackingContent}</span>
      </div>

      {/* Generously spaced Copy button framed in matching 0.5px transparent hairline box */}
      {resolved.trackingNumber && (
        <button
          type="button"
          onClick={handleCopy}
          title={dict.app.copy}
          className={`ml-2.5 inline-flex shrink-0 items-center gap-1 rounded-[7px] px-2.5 py-0.5 text-[11px] font-medium transition active:scale-95 ${
            copied
              ? 'bg-[#1C1C1E] text-white'
              : 'hairline-box bg-transparent text-[#52525B] hover:bg-black/[0.05] hover:text-[#1C1C1E]'
          }`}
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? dict.app.copied : dict.app.copy}</span>
        </button>
      )}
    </div>
  );
}
