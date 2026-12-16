import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  FolderCheck,
  FolderOpen,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import { lazyComponent } from '../../ui/LazyBoundary';
import type { ConnectCreateFormProps } from './ConnectGuidedCreateCard';

const PickerFolderGuideSvg = lazyComponent(() =>
  import('../OnboardingSvgGuides').then((m) => m.PickerFolderGuideSvg),
);

function GuidedLocationDetails(props: ConnectCreateFormProps) {
  const { dict, fmt } = useI18n();
  const [showManualAppsGuide, setShowManualAppsGuide] = useState(false);
  const {
    locationMode,
    applicationsFolder,
    customParent,
    pickingCustomParent,
    customParentError,
    busy,
    onBindExistingAppsFolder,
    onPickCustomParent,
  } = props;

  if (locationMode === 'applications') {
    if (applicationsFolder) {
      return (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[12.5px]">
          <span className="flex items-center gap-1.5 font-medium text-[#1C1C1E]">
            <FolderCheck className="h-4 w-4 shrink-0 text-[#34C759]" />
            <span>{fmt(dict.connect.applicationsBound, { name: applicationsFolder.name })}</span>
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onBindExistingAppsFolder}
            className="font-semibold text-[#007AFF] hover:underline disabled:opacity-50"
          >
            {dict.connect.changeBoundAppsBtn}
          </button>
        </div>
      );
    }

    return (
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={() => setShowManualAppsGuide((v) => !v)}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-[#6E6E73] hover:text-[#007AFF]"
        >
          <span>{dict.connect.guidedManualAppsToggle}</span>
          {showManualAppsGuide ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>

        {showManualAppsGuide && (
          <div className="space-y-2.5 rounded-2xl bg-[#FAFAFC] p-3 ring-1 ring-black/[0.06]">
            <p className="text-[12px] leading-relaxed text-[#6E6E73]">
              {dict.connect.guidedManualAppsExplain}
            </p>
            <PickerFolderGuideSvg folderName="Applications" />
            <button
              type="button"
              disabled={busy}
              onClick={onBindExistingAppsFolder}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-[12.5px] font-semibold text-[#007AFF] shadow-sm ring-1 ring-black/[0.07] hover:bg-[#F2F2F7] disabled:opacity-50"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{dict.connect.bindExistingAppsBtn}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <PickerFolderGuideSvg folderName={customParent?.name || 'Shopping'} />
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] p-3">
        {customParent ? (
          <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-[#1C1C1E]">
            <FolderCheck className="h-4 w-4 shrink-0 text-[#34C759]" />
            <span className="text-[#6E6E73]">{dict.connect.selectedParentLabel}</span>
            <span className="truncate font-semibold">{customParent.name}</span>
          </div>
        ) : (
          <span className="text-[12.5px] text-[#6E6E73]">{dict.connect.customParentRequired}</span>
        )}
        <button
          type="button"
          disabled={busy || pickingCustomParent}
          onClick={onPickCustomParent}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#007AFF] px-3.5 py-2 text-[12.5px] font-semibold text-white shadow-sm hover:bg-[#0066D6] disabled:opacity-50"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span>
            {customParent ? dict.connect.changeCustomParentBtn : dict.connect.pickCustomParentBtn}
          </span>
        </button>
      </div>
      {customParentError && <p className="text-[12px] text-[#D70015]">{customParentError}</p>}
    </div>
  );
}

export function GuidedStep2Location(props: ConnectCreateFormProps) {
  const { dict } = useI18n();
  const { locationMode, setLocationMode, customParent, clearCustomParentError, setGuidedStep } =
    props;

  return (
    <div className="space-y-4 p-5 sm:p-6">
      <div>
        <h3 className="text-[17px] font-bold text-[#1C1C1E]">{dict.connect.guidedStep2Title}</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-[#6E6E73]">
          {dict.connect.guidedStep2Desc}
        </p>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => {
            setLocationMode('applications');
            clearCustomParentError();
          }}
          className={`flex flex-col rounded-2xl border p-3.5 text-left transition ${
            locationMode === 'applications'
              ? 'border-[#007AFF] bg-[#007AFF]/[0.06] ring-1 ring-[#007AFF]'
              : 'border-black/[0.08] bg-[#F7F7FA] hover:bg-[#F2F2F7]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#1C1C1E]">
              <Sparkles
                className={`h-4 w-4 shrink-0 ${
                  locationMode === 'applications' ? 'text-[#007AFF]' : 'text-[#8E8E93]'
                }`}
              />
              <span>{dict.connect.guidedLocRecommendedTitle}</span>
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-full bg-[#34C759]/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#1E8739]">
              {dict.connect.guidedLocRecommendedBadge}
            </span>
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-[#6E6E73]">
            {dict.connect.guidedLocRecommendedDesc}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setLocationMode('custom')}
          className={`flex flex-col rounded-2xl border p-3.5 text-left transition ${
            locationMode === 'custom'
              ? 'border-[#007AFF] bg-[#007AFF]/[0.06] ring-1 ring-[#007AFF]'
              : 'border-black/[0.08] bg-[#F7F7FA] hover:bg-[#F2F2F7]'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#1C1C1E]">
            <FolderOpen
              className={`h-4 w-4 shrink-0 ${
                locationMode === 'custom' ? 'text-[#007AFF]' : 'text-[#8E8E93]'
              }`}
            />
            <span>{dict.connect.guidedLocCustomTitle}</span>
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-[#6E6E73]">
            {dict.connect.guidedLocCustomDesc}
          </p>
        </button>
      </div>

      <GuidedLocationDetails {...props} />

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={() => setGuidedStep(1)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-[13.5px] font-semibold text-[#3A3A3C] hover:bg-[#E5E5EA]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{dict.connect.prevStepBtn}</span>
        </button>

        <button
          type="button"
          disabled={locationMode === 'custom' && !customParent}
          onClick={() => setGuidedStep(3)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-40"
        >
          <span>{dict.connect.nextStepBtn}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
