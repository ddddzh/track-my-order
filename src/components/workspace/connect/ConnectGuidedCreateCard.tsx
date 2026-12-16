import { ArrowLeft, ArrowRight, Check, FolderPlus } from 'lucide-react';
import { DEFAULT_DB_FOLDER_NAME } from '../../../lib/google/config';
import { useI18n } from '../../../i18n';
import { lazyComponent } from '../../ui/LazyBoundary';
import { GuidedStep2Location } from './ConnectGuidedLocationStep';

const FolderBundlePreviewSvg = lazyComponent(() =>
  import('../OnboardingSvgGuides').then((m) => m.FolderBundlePreviewSvg),
);

export interface ConnectCreateFormProps {
  guidedStep: 1 | 2 | 3;
  setGuidedStep: (step: 1 | 2 | 3) => void;
  folderDbName: string;
  setFolderDbName: (name: string) => void;
  effectiveFolderName: string;
  locationMode: 'applications' | 'custom';
  setLocationMode: (mode: 'applications' | 'custom') => void;
  applicationsFolder: { id: string; name: string } | null;
  customParent: { id: string; name: string } | null;
  pickingCustomParent: boolean;
  customParentError: string | null;
  clearCustomParentError: () => void;
  includeReadme: boolean;
  setIncludeReadme: (include: boolean) => void;
  previewParentPath: string;
  busy: boolean;
  onBindExistingAppsFolder: () => void;
  onPickCustomParent: () => void;
  onSubmitCreate: () => void;
}

function GuidedStepProgressHeader({
  guidedStep,
  locationMode,
  hasCustomParent,
  onSelectStep,
}: {
  guidedStep: 1 | 2 | 3;
  locationMode: 'applications' | 'custom';
  hasCustomParent: boolean;
  onSelectStep: (step: 1 | 2 | 3) => void;
}) {
  const { dict } = useI18n();
  const steps = [
    { step: 1 as const, label: dict.connect.step1Label },
    { step: 2 as const, label: dict.connect.step2Label },
    { step: 3 as const, label: dict.connect.step3Label },
  ];

  return (
    <div className="flex items-center gap-2 border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-3">
      {steps.map((item, idx) => {
        const active = guidedStep === item.step;
        const completed = guidedStep > item.step;
        const canJump =
          item.step < guidedStep ||
          item.step === 2 ||
          (item.step === 3 && (locationMode !== 'custom' || hasCustomParent));

        return (
          <div key={item.step} className="contents">
            <button
              type="button"
              disabled={!canJump}
              onClick={() => canJump && onSelectStep(item.step)}
              className={`flex items-center gap-1.5 text-[12.5px] transition disabled:cursor-default ${
                active
                  ? 'font-semibold text-[#007AFF]'
                  : completed
                    ? 'font-medium text-[#1E8739]'
                    : 'text-[#8E8E93]'
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  active
                    ? 'bg-[#007AFF] text-white'
                    : completed
                      ? 'bg-[#34C759]/15 text-[#1E8739]'
                      : 'bg-black/[0.06] text-[#8E8E93]'
                }`}
              >
                {completed ? <Check className="h-3 w-3 stroke-[2.5]" /> : item.step}
              </span>
              <span>{item.label}</span>
            </button>
            {idx < 2 && <div className="h-px flex-1 bg-black/[0.08]" />}
          </div>
        );
      })}
    </div>
  );
}

