import { useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, ShieldCheck } from 'lucide-react';
import { getGoogleCredentials } from '../../lib/google/config';
import { useI18n } from '../../i18n';

export function SetupGuidePanel({ onOpenConfig }: { onOpenConfig: () => void }) {
  const { dict } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
  const redirectUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'http://localhost:5173/';
  const creds = getGoogleCredentials();

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      // ignore
    }
  };

  const stepCopies: Record<number, Array<{ label: string; key: string; value: string }>> = {
    3: [
      { label: 'JS Origin', key: 'origin', value: origin },
      { label: 'Redirect URI', key: 'redirect', value: redirectUri },
    ],
    4: [{ label: 'HTTP Referrer', key: 'referrer', value: `${origin}/*` }],
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{dict.guide.title}</h2>
          <p className="mt-1 text-sm text-slate-500">{dict.guide.subtitle}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <a
            href="https://console.cloud.google.com/apis/library"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {dict.guide.openGcp}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={onOpenConfig}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {creds.clientId ? dict.guide.editCreds : dict.guide.fillCreds}
          </button>
        </div>
      </div>

      <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
        {dict.guide.steps.map((step, idx) => {
          const copies = stepCopies[idx] ?? [];
          return (
            <div key={step.title} className="p-5">
              <h3 className="text-sm font-semibold text-slate-900">{step.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">{step.body}</p>
              {copies.length > 0 && (
                <div className="mt-3 space-y-2">
                  {copies.map((item) => (
                    <div key={item.key} className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium text-slate-400">{item.label}:</span>
                      <code className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs text-slate-800">
                        {item.value}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyText(item.key, item.value)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {copied === item.key ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copied === item.key ? dict.app.copied : dict.app.copy}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs leading-relaxed text-emerald-900">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <div>
            <p className="font-semibold">{dict.guide.privacyTitle}</p>
            <p className="mt-0.5 text-emerald-800">{dict.guide.privacyBody}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
