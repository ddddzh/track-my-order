import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FolderCheck,
  FolderOpen,
  FolderPlus,
} from 'lucide-react';
import {
  DEFAULT_APPLICATIONS_FOLDER_NAME,
  DEFAULT_DB_FOLDER_NAME,
} from '../../../lib/google/config';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import { FolderStructurePreview } from '../FolderStructurePreview';
import {
  ConnectGuidedCreateCard,
  type ConnectCreateFormProps,
} from './ConnectGuidedCreateCard';

function AdvancedLocationSection(props: ConnectCreateFormProps) {
  const { dict, fmt } = useI18n();
  const {
    locationMode,
    setLocationMode,
    applicationsFolder,
    customParent,
    pickingCustomParent,
    customParentError,
    clearCustomParentError,
    busy,
    onBindExistingAppsFolder,
    onPickCustomParent,
  } = props;

  return (
    <div className="space-y-2.5">
      <div className="px-0.5 text-[12px] font-semibold text-[#48484A]">
        {dict.connect.locationLabel}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => {
            setLocationMode('applications');
            clearCustomParentError();
          }}
          className={`flex flex-col rounded-xl border p-3 text-left transition ${
            locationMode === 'applications'
              ? 'border-[#007AFF] bg-[#007AFF]/[0.06] ring-1 ring-[#007AFF]'
              : 'border-black/[0.08] bg-[#F7F7FA] hover:bg-[#F2F2F7]'
          }`}
        >
          <span className="text-[13px] font-semibold text-[#1C1C1E]">
            {dict.connect.locApplicationsTitle}
          </span>
          <p className="mt-1 text-[11.5px] leading-relaxed text-[#6E6E73]">
            {dict.connect.locApplicationsSub}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setLocationMode('custom')}
          className={`flex flex-col rounded-xl border p-3 text-left transition ${
            locationMode === 'custom'
              ? 'border-[#007AFF] bg-[#007AFF]/[0.06] ring-1 ring-[#007AFF]'
              : 'border-black/[0.08] bg-[#F7F7FA] hover:bg-[#F2F2F7]'
          }`}
        >
          <span className="text-[13px] font-semibold text-[#1C1C1E]">
            {dict.connect.locCustomTitle}
          </span>
          <p className="mt-1 text-[11.5px] leading-relaxed text-[#6E6E73]">
            {dict.connect.locCustomSub}
          </p>
        </button>
      </div>

      {locationMode === 'applications' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[12px]">
          <div className="flex items-center gap-1.5 font-medium text-[#1C1C1E]">
            <FolderCheck className="h-4 w-4 shrink-0 text-[#34C759]" />
            <span>
              {applicationsFolder
                ? fmt(dict.connect.applicationsBound, { name: applicationsFolder.name })
                : dict.connect.applicationsAutoCreate}
            </span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onBindExistingAppsFolder}
            className="font-semibold text-[#007AFF] hover:underline disabled:opacity-50"
          >
            {applicationsFolder
              ? dict.connect.changeBoundAppsBtn
              : dict.connect.bindExistingAppsBtn}
          </button>
        </div>
      ) : (
        <div className="space-y-2 rounded-xl bg-[#F2F2F7] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {customParent ? (
              <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[#1C1C1E]">
                <FolderCheck className="h-4 w-4 shrink-0 text-[#34C759]" />
                <span className="text-[#6E6E73]">{dict.connect.selectedParentLabel}</span>
                <span className="truncate font-semibold">{customParent.name}</span>
              </div>
            ) : (
              <span className="text-[12px] text-[#6E6E73]">{dict.connect.customParentRequired}</span>
            )}
            <button
              type="button"
              disabled={busy || pickingCustomParent}
              onClick={onPickCustomParent}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#007AFF] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#FAFAFC] disabled:opacity-50"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>
                {customParent ? dict.connect.changeCustomParentBtn : dict.connect.pickCustomParentBtn}
              </span>
            </button>
          </div>
          {customParentError && <p className="text-[12px] text-[#D70015]">{customParentError}</p>}
        </div>
      )}
    </div>
  );
}

