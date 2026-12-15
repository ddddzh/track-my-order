import { useEffect, useRef } from 'react';
import {
  AlertCircle,
  Camera,
  FileText,
  Loader2,
  Sparkles,
  Star,
  Upload,
  X,
} from 'lucide-react';
import type { CanonicalAttachmentTag } from '../../types/domain';
import { formatFileSize } from '../../lib/attachmentCompression';
import {
  getAttachmentTagLabel,
  getAttachmentTagMeta,
  isImageFileLike,
  isPdfFileLike,
} from '../../lib/attachmentTags';
import { useI18n } from '../../i18n';
import {
  revokeStagedDraftUrls,
  shouldIgnoreClipboardImagePaste,
  stagedDraftsToUploadItems,
  type StagedAttachmentDraft,
  type StagedAttachmentsController,
} from './useStagedAttachments';

export {
  revokeStagedDraftUrls,
  stagedDraftsToUploadItems,
  type StagedAttachmentDraft,
};

interface ContextualAttachmentDropzoneProps {
  /** Whether the enclosing sheet is open (enables desktop Cmd/Ctrl+V screenshot paste). */
  active: boolean;
  controller: StagedAttachmentsController;
  /** Primary tag shown in the auto-tag banner and used for newly picked files. */
  primaryTag: CanonicalAttachmentTag;
  /** Optional dynamic resolver (e.g. image -> return_qr, PDF -> return_label). */
  resolveTagForFile?: (file: File) => CanonicalAttachmentTag;
  /** Optional quick tag pills when a single stage naturally pairs two tags (e.g. Delivered: delivery_proof / received_photo). */
  quickTagOptions?: readonly CanonicalAttachmentTag[];
  selectedQuickTag?: CanonicalAttachmentTag;
  onSelectQuickTag?: (tag: CanonicalAttachmentTag) => void;
  allowPdf?: boolean;
  pdfAutoNote?: boolean;
  disabled?: boolean;
  testId?: string;
}

