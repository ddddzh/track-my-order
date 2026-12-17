import { useCallback, useEffect, useRef } from 'react';
import { AlertCircle, Camera, Sparkles, Star, X } from 'lucide-react';
import type { CanonicalAttachmentTag } from '../../types/domain';
import {
  getAttachmentTagLabel,
  getAttachmentTagMeta,
  isImageFileLike,
  isPdfFileLike,
} from '../../lib/attachmentTags';
import { useI18n } from '../../i18n';
import {
  DropzoneBarcodeBanner,
  useDropzoneBarcodeAutoDetect,
  type TrackingAutoDetectConfig,
} from './DropzoneBarcodeAutoDetect';
import { StagedAttachmentDraftList } from './StagedAttachmentDraftList';
import type { RejectedFileSummary } from './stagedAttachmentHelpers';
import {
  shouldIgnoreClipboardImagePaste,
  type StagedAttachmentsController,
} from './useStagedAttachments';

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
  /** Optional two-in-one shipping barcode recognition from uploaded photos (e.g. Return Drop-off). */
  trackingAutoDetect?: TrackingAutoDetectConfig;
  allowPdf?: boolean;
  pdfAutoNote?: boolean;
  disabled?: boolean;
  testId?: string;
}

interface DropzoneAlertsSectionProps {
  rejectedSummary: RejectedFileSummary | null;
  uploadError: string | null;
  onClearRejected: () => void;
}

function DropzoneAlertsSection({
  rejectedSummary,
  uploadError,
  onClearRejected,
}: DropzoneAlertsSectionProps) {
  const { dict, fmt } = useI18n();
  const a = dict.attachments;

  return (
    <>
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
              onClick={onClearRejected}
              aria-label={dict.app.close}
              className="shrink-0 rounded-full p-0.5 hover:bg-[#FF9500]/15"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {uploadError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-[#FF3B30]/10 px-3 py-2 text-[12px] text-[#D70015]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{uploadError}</span>
        </div>
      )}
    </>
  );
}

function useWindowImagePaste(params: {
  active: boolean;
  disabled: boolean;
  allowPdf: boolean;
  onFilesPasted: (files: File[]) => void;
}): void {
  const { active, disabled, allowPdf, onFilesPasted } = params;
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
        onFilesPasted(files);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [active, allowPdf, disabled, onFilesPasted]);
}

function QuickTagModeSwitcher(props: {
  options: readonly CanonicalAttachmentTag[];
  activeTag: CanonicalAttachmentTag;
  disabled: boolean;
  onSelect: (tag: CanonicalAttachmentTag) => void;
}) {
  const { locale, dict } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-[#8E8E93]">{dict.attachments.chooseTagMode}</span>
      {props.options.map((tagOpt) => {
        const meta = getAttachmentTagMeta(tagOpt);
        const selected = tagOpt === props.activeTag;
        return (
          <button
            key={tagOpt}
            type="button"
            disabled={props.disabled}
            onClick={() => props.onSelect(tagOpt)}
            style={
              selected
                ? { backgroundColor: meta.pillBg, color: meta.pillText, borderColor: meta.borderColor }
                : undefined
            }
            className={`rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${
              selected ? 'shadow-xs' : 'border-black/[0.08] bg-[#F2F2F7] text-[#6E6E73] hover:bg-[#E5E5EA]'
            }`}
          >
            {getAttachmentTagLabel(tagOpt, locale)}
          </button>
        );
      })}
    </div>
  );
}

export function ContextualAttachmentDropzone({
  active,
  controller,
  primaryTag,
  resolveTagForFile,
  quickTagOptions,
  selectedQuickTag,
  onSelectQuickTag,
  trackingAutoDetect,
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

  const barcodeDetect = useDropzoneBarcodeAutoDetect({
    active,
    draftCount: drafts.length,
    config: trackingAutoDetect,
  });

  const activeTag = selectedQuickTag ?? primaryTag;
  const activeTagMeta = getAttachmentTagMeta(activeTag);
  const activeTagLabel = getAttachmentTagLabel(activeTag, locale);
  const a = dict.attachments;

  const resolveTagRef = useRef(resolveTagForFile);
  resolveTagRef.current = resolveTagForFile;

  const handleIncomingFiles = useCallback(
    (incoming: FileList | File[]) => {
      void enqueueFiles(incoming, {
        activeTag,
        resolveTagForFile: resolveTagRef.current,
        allowPdf,
      });
      void barcodeDetect.inspectIncomingFiles(incoming);
    },
    [activeTag, allowPdf, barcodeDetect, enqueueFiles],
  );

  useWindowImagePaste({
    active,
    disabled,
    allowPdf,
    onFilesPasted: handleIncomingFiles,
  });

  const handleQuickTagClick = (tagOpt: CanonicalAttachmentTag) => {
    onSelectQuickTag?.(tagOpt);
    retagDrafts(() => tagOpt, { respectPinned: true });
  };

  return (
    <div
      data-testid={testId ?? 'contextual-attachment-dropzone'}
      className="ios-card space-y-2.5 p-3.5"
    >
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

      {quickTagOptions && quickTagOptions.length > 1 && onSelectQuickTag && (
        <QuickTagModeSwitcher
          options={quickTagOptions}
          activeTag={activeTag}
          disabled={disabled}
          onSelect={handleQuickTagClick}
        />
      )}

      {pdfAutoNote && <p className="text-[11px] text-[#8E8E93]">{a.autoTagPdfNote}</p>}

      <DropzoneBarcodeBanner
        state={barcodeDetect.banner}
        onAcceptSuggestion={barcodeDetect.acceptSuggestion}
        onDismiss={barcodeDetect.dismissBanner}
      />

      <DropzoneAlertsSection
        rejectedSummary={rejectedSummary}
        uploadError={uploadError}
        onClearRejected={clearRejectedSummary}
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={allowPdf ? 'image/*,application/pdf' : 'image/*'}
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            handleIncomingFiles(files);
          }
          e.target.value = '';
        }}
        className="hidden"
      />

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
        <StagedAttachmentDraftList
          drafts={drafts}
          quickTagOptions={quickTagOptions}
          disabled={disabled}
          onAddMore={() => fileInputRef.current?.click()}
          onRemoveDraft={removeDraft}
          onRetagSingleDraft={retagSingleDraft}
        />
      )}
    </div>
  );
}