function ConnectAdvancedCreateCard(props: ConnectCreateFormProps) {
  const { dict, fmt } = useI18n();
  const [showAdvPreview, setShowAdvPreview] = useState(false);
  const {
    folderDbName,
    setFolderDbName,
    effectiveFolderName,
    locationMode,
    customParent,
    pickingCustomParent,
    includeReadme,
    setIncludeReadme,
    previewParentPath,
    busy,
    onSubmitCreate,
  } = props;

  return (
    <div className="ios-card space-y-4 p-5">
      <div>
        <h3 className="text-[16px] font-bold text-[#1C1C1E]">{dict.connect.newDbTitle}</h3>
        <p className="mt-0.5 text-[12.5px] text-[#6E6E73]">{dict.connect.advSubtitle}</p>
      </div>

      <div>
        <label
          htmlFor="trackmyorder-db-name"
          className="mb-1.5 block px-0.5 text-[12px] font-semibold text-[#48484A]"
        >
          {dict.connect.dbNameLabel}
        </label>
        <input
          id="trackmyorder-db-name"
          type="text"
          value={folderDbName}
          onChange={(e) => setFolderDbName(e.target.value)}
          placeholder={fmt(dict.connect.dbNamePlaceholder, {
            defaultName: DEFAULT_DB_FOLDER_NAME,
          })}
          className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[15px] text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
      </div>

      <AdvancedLocationSection {...props} />

      <div className="space-y-2.5">
        <label className="flex cursor-pointer items-center gap-2.5 px-0.5 text-[12.5px] text-[#48484A]">
          <input
            type="checkbox"
            checked={includeReadme}
            onChange={(e) => setIncludeReadme(e.target.checked)}
            className="h-4 w-4 rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]"
          />
          <span>{dict.connect.includeReadmeLabel}</span>
        </label>

        <div>
          <button
            type="button"
            onClick={() => setShowAdvPreview((v) => !v)}
            className="inline-flex items-center gap-1 px-0.5 text-[12px] font-semibold text-[#007AFF]"
          >
            <span>
              {showAdvPreview ? dict.connect.advPreviewToggleHide : dict.connect.advPreviewToggleShow}
            </span>
            {showAdvPreview ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {showAdvPreview && (
            <div className="mt-2">
              <FolderStructurePreview
                folderName={effectiveFolderName}
                parentPathLabel={previewParentPath}
                includeReadme={includeReadme}
              />
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        disabled={busy || pickingCustomParent || (locationMode === 'custom' && !customParent)}
        onClick={onSubmitCreate}
        className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-45"
      >
        <FolderPlus className="h-4.5 w-4.5" />
        <span>{dict.connect.createDbSubmit}</span>
      </button>
    </div>
  );
}

interface ConnectCreateDbViewProps {
  hasExistingDbs: boolean;
  guidedStep: 1 | 2 | 3;
  setGuidedStep: (step: 1 | 2 | 3) => void;
  createMode: 'guided' | 'advanced';
  setCreateMode: (mode: 'guided' | 'advanced') => void;
  folderDbName: string;
  setFolderDbName: (name: string) => void;
  locationMode: 'applications' | 'custom';
  setLocationMode: (mode: 'applications' | 'custom') => void;
  customParent: { id: string; name: string } | null;
  setCustomParent: (folder: { id: string; name: string } | null) => void;
  includeReadme: boolean;
  setIncludeReadme: (include: boolean) => void;
  applicationsFolder: { id: string; name: string } | null;
  busy: boolean;
  onBackToDatabases: () => void;
  onBindExistingAppsFolder: () => void;
  onCreateWorkspace: (params: {
    locationMode: 'applications' | 'custom';
    customParentFolder?: { id: string; name: string };
    folderName: string;
    includeReadme: boolean;
  }) => Promise<unknown>;
  onOpenViaPicker: () => void;
}

function ConnectCreateModeHeader({
  hasExistingDbs,
  createMode,
  setCreateMode,
  onBackToDatabases,
}: Pick<
  ConnectCreateDbViewProps,
  'hasExistingDbs' | 'createMode' | 'setCreateMode' | 'onBackToDatabases'
>) {
  const { dict } = useI18n();

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
      {hasExistingDbs ? (
        <button
          type="button"
          onClick={onBackToDatabases}
          className="inline-flex items-center gap-1 text-[13.5px] font-semibold text-[#007AFF]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{dict.connect.backToDatabases}</span>
        </button>
      ) : (
        <div>
          <h2 className="text-[15px] font-bold text-[#1C1C1E]">{dict.connect.firstTimeTitle}</h2>
          <p className="text-[12px] text-[#6E6E73]">{dict.connect.firstTimeSubtitle}</p>
        </div>
      )}

      <div
        role="tablist"
        className="inline-flex rounded-[10px] bg-[#E5E5EA]/85 p-0.5 text-[12px] font-medium"
      >
        <button
          type="button"
          role="tab"
          aria-selected={createMode === 'guided'}
          onClick={() => setCreateMode('guided')}
          className={`rounded-[8px] px-3 py-1 transition ${
            createMode === 'guided'
              ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
              : 'text-[#6E6E73] hover:text-[#1C1C1E]'
          }`}
        >
          {dict.connect.modeGuided}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={createMode === 'advanced'}
          onClick={() => setCreateMode('advanced')}
          className={`rounded-[8px] px-3 py-1 transition ${
            createMode === 'advanced'
              ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
              : 'text-[#6E6E73] hover:text-[#1C1C1E]'
          }`}
        >
          {dict.connect.modeAdvanced}
        </button>
      </div>
    </div>
  );
}

export function ConnectCreateDbView(props: ConnectCreateDbViewProps) {
  const { dict } = useI18n();
  const pickCustomParentFolder = useAppStore((s) => s.pickCustomParentFolder);
  const [pickingCustomParent, setPickingCustomParent] = useState(false);
  const [customParentError, setCustomParentError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveFolderName = props.folderDbName.trim() || DEFAULT_DB_FOLDER_NAME;
  const appsFolderDisplayName =
    props.applicationsFolder?.name || DEFAULT_APPLICATIONS_FOLDER_NAME;
  const previewParentPath =
    props.locationMode === 'applications'
      ? `${dict.connect.myDriveLabel} / ${appsFolderDisplayName}`
      : props.customParent
        ? `${dict.connect.myDriveLabel} / ${props.customParent.name}`
        : `${dict.connect.myDriveLabel} / …`;

  const handlePickCustomParent = async () => {
    setCustomParentError(null);
    setPickingCustomParent(true);
    try {
      const picked = await pickCustomParentFolder();
      if (picked && mountedRef.current) props.setCustomParent(picked);
    } catch (err) {
      if (mountedRef.current) {
        setCustomParentError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) setPickingCustomParent(false);
    }
  };

  const handleCreateDatabase = async () => {
    if (props.locationMode === 'custom' && !props.customParent) {
      setCustomParentError(dict.connect.customParentRequired);
      return;
    }
    setCustomParentError(null);
    await props.onCreateWorkspace({
      locationMode: props.locationMode,
      customParentFolder:
        props.locationMode === 'custom' ? props.customParent ?? undefined : undefined,
      folderName: effectiveFolderName,
      includeReadme: props.includeReadme,
    });
  };

  const formProps: ConnectCreateFormProps = {
    guidedStep: props.guidedStep,
    setGuidedStep: props.setGuidedStep,
    folderDbName: props.folderDbName,
    setFolderDbName: props.setFolderDbName,
    effectiveFolderName,
    locationMode: props.locationMode,
    setLocationMode: props.setLocationMode,
    applicationsFolder: props.applicationsFolder,
    customParent: props.customParent,
    pickingCustomParent,
    customParentError,
    clearCustomParentError: () => setCustomParentError(null),
    includeReadme: props.includeReadme,
    setIncludeReadme: props.setIncludeReadme,
    previewParentPath,
    busy: props.busy,
    onBindExistingAppsFolder: props.onBindExistingAppsFolder,
    onPickCustomParent: () => void handlePickCustomParent(),
    onSubmitCreate: () => void handleCreateDatabase(),
  };

  return (
    <div className="space-y-3.5">
      <ConnectCreateModeHeader
        hasExistingDbs={props.hasExistingDbs}
        createMode={props.createMode}
        setCreateMode={props.setCreateMode}
        onBackToDatabases={props.onBackToDatabases}
      />

      {props.createMode === 'guided' ? (
        <ConnectGuidedCreateCard {...formProps} />
      ) : (
        <ConnectAdvancedCreateCard {...formProps} />
      )}

      {!props.hasExistingDbs && (
        <button
          type="button"
          disabled={props.busy}
          onClick={props.onOpenViaPicker}
          className="ios-card flex w-full items-center justify-center gap-2 px-4 py-3 text-[13px] font-medium text-[#3A3A3C] transition hover:bg-black/[0.02] disabled:opacity-50"
        >
          <FileSpreadsheet className="h-4 w-4 text-[#34C759]" />
          <span>{dict.connect.openSharedSheet}</span>
        </button>
      )}
    </div>
  );
}