function GuidedStep1Name({
  folderDbName,
  setFolderDbName,
  onNext,
}: {
  folderDbName: string;
  setFolderDbName: (name: string) => void;
  onNext: () => void;
}) {
  const { dict } = useI18n();
  const presets = [
    dict.connect.guidedPreset1,
    dict.connect.guidedPreset2,
    dict.connect.guidedPreset3,
  ];

  return (
    <div className="space-y-5 p-5 sm:p-6">
      <div>
        <h3 className="text-[17px] font-bold text-[#1C1C1E]">{dict.connect.guidedStep1Title}</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-[#6E6E73]">
          {dict.connect.guidedStep1Desc}
        </p>
      </div>

      <div className="space-y-2.5">
        <input
          id="guided-db-name"
          type="text"
          value={folderDbName}
          onChange={(e) => setFolderDbName(e.target.value)}
          placeholder={DEFAULT_DB_FOLDER_NAME}
          className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-3 text-[15px] font-medium text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/35"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] text-[#8E8E93]">{dict.connect.guidedPresetsLabel}</span>
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setFolderDbName(preset)}
              className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                folderDbName.trim() === preset
                  ? 'bg-[#007AFF]/12 text-[#007AFF]'
                  : 'bg-[#F2F2F7] text-[#48484A] hover:bg-[#E5E5EA]'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={onNext}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6]"
        >
          <span>{dict.connect.nextStepBtn}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function GuidedStep3Review(props: ConnectCreateFormProps) {
  const { dict } = useI18n();
  const {
    effectiveFolderName,
    previewParentPath,
    includeReadme,
    setIncludeReadme,
    busy,
    pickingCustomParent,
    locationMode,
    customParent,
    setGuidedStep,
    onSubmitCreate,
  } = props;

  return (
    <div className="space-y-4 p-5 sm:p-6">
      <div>
        <h3 className="text-[17px] font-bold text-[#1C1C1E]">{dict.connect.guidedStep3Title}</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-[#6E6E73]">
          {dict.connect.guidedStep3Desc}
        </p>
      </div>

      <FolderBundlePreviewSvg folderName={effectiveFolderName} parentPath={previewParentPath} />

      <div className="divide-y divide-black/[0.06] rounded-2xl bg-[#F7F7FA] text-[13px] ring-1 ring-black/[0.05]">
        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
          <span className="text-[#8E8E93]">{dict.connect.summaryNameLabel}</span>
          <span className="font-semibold text-[#1C1C1E]">{effectiveFolderName}</span>
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
          <span className="shrink-0 text-[#8E8E93]">{dict.connect.summaryPathLabel}</span>
          <span className="truncate font-medium text-[#007AFF]">
            {previewParentPath} / {effectiveFolderName}/
          </span>
        </div>
      </div>

      <label className="flex cursor-pointer items-center gap-2.5 px-0.5 text-[12.5px] text-[#48484A]">
        <input
          type="checkbox"
          checked={includeReadme}
          onChange={(e) => setIncludeReadme(e.target.checked)}
          className="h-4 w-4 rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]"
        />
        <span>{dict.connect.guidedReadmeLabel}</span>
      </label>

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => setGuidedStep(2)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-[13.5px] font-semibold text-[#3A3A3C] hover:bg-[#E5E5EA] disabled:opacity-50"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{dict.connect.prevStepBtn}</span>
        </button>

        <button
          type="button"
          disabled={busy || pickingCustomParent || (locationMode === 'custom' && !customParent)}
          onClick={onSubmitCreate}
          className="inline-flex items-center gap-2 rounded-xl bg-[#007AFF] px-5 py-3 text-[14.5px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-45"
        >
          <FolderPlus className="h-4.5 w-4.5" />
          <span>{dict.connect.createDbSubmit}</span>
        </button>
      </div>
    </div>
  );
}

export function ConnectGuidedCreateCard(props: ConnectCreateFormProps) {
  return (
    <div className="ios-card overflow-hidden">
      <GuidedStepProgressHeader
        guidedStep={props.guidedStep}
        locationMode={props.locationMode}
        hasCustomParent={Boolean(props.customParent)}
        onSelectStep={props.setGuidedStep}
      />
      {props.guidedStep === 1 && (
        <GuidedStep1Name
          folderDbName={props.folderDbName}
          setFolderDbName={props.setFolderDbName}
          onNext={() => props.setGuidedStep(2)}
        />
      )}
      {props.guidedStep === 2 && <GuidedStep2Location {...props} />}
      {props.guidedStep === 3 && <GuidedStep3Review {...props} />}
    </div>
  );
}
