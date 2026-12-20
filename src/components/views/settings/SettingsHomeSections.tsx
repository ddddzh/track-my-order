import {
  BarChart3,
  ChevronRight,
  CreditCard,
  Database,
  Globe,
  Info,
  Link2,
  Share2,
  Store,
  Truck,
} from 'lucide-react';
import type { EntityType, WorkspaceDescriptor } from '../../../types/domain';
import { formatUsd } from '../../../lib/id';
import { APP_VERSION } from '../../../lib/platform';
import type { SettingsSubPage } from '../../../lib/viewSessionState';
import type { WorkspaceAccessSummary } from '../../../lib/workspaceAccessState';
import { getWorkspaceDisplayName } from '../../../lib/workspaceUrl';
import { useI18n, type Locale } from '../../../i18n';

export function SettingsActiveDbSection({
  activeWorkspace,
  access,
  onOpenSwitchDb,
  onOpenShare,
  onOpenSubPage,
}: {
  activeWorkspace: WorkspaceDescriptor;
  access: WorkspaceAccessSummary;
  onOpenSwitchDb: () => void;
  onOpenShare: () => void;
  onOpenSubPage: (next: Exclude<SettingsSubPage, 'main'>) => void;
}) {
  const { dict } = useI18n();
  const sDict = dict.settings;
  const displayName = getWorkspaceDisplayName(activeWorkspace);

  const accessSubtitle =
    access.accessMode === 'schema_locked_ro'
      ? sDict.accessSchemaRo
      : access.accessMode === 'owner_rw'
        ? sDict.accessOwnerRw
        : access.accessMode === 'shared_rw'
          ? sDict.accessSharedRw
          : sDict.accessSharedRo;

  return (
    <section data-settings-active-db-section="true">
      <h2 className="mb-1.5 px-1 text-[11.5px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {sDict.secActiveDb}
      </h2>
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold text-[#1C1C1E]">{displayName}</div>
            <div
              data-settings-access-subtitle="true"
              className={`mt-0.5 text-[12px] ${
                access.isSchemaLocked ? 'font-medium text-[#B45309]' : 'text-[#8E8E93]'
              }`}
            >
              {accessSubtitle}
            </div>
          </div>
          <button
            type="button"
            data-settings-switch-db="true"
            onClick={onOpenSwitchDb}
            className="shrink-0 rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] transition hover:bg-[#007AFF]/18"
          >
            {sDict.switchDb}
          </button>
        </div>

        {activeWorkspace.mode === 'google' && (
          <button
            type="button"
            data-settings-share-entry="true"
            onClick={onOpenShare}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              {access.canShare ? (
                <Share2 className="h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
              ) : (
                <Link2 className="h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
              )}
              <span className="truncate">
                {access.canShare ? sDict.shareManageRow : sDict.copyAppLinkRow}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-[#C7C7CC]" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          data-settings-db-manage-entry="true"
          onClick={() => onOpenSubPage('dbManage')}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Database className="h-4 w-4 shrink-0 text-[#34C759]" aria-hidden="true" />
            <span className="truncate">{sDict.dbManageRow}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] text-[#8E8E93]">
            <span>{sDict.dbManageHint}</span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
          </span>
        </button>
      </div>
    </section>
  );
}

export function SettingsAnalyticsAndDirectoriesSection({
  quickNetSpend,
  activeEntityCounts,
  onOpenSubPage,
}: {
  quickNetSpend: number;
  activeEntityCounts: Record<EntityType, number>;
  onOpenSubPage: (next: Exclude<SettingsSubPage, 'main'>) => void;
}) {
  const { dict, fmt } = useI18n();
  const sDict = dict.settings;

  return (
    <section data-settings-analytics-dirs-section="true">
      <h2 className="mb-1.5 px-1 text-[11.5px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {sDict.secAnalyticsDirs}
      </h2>
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        <button
          type="button"
          data-settings-stats-entry="true"
          onClick={() => onOpenSubPage('stats')}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <BarChart3 className="h-4 w-4 shrink-0 text-[#5856D6]" aria-hidden="true" />
            <span className="truncate">{sDict.statsEntryRow}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] tabular-nums text-[#8E8E93]">
            <span>{fmt(sDict.statsNetBadge, { amount: formatUsd(quickNetSpend) })}</span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          data-settings-cards-entry="true"
          onClick={() => onOpenSubPage('cards')}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <CreditCard className="h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
            <span className="truncate">{sDict.cardsEntryRow}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] tabular-nums text-[#8E8E93]">
            <span>{fmt(sDict.cardsCountBadge, { count: activeEntityCounts.payment_card })}</span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          data-settings-merchants-entry="true"
          onClick={() => onOpenSubPage('merchants')}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Store className="h-4 w-4 shrink-0 text-[#FF9500]" aria-hidden="true" />
            <span className="truncate">{sDict.merchantsEntryRow}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] tabular-nums text-[#8E8E93]">
            <span>{fmt(sDict.merchantsCountBadge, { count: activeEntityCounts.merchant })}</span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          data-settings-carriers-entry="true"
          onClick={() => onOpenSubPage('carriers')}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Truck className="h-4 w-4 shrink-0 text-[#30B0C7]" aria-hidden="true" />
            <span className="truncate">{sDict.carriersEntryRow}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] tabular-nums text-[#8E8E93]">
            <span>{fmt(sDict.carriersCountBadge, { count: activeEntityCounts.carrier })}</span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
          </span>
        </button>
      </div>
    </section>
  );
}

export function SettingsAccountAndLanguageSection({
  showAccountRow,
  accountInitial,
  accountLabel,
  accountStatus,
  locale,
  onSetLocale,
  onOpenAccount,
}: {
  showAccountRow: boolean;
  accountInitial: string;
  accountLabel: string;
  accountStatus: { dot: string; text: string };
  locale: Locale;
  onSetLocale: (next: Locale) => void;
  onOpenAccount: () => void;
}) {
  const { dict } = useI18n();
  const sDict = dict.settings;

  return (
    <section data-settings-account-pref-section="true">
      <h2 className="mb-1.5 px-1 text-[11.5px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {sDict.secAccountPref}
      </h2>
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        {showAccountRow && (
          <button
            type="button"
            data-settings-account-entry="true"
            onClick={onOpenAccount}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[#007AFF]/12 text-[11.5px] font-bold text-[#007AFF]">
                {accountInitial}
              </span>
              <span className="truncate">{accountLabel}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] text-[#8E8E93]">
              <span className={`h-2 w-2 shrink-0 rounded-full ${accountStatus.dot}`} />
              <span>{accountStatus.text}</span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
            </span>
          </button>
        )}

        <div
          data-settings-language-row="true"
          className="flex items-center justify-between gap-3 px-4 py-2.5"
        >
          <span className="flex items-center gap-2.5 text-[14px] font-medium text-[#1C1C1E]">
            <Globe className="h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
            <span>{dict.app.language}</span>
          </span>
          <div className="grid grid-cols-2 rounded-[9px] bg-[#E5E5EA]/75 p-0.5 text-[12.5px] font-medium">
            <button
              type="button"
              onClick={() => onSetLocale('en')}
              className={`rounded-[7px] px-2.5 py-1 transition ${
                locale === 'en'
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-xs'
                  : 'text-[#6E6E73]'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => onSetLocale('zh-CN')}
              className={`rounded-[7px] px-2.5 py-1 transition ${
                locale === 'zh-CN'
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-xs'
                  : 'text-[#6E6E73]'
              }`}
            >
              简体中文
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

export function SettingsAboutRowSection({ onOpenAbout }: { onOpenAbout: () => void }) {
  const { dict } = useI18n();
  const sDict = dict.settings;

  return (
    <section data-settings-about-section="true">
      <h2 className="mb-1.5 px-1 text-[11.5px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {sDict.secAbout}
      </h2>
      <div className="ios-card overflow-hidden">
        <button
          type="button"
          data-settings-about-entry="true"
          onClick={onOpenAbout}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Info className="h-4 w-4 shrink-0 text-[#8E8E93]" aria-hidden="true" />
            <span className="truncate">{sDict.aboutStatusRow}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            <span
              data-settings-app-version="true"
              className="font-mono text-[12.5px] font-medium tabular-nums text-[#8E8E93]"
            >
              v{APP_VERSION}
            </span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
          </span>
        </button>
      </div>
    </section>
  );
}
