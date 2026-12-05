import { useEffect, useState } from 'react';
import { Check, Copy, ShieldCheck, Trash2 } from 'lucide-react';
import {
  clearSavedGoogleCredentials,
  getGoogleCredentials,
  saveGoogleCredentials,
} from '../../lib/google/config';
import { SheetModal } from '../ui/SheetModal';

interface GoogleConfigModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export function GoogleConfigModal({ open, onClose, onSaved }: GoogleConfigModalProps) {
  const [clientId, setClientId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [source, setSource] = useState<'env' | 'localStorage' | 'none'>('none');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const cfg = getGoogleCredentials();
    setClientId(cfg.clientId);
    setApiKey(cfg.apiKey);
    setSource(cfg.source);
  }, [open]);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const currentRedirectUri =
    typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveGoogleCredentials(clientId, apiKey);
    onSaved?.();
    onClose();
  };

  const handleClear = () => {
    clearSavedGoogleCredentials();
    const cfg = getGoogleCredentials();
    setClientId(cfg.clientId);
    setApiKey(cfg.apiKey);
    setSource(cfg.source);
  };

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title="Google Cloud API 配置"
      subtitle="仅保存在本机浏览器，不经由任何后端"
      footer={
        <div className="flex items-center justify-between gap-2">
          {source === 'localStorage' ? (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-[13px] font-medium text-[#FF3B30] hover:bg-[#FF3B30]/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清除本地
            </button>
          ) : (
            <span className="text-[12px] text-[#8E8E93]">
              来源：{source === 'env' ? '构建环境变量' : '未配置'}
            </span>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3.5 py-2 text-[14px] font-medium text-[#6E6E73]"
            >
              取消
            </button>
            <button
              type="submit"
              form="google-config-form"
              className="rounded-xl bg-[#007AFF] px-4 py-2 text-[14px] font-semibold text-white shadow-sm hover:bg-[#0066D6]"
            >
              保存
            </button>
          </div>
        </div>
      }
    >
      <form id="google-config-form" onSubmit={handleSave} className="space-y-4">
        <div className="rounded-2xl bg-[#34C759]/10 p-3.5 text-[12px] leading-relaxed text-[#146C2E]">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#34C759]" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="font-semibold">GCP Console 需启用的 API 与来源白名单</p>
              <p>
                启用 <strong>Drive API</strong>、<strong>Sheets API</strong>、
                <strong>Picker API</strong>，并将以下地址填入 OAuth Client：
              </p>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 rounded-lg bg-white/90 px-2.5 py-1.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-[#8E8E93]">JS Origin</div>
                    <code className="block truncate font-mono text-[11px] text-[#1C1C1E]">
                      {currentOrigin}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyValue('origin', currentOrigin)}
                    className="shrink-0 rounded-md bg-[#F2F2F7] px-2 py-1 text-[11px] font-semibold text-[#007AFF]"
                  >
                    {copiedKey === 'origin' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg bg-white/90 px-2.5 py-1.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-[#8E8E93]">
                      Redirect URI（iPhone Safari PWA 必需）
                    </div>
                    <code className="block truncate font-mono text-[11px] text-[#1C1C1E]">
                      {currentRedirectUri}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyValue('redirect', currentRedirectUri)}
                    className="shrink-0 rounded-md bg-[#F2F2F7] px-2 py-1 text-[11px] font-semibold text-[#007AFF]"
                  >
                    {copiedKey === 'redirect' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="ios-card divide-y divide-black/[0.07] overflow-hidden">
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              OAuth 2.0 Client ID (Web application)
            </label>
            <input
              type="text"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="123456789012-xxxx.apps.googleusercontent.com"
              className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              Google Picker API Key
            </label>
            <input
              type="text"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="AIzaSy..."
              className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        </div>
      </form>
    </SheetModal>
  );
}
