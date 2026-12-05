import { useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, ShieldCheck } from 'lucide-react';
import { getGoogleCredentials } from '../../lib/google/config';

export function SetupGuidePanel({ onOpenConfig }: { onOpenConfig: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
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

  const steps = [
    {
      title: '1. 创建 Google Cloud 项目',
      body: '访问 Google Cloud Console 新建一个免费项目（例如 order-vault）。无需绑定信用卡。',
    },
    {
      title: '2. 启用 3 个官方 API',
      body: '在「API 和服务 → 库」中搜索并启用：Google Drive API、Google Sheets API、Google Picker API。',
    },
    {
      title: '3. 配置 OAuth 同意屏幕（External · 非敏感权限）',
      body: '在 Scopes 中添加 drive.file、userinfo.email、userinfo.profile。因全为非敏感权限，可直接 Publish App 或将自己的邮箱加入 Test users。',
    },
    {
      title: '4. 创建 Web OAuth 2.0 Client ID',
      body: '在 Authorized JavaScript origins 中填写当前站点来源（不要带仓库子路径与末尾斜杠），复制 Client ID。',
      copyKey: 'origin',
      copyValue: origin,
    },
    {
      title: '5. 创建受限 API Key（供 Google Picker 使用）',
      body: '创建 API Key 后，建议在 Application restrictions 限制 HTTP referrers，并在 API restrictions 中仅勾选 Google Picker API。',
      copyKey: 'referrer',
      copyValue: `${origin}/*`,
    },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Google Cloud Console 最小化配置指南</h2>
          <p className="mt-1 text-sm text-slate-500">
            完整步骤也已归档于仓库 <code>docs/google-cloud-setup.md</code>，配置一次即可长期在 GitHub Pages 与本地使用。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <a
            href="https://console.cloud.google.com/apis/library"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            打开 GCP 控制台
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={onOpenConfig}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {creds.clientId ? '修改凭证' : '填写 Client ID / API Key'}
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
        {steps.map((step) => (
          <div key={step.title} className="p-5">
            <h3 className="text-sm font-semibold text-slate-900">{step.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">{step.body}</p>
            {step.copyValue && step.copyKey && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <code className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs text-slate-800">
                  {step.copyValue}
                </code>
                <button
                  type="button"
                  onClick={() => copyText(step.copyKey!, step.copyValue!)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {copied === step.copyKey ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied === step.copyKey ? '已复制' : '复制'}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs leading-relaxed text-emerald-900">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <div>
            <p className="font-semibold">隐私与安全说明</p>
            <p className="mt-0.5 text-emerald-800">
              本系统无任何后端服务器。你的 OAuth Token 仅驻留在浏览器 <code>sessionStorage</code> 中，所有请求直接从浏览器发往 Google 官方 API；
              <code>drive.file</code> 权限严格限定应用只能访问自己创建的数据库 Sheet 与附件，绝不读取云盘其他私人文件。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
