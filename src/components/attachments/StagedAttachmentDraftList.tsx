import { useEffect, useRef, useState } from 'react';
import { Check, Download, FileText, Loader2, Star, Upload, X } from 'lucide-react';
import type { CanonicalAttachmentTag } from '../../types/domain';
import { formatFileSize } from '../../lib/attachmentCompression';
import { getAttachmentTagLabel, getAttachmentTagMeta } from '../../lib/attachmentTags';
import { isLikelyFreshCameraCapture, saveOriginalPhotoFile } from '../../lib/saveOriginalPhoto';
import { useI18n } from '../../i18n';
import type { StagedAttachmentDraft } from './useStagedAttachments';

interface StagedAttachmentDraftListProps {
  drafts: readonly StagedAttachmentDraft[];
  quickTagOptions?: readonly CanonicalAttachmentTag[];
  disabled?: boolean;
  onAddMore: () => void;
  onRemoveDraft: (id: string) => void;
  onRetagSingleDraft: (id: string, nextCategory: CanonicalAttachmentTag) => void;
}

interface StagedDraftRowProps {
  draft: StagedAttachmentDraft;
  quickTagOptions?: readonly CanonicalAttachmentTag[];
  disabled: boolean;
  justSaved: boolean;
  onSaveOriginal: (draft: StagedAttachmentDraft) => void;
  onRemoveDraft: (id: string) => void;
  onRetagSingleDraft: (id: string, nextCategory: CanonicalAttachmentTag) => void;
}

function StagedDraftRow({
  draft,
  quickTagOptions,
  disabled,
  justSaved,
  onSaveOriginal,
  onRemoveDraft,
  onRetagSingleDraft,
}: StagedDraftRowProps) {
  const { locale, dict, fmt } = useI18n();
  const a = dict.attachments;
  const tagMeta = getAttachmentTagMeta(draft.category);
  const tagLabel = getAttachmentTagLabel(draft.category, locale);
  const canTogglePerDraftQuickTag = Boolean(quickTagOptions && quickTagOptions.length > 1);
  const isCameraShot = !draft.isPdf && isLikelyFreshCameraCapture(draft.originalFile);

  const cycleQuickTag = () => {
    if (!quickTagOptions || quickTagOptions.length < 2) return;
    const idx = quickTagOptions.indexOf(draft.category);
    const nextTag = quickTagOptions[(idx + 1) % quickTagOptions.length];
    onRetagSingleDraft(draft.id, nextTag);
  };

  return (
    <div className="flex items-center gap-2.5 rounded-xl bg-[#F2F2F7]/85 px-2.5 py-2">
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

      {!draft.isPdf && (
        <button
          type="button"
          data-testid="save-original-photo-btn"
          title={a.saveOriginalTitle}
          aria-label={a.saveOriginalTitle}
          onClick={() => onSaveOriginal(draft)}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 ${
            justSaved
              ? 'bg-[#34C759]/15 text-[#15803D] ring-1 ring-[#34C759]/30'
              : isCameraShot
                ? 'bg-[#007AFF]/12 text-[#007AFF] ring-1 ring-[#007AFF]/20 hover:bg-[#007AFF]/18'
                : 'bg-white text-[#3A3A3C] ring-1 ring-black/[0.08] hover:bg-black/[0.04]'
          }`}
        >
          {justSaved ? (
            <Check className="h-3 w-3" aria-hidden="true" />
          ) : (
            <Download className="h-3 w-3" aria-hidden="true" />
          )}
          <span>{justSaved ? a.saveOriginalDone : a.saveOriginalBtn}</span>
        </button>
      )}

      <button
        type="button"
        disabled={disabled}
        onClick={() => onRemoveDraft(draft.id)}
        aria-label={dict.app.remove}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#8E8E93] hover:bg-black/[0.06] hover:text-[#1C1C1E]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function StagedAttachmentDraftList({
  drafts,
  quickTagOptions,
  disabled = false,
  onAddMore,
  onRemoveDraft,
  onRetagSingleDraft,
}: StagedAttachmentDraftListProps) {
  const { dict } = useI18n();
  const a = dict.attachments;

  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const handleSaveOriginal = async (draft: StagedAttachmentDraft) => {
    const outcome = await saveOriginalPhotoFile(draft.originalFile);
    if (outcome === 'shared' || outcome === 'downloaded') {
      setSavedIds((prev) => ({ ...prev, [draft.id]: true }));
      const prevTimer = timersRef.current.get(draft.id);
      if (prevTimer) clearTimeout(prevTimer);
      const timer = setTimeout(() => {
        timersRef.current.delete(draft.id);
        setSavedIds((prev) => {
          if (!prev[draft.id]) return prev;
          const next = { ...prev };
          delete next[draft.id];
          return next;
        });
      }, 2000);
      timersRef.current.set(draft.id, timer);
    }
  };

  return (
    <div className="space-y-2">
      <div className="space-y-1.5">
        {drafts.map((draft) => (
          <StagedDraftRow
            key={draft.id}
            draft={draft}
            quickTagOptions={quickTagOptions}
            disabled={disabled}
            justSaved={Boolean(savedIds[draft.id])}
            onSaveOriginal={(d) => {
              void handleSaveOriginal(d);
            }}
            onRemoveDraft={onRemoveDraft}
            onRetagSingleDraft={onRetagSingleDraft}
          />
        ))}
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={onAddMore}
        className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-3 py-1 text-[12px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/15 disabled:opacity-45"
      >
        <Upload className="h-3.5 w-3.5" />
        {a.addMoreBtn}
      </button>
    </div>
  );
}
