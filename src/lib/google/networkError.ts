import { DriveApiError } from './driveClient';
import {
  isMissingDriveScopeError,
  MISSING_DRIVE_SCOPE_ERROR_PREFIX,
} from './oauthScope';
import { SheetsApiError } from './sheetsClient';

export { isMissingDriveScopeError, MISSING_DRIVE_SCOPE_ERROR_PREFIX };

const TRANSPORT_FAILURE_RE =
  /failed to fetch|networkerror|load failed|network request failed|fetch failed/i;

/**
 * Canonical classifier for transient offline / expired-OAuth errors where local mutations or
 * binary attachment uploads can be safely deferred to the local pending queue rather than
 * surfacing a permanent failure.
 */
export function isOfflineOrAuthDeferrableError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if ((err instanceof DriveApiError || err instanceof SheetsApiError) && err.status === 401) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.startsWith('SESSION_EXPIRED:')) {
    return true;
  }
  return TRANSPORT_FAILURE_RE.test(msg);
}

export function isForbiddenGoogleApiError(err: unknown): boolean {
  if (isMissingDriveScopeError(err)) {
    return false;
  }
  if (
    err &&
    typeof err === 'object' &&
    'status' in err &&
    (err as { status?: unknown }).status === 403
  ) {
    return true;
  }
  return (err instanceof DriveApiError || err instanceof SheetsApiError) && err.status === 403;
}

