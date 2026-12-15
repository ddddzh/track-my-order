import { useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Folder,
  FolderTree,
  Image,
  Paperclip,
} from 'lucide-react';
import { DEFAULT_DB_FOLDER_NAME } from '../../lib/google/config';
import { useI18n } from '../../i18n';

export interface FolderStructurePreviewProps {
  folderName: string;
  parentPathLabel: string;
  includeReadme: boolean;
}

export function FolderStructurePreview({
  folderName,
  parentPathLabel,
  includeReadme,
}: FolderStructurePreviewProps) {
  const { dict } = useI18n();
  const [viewMode, setViewMode] = useState<'initial' | 'typical'>('initial');

  const effectiveFolderName = folderName.trim() || DEFAULT_DB_FOLDER_NAME;
  const normalizedParent = parentPathLabel.trim().replace(/\/+$/, '') || 'My Drive';
  const showTypical = viewMode === 'typical';

  return (
    <div className="rounded-2xl bg-[#F2F2F7]/90 p-3 ring-1 ring-black/[0.06]">
      {/* Header + Segmented Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FolderTree className="h-4 w-4 shrink-0 text-[#007AFF]" />
          <span className="truncate text-[13px] font-semibold tracking-tight text-[#1C1C1E]">
            {dict.folderPreview.title}
          </span>
        </div>

        <div
          role="tablist"
          aria-label={dict.folderPreview.title}
          className="inline-flex shrink-0 rounded-[9px] bg-black/[0.06] p-0.5 text-[11.5px] font-medium"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!showTypical}
            onClick={() => setViewMode('initial')}
            className={`rounded-[7px] px-2.5 py-1 transition ${
              !showTypical
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                : 'text-[#6E6E73] hover:text-[#1C1C1E]'
            }`}
          >
            {dict.folderPreview.tabInitial}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={showTypical}
            onClick={() => setViewMode('typical')}
            className={`rounded-[7px] px-2.5 py-1 transition ${
              showTypical
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                : 'text-[#6E6E73] hover:text-[#1C1C1E]'
            }`}
          >
            {dict.folderPreview.tabTypical}
          </button>
        </div>
      </div>

      {/* Live Target Path Pill */}
      <div className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-white px-2.5 py-1.5 text-[11.5px] ring-1 ring-black/[0.05]">
        <span className="shrink-0 font-medium text-[#8E8E93]">
          {dict.folderPreview.pathLabel}
        </span>
        <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[#6E6E73]">
          {normalizedParent} /{' '}
          <span className="font-semibold text-[#007AFF]">{effectiveFolderName}</span> /
        </code>
      </div>

      {/* Indented Folder Tree */}
      <div className="mt-2.5 rounded-xl bg-white p-3 ring-1 ring-black/[0.05]">
        {/* Root Folder */}
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#FF9500]/12 text-[#FF9500]">
            <Folder className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="break-all font-mono text-[12.5px] font-semibold text-[#1C1C1E]">
                {effectiveFolderName}/
              </code>
            </div>
            <p className="mt-0.5 text-[11.5px] leading-snug text-[#6E6E73]">
              {dict.folderPreview.rootFolderDesc}
            </p>
          </div>
        </div>

        {/* Children inside Root Folder */}
        <div className="ml-3 mt-2.5 space-y-2.5 border-l border-black/[0.09] pl-3">
          {/* Google Sheet DB */}
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#34C759]/12 text-[#34C759]">
              <FileSpreadsheet className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <code className="break-all font-mono text-[12px] font-medium text-[#1C1C1E]">
                  {effectiveFolderName} (DB).gsheet
                </code>
                <span className="inline-flex shrink-0 items-center rounded-md bg-[#34C759]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#1E8739]">
                  {dict.folderPreview.sheetBadge}
                </span>
              </div>
              <p className="mt-0.5 text-[11.5px] leading-snug text-[#6E6E73]">
                {dict.folderPreview.sheetDesc}
              </p>
            </div>
          </div>

          {/* images/ */}
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#5856D6]/12 text-[#5856D6]">
              <Image className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <code className="font-mono text-[12px] font-medium text-[#1C1C1E]">images/</code>
                <span className="inline-flex shrink-0 items-center rounded-md bg-[#5856D6]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#5856D6]">
                  {dict.folderPreview.imagesBadge}
                </span>
              </div>
              <p className="mt-0.5 text-[11.5px] leading-snug text-[#6E6E73]">
                {dict.folderPreview.imagesDesc}
              </p>

              {showTypical && (
                <div className="mt-2 space-y-1.5 border-l border-dashed border-black/[0.12] pl-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Image className="h-3 w-3 shrink-0 text-[#8E8E93]" />
                      <code className="break-all font-mono text-[11px] text-[#1C1C1E]">
                        nike_im5729_thumb.webp
                      </code>
                      <span className="rounded bg-[#F2F2F7] px-1.5 py-0.5 font-mono text-[10px] text-[#6E6E73]">
                        16 KB
                      </span>
                    </div>
                    <p className="mt-0.5 pl-4 text-[11px] leading-snug text-[#8E8E93]">
                      {dict.folderPreview.exampleImageNote}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Image className="h-3 w-3 shrink-0 text-[#8E8E93]" />
                    <code className="break-all font-mono text-[11px] text-[#1C1C1E]">
                      sokito_cleats_thumb.jpg
                    </code>
                    <span className="rounded bg-[#F2F2F7] px-1.5 py-0.5 font-mono text-[10px] text-[#6E6E73]">
                      19 KB
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* attachments/ */}
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#007AFF]/10 text-[#007AFF]">
              <Paperclip className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <code className="font-mono text-[12px] font-medium text-[#1C1C1E]">
                  attachments/
                </code>
                <span className="inline-flex shrink-0 items-center rounded-md bg-[#007AFF]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#007AFF]">
                  {dict.folderPreview.attachmentsBadge}
                </span>
              </div>
              <p className="mt-0.5 text-[11.5px] leading-snug text-[#6E6E73]">
                {dict.folderPreview.attachmentsDesc}
              </p>

              {showTypical && (
                <div className="mt-2 space-y-1.5 border-l border-dashed border-black/[0.12] pl-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Folder className="h-3 w-3 shrink-0 text-[#FF9500]" />
                      <code className="break-all font-mono text-[11px] font-medium text-[#1C1C1E]">
                        2026-11-26_nike.com_C01630469625__7a9f2c/
                      </code>
                    </div>
                    <p className="mt-0.5 pl-4 text-[11px] leading-snug text-[#8E8E93]">
                      {dict.folderPreview.exampleOrderFolderNote}
                    </p>

                    <div className="ml-2 mt-1.5 space-y-1.5 border-l border-dashed border-black/[0.12] pl-2.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <FileText className="h-3 w-3 shrink-0 text-[#FF3B30]" />
                          <code className="break-all font-mono text-[11px] text-[#1C1C1E]">
                            05_return-label_R1_20261203_a1b2c3.pdf
                          </code>
                        </div>
                        <p className="mt-0.5 pl-4 text-[11px] leading-snug text-[#8E8E93]">
                          {dict.folderPreview.examplePdfNote}
                        </p>
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Image className="h-3 w-3 shrink-0 text-[#34C759]" />
                          <code className="break-all font-mono text-[11px] text-[#1C1C1E]">
                            06_return-carrier-receipt_R1_20261204_d4e5f6.webp
                          </code>
                        </div>
                        <p className="mt-0.5 pl-4 text-[11px] leading-snug text-[#8E8E93]">
                          {dict.folderPreview.exampleReceiptNote}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Optional README.txt */}
          {includeReadme && (
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-black/[0.06] text-[#6E6E73]">
                <FileText className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <code className="font-mono text-[12px] font-medium text-[#1C1C1E]">
                    README.txt
                  </code>
                  <span className="inline-flex shrink-0 items-center rounded-md bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-[#6E6E73]">
                    {dict.folderPreview.readmeBadge}
                  </span>
                </div>
                <p className="mt-0.5 text-[11.5px] leading-snug text-[#6E6E73]">
                  {dict.folderPreview.readmeDesc}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
