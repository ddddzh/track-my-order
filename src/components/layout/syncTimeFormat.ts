import type { useI18n } from '../../i18n';

export function formatRelativeSyncAge(
  lastSyncedAt: string | null | undefined,
  dictSync: ReturnType<typeof useI18n>['dict']['sync'],
  fmt: ReturnType<typeof useI18n>['fmt'],
  nowMs = Date.now(),
): string | null {
  if (!lastSyncedAt) return null;
  const parsed = Date.parse(lastSyncedAt);
  if (!Number.isFinite(parsed)) return null;
  const diffMin = Math.max(0, Math.floor((nowMs - parsed) / 60_000));
  if (diffMin < 1) return dictSync.justNow;
  if (diffMin < 60) return fmt(dictSync.minutesAgo, { count: diffMin });
  if (diffMin < 24 * 60) return fmt(dictSync.hoursAgo, { count: Math.floor(diffMin / 60) });
  return fmt(dictSync.daysAgo, { count: Math.floor(diffMin / (24 * 60)) });
}