export function ContextualAttachmentDropzone({
  active,
  controller,
  primaryTag,
  resolveTagForFile,
  quickTagOptions,
  selectedQuickTag,
  onSelectQuickTag,
  allowPdf = false,
  pdfAutoNote = false,
  disabled = false,
  testId,
}: ContextualAttachmentDropzoneProps) {
  const { locale, dict, fmt } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    drafts,
    rejectedSummary,
    uploadError,
    clearRejectedSummary,
    enqueueFiles,
    removeDraft,
    retagDrafts,
    retagSingleDraft,
  } = controller;

  const activeTag = selectedQuickTag ?? primaryTag;
  const activeTagMeta = getAttachmentTagMeta(activeTag);
  const activeTagLabel = getAttachmentTagLabel(activeTag, locale);
  const a = dict.attachments;

  const resolveTagRef = useRef(resolveTagForFile);
  resolveTagRef.current = resolveTagForFile;

  // Desktop convenience: Cmd+V / Ctrl+V pastes clipboard screenshots straight into the active dialog
  // without hijacking rich-text / spreadsheet cell pastes into focused <input>/<textarea> controls.
  useEffect(() => {
    if (!active || disabled || typeof window === 'undefined') return;
    const handlePaste = (event: ClipboardEvent) => {
      if (shouldIgnoreClipboardImagePaste(event)) return;
      const items = event.clipboardData?.items;
      if (!items || items.length === 0) return;
      const files: File[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f && (isImageFileLike(f) || (allowPdf && isPdfFileLike(f)))) {
            files.push(f);
          }
        }
      }
      if (files.length > 0) {
        event.preventDefault();
        void enqueueFiles(files, {
          activeTag,
          resolveTagForFile: resolveTagRef.current,
          allowPdf,
        });
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [active, activeTag, allowPdf, disabled, enqueueFiles]);

  const handleQuickTagClick = (tagOpt: CanonicalAttachmentTag) => {
    onSelectQuickTag?.(tagOpt);
    retagDrafts(() => tagOpt, { respectPinned: true });
  };

  const canTogglePerDraftQuickTag = Boolean(quickTagOptions && quickTagOptions.length > 1);

  return (
    <div
      data-testid={testId ?? 'contextual-attachment-dropzone'}
      className="ios-card space-y-2.5 p-3.5"
    >
      {/* Header row with automatic tag badge */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-[#8E8E93]">{a.optionalLabel}</span>
        <span
          style={{
            backgroundColor: activeTagMeta.pillBg,
            color: activeTagMeta.pillText,
          }}
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
        >
          {activeTagMeta.isImportant ? (
            <Star className="h-3 w-3 fill-current" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3 w-3" aria-hidden="true" />
          )}
          {fmt(a.autoTagHint, { tag: activeTagLabel })}
        </span>
      </div>

      {/* Optional 2-tag quick switcher (e.g. Delivered: Delivery Proof vs Unboxing Photo) */}
      {quickTagOptions && quickTagOptions.length > 1 && onSelectQuickTag && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[#8E8E93]">{a.chooseTagMode}</span>
          {quickTagOptions.map((tagOpt) => {
            const meta = getAttachmentTagMeta(tagOpt);
            const selected = tagOpt === activeTag;
            return (
              <button
                key={tagOpt}
                type="button"
                disabled={disabled}
                onClick={() => handleQuickTagClick(tagOpt)}
                style={
                  selected
                    ? { backgroundColor: meta.pillBg, color: meta.pillText, borderColor: meta.borderColor }
                    : undefined
                }
                className={`rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${
                  selected
                    ? 'shadow-xs'
                    : 'border-black/[0.08] bg-[#F2F2F7] text-[#6E6E73] hover:bg-[#E5E5EA]'
                }`}
              >
                {getAttachmentTagLabel(tagOpt, locale)}
              </button>
            );
          })}
        </div>
      )}

      {pdfAutoNote && <p className="text-[11px] text-[#8E8E93]">{a.autoTagPdfNote}</p>}

      {/* Inline rejected-file warning (unsupported type / empty / oversized) */}
      {rejectedSummary &&
        (rejectedSummary.unsupportedCount > 0 || rejectedSummary.tooLargeCount > 0) && (
          <div
            role="status"
            className="flex items-start justify-between gap-2 rounded-xl bg-[#FF9500]/12 px-3 py-2 text-[11.5px] text-[#9A5B00]"
          >
            <div className="space-y-0.5">
              {rejectedSummary.unsupportedCount > 0 && (
                <div>
                  {fmt(a.rejectedUnsupportedNotice, { count: rejectedSummary.unsupportedCount })}
                </div>
              )}
              {rejectedSummary.tooLargeCount > 0 && (
                <div>{fmt(a.rejectedTooLargeNotice, { count: rejectedSummary.tooLargeCount })}</div>
              )}
            </div>
            <button
              type="button"
              onClick={clearRejectedSummary}
              aria-label={dict.app.close}
              className="shrink-0 rounded-full p-0.5 hover:bg-[#FF9500]/15"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {/* Modal-visible upload failure alert */}
      {uploadError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-[#FF3B30]/10 px-3 py-2 text-[12px] text-[#D70015]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{uploadError}</span>
        </div>
      )}

      {/* Hidden multi-file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={allowPdf ? 'image/*,application/pdf' : 'image/*'}
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            void enqueueFiles(files, {
              activeTag,
              resolveTagForFile,
              allowPdf,
            });
          }
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Empty tap target OR staged previews + add more */}
      {drafts.length === 0 ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-black/[0.14] bg-[#F2F2F7]/70 px-3 py-3 text-[12.5px] font-medium text-[#48484A] transition hover:border-[#007AFF]/50 hover:bg-[#007AFF]/[0.05] hover:text-[#007AFF] active:scale-[0.99] disabled:opacity-45"
        >
          <Camera className="h-4 w-4 shrink-0" />
          <span>{allowPdf ? a.pickOrPastePdfHint : a.pickOrPasteHint}</span>
        </button>
      ) : (
        <div className="space-y-2">
          <div className="space-y-1.5">
            {drafts.map((draft) => {
              const tagMeta = getAttachmentTagMeta(draft.category);
              const tagLabel = getAttachmentTagLabel(draft.category, locale);
              const cycleQuickTag = () => {
                if (!quickTagOptions || quickTagOptions.length < 2) return;
                const idx = quickTagOptions.indexOf(draft.category);
                const nextTag = quickTagOptions[(idx + 1) % quickTagOptions.length];
                retagSingleDraft(draft.id, nextTag);
              };

              return (
                <div
                  key={draft.id}
                  className="flex items-center gap-2.5 rounded-xl bg-[#F2F2F7]/85 px-2.5 py-2"
                >
                  {draft.isPdf ? (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#FF3B30]/10 text-[#FF3B30]">
                      <FileText className="h-5 w-5" />
                    </div>
                  ) : draft.previewUrl ? (
                    <img
                      src={draft.previewUrl}
                      alt={draft.originalFile.name}
                      className="h-10 w-10 shrink-0 rounded-lg bg-white object-cover ring-1 ring-black/[0.06]"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white text-[#8E8E93] ring-1 ring-black/[0.06]">
                      <Upload className="h-4 w-4" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {canTogglePerDraftQuickTag ? (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={cycleQuickTag}
                          style={{ backgroundColor: tagMeta.pillBg, color: tagMeta.pillText }}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-black/[0.08] transition hover:opacity-85"
                        >
                          {tagMeta.isImportant && <Star className="h-2.5 w-2.5 fill-current" />}
                          {tagLabel}
                        </button>
                      ) : (
                        <span
                          style={{ backgroundColor: tagMeta.pillBg, color: tagMeta.pillText }}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                        >
                          {tagMeta.isImportant && <Star className="h-2.5 w-2.5 fill-current" />}
                          {tagLabel}
                        </span>
                      )}
                      <span className="truncate text-[12px] font-medium text-[#1C1C1E]">
                        {draft.originalFile.name}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-[#6E6E73]">
                      {draft.compressing ? (
                        <span className="inline-flex items-center gap-1 text-[#007AFF]">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          {a.compressingFiles}
                        </span>
                      ) : draft.isPdf ? (
                        fmt(a.pdfBadge, { size: formatFileSize(draft.compressedSize) })
                      ) : draft.wasCompressed ? (
                        <span className="text-[#15803D]">
                          {fmt(a.compressedBadge, {
                            orig: formatFileSize(draft.originalSize),
                            next: formatFileSize(draft.compressedSize),
                          })}
                        </span>
                      ) : (
                        fmt(a.originalBadge, { size: formatFileSize(draft.compressedSize) })
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => removeDraft(draft.id)}
                    aria-label={dict.app.remove}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#8E8E93] hover:bg-black/[0.06] hover:text-[#1C1C1E]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-3 py-1 text-[12px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/15 disabled:opacity-45"
          >
            <Upload className="h-3.5 w-3.5" />
            {a.addMoreBtn}
          </button>
        </div>
      )}
    </div>
  );
}
