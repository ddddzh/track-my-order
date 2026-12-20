import { DRIVE_FILE_SCOPE, DRIVE_FULL_SCOPE } from './config';

export const MISSING_DRIVE_SCOPE_ERROR_PREFIX = 'MISSING_DRIVE_SCOPE:';

/**
 * Parses space-delimited OAuth 2.0 `scope` strings or scope arrays into a deduplicated list.
 * Returns `undefined` when `rawScope` is `undefined` or `null` (preserving compatibility with
 * RFC 6749 §5.1 omitted `scope`, legacy cached tokens, and unit-test mocks).
 * Returns `[]` when `rawScope` is an empty/whitespace-only string `""` or empty array.
 */
export function parseGrantedScopes(
  rawScope: string | readonly string[] | null | undefined,
): string[] | undefined {
  if (rawScope === undefined || rawScope === null) {
    return undefined;
  }

  const parts: string[] = [];
  if (Array.isArray(rawScope)) {
    for (const item of rawScope) {
      if (typeof item === 'string') {
        parts.push(...item.trim().split(/\s+/));
      }
    }
  } else if (typeof rawScope === 'string') {
    const trimmed = rawScope.trim();
    if (trimmed) {
      parts.push(...trimmed.split(/\s+/));
    }
  } else {
    return undefined;
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of parts) {
    if (token && !seen.has(token)) {
      seen.add(token);
      out.push(token);
    }
  }
  return out;
}

/**
 * Checks whether the granted OAuth scopes include `drive.file` (or its superset `drive`).
 * Optimistically returns `true` when `grantedScopes` is `undefined` (relying on runtime 403
 * `ACCESS_TOKEN_SCOPE_INSUFFICIENT` detection as fallback).
 */
export function hasRequiredDriveScope(
  grantedScopes: readonly string[] | null | undefined,
): boolean {
  if (grantedScopes === undefined || grantedScopes === null) {
    return true;
  }
  return (
    grantedScopes.includes(DRIVE_FILE_SCOPE) || grantedScopes.includes(DRIVE_FULL_SCOPE)
  );
}

export function isDriveScopeMissing(
  grantedScopes: readonly string[] | null | undefined,
): boolean {
  return !hasRequiredDriveScope(grantedScopes);
}

interface GoogleApiErrorDetailItem {
  reason?: unknown;
}

interface GoogleApiErrorPayload {
  error?: {
    message?: unknown;
    details?: unknown;
    errors?: unknown;
  };
}

/**
 * Distinguishes OAuth token scope insufficiency (`ACCESS_TOKEN_SCOPE_INSUFFICIENT` /
 * `insufficientPermissions` / `insufficient authentication scopes`) from file-level
 * Drive ACL errors (`insufficientFilePermissions`).
 */
export function isGoogleApiInsufficientScopeBody(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const errObj = (body as GoogleApiErrorPayload).error;
  if (!errObj || typeof errObj !== 'object') return false;

  if (Array.isArray(errObj.details)) {
    for (const detail of errObj.details as GoogleApiErrorDetailItem[]) {
      if (detail && typeof detail === 'object' && detail.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') {
        return true;
      }
    }
  }

  if (Array.isArray(errObj.errors)) {
    for (const item of errObj.errors as GoogleApiErrorDetailItem[]) {
      if (item && typeof item === 'object' && item.reason === 'insufficientPermissions') {
        return true;
      }
    }
  }

  if (
    typeof errObj.message === 'string' &&
    /insufficient authentication scopes/i.test(errObj.message)
  ) {
    return true;
  }

  return false;
}

export function createMissingDriveScopeError(detail?: string): Error {
  const suffix =
    detail?.trim() ||
    'Google Drive permission (drive.file) was not granted. Re-open Google authorization and check Google Drive.';
  return new Error(`${MISSING_DRIVE_SCOPE_ERROR_PREFIX} ${suffix}`);
}

export function isMissingDriveScopeError(err: unknown): boolean {
  if (err instanceof Error && err.message.startsWith(MISSING_DRIVE_SCOPE_ERROR_PREFIX)) {
    return true;
  }
  if (typeof err === 'string' && err.startsWith(MISSING_DRIVE_SCOPE_ERROR_PREFIX)) {
    return true;
  }
  if (
    err &&
    typeof err === 'object' &&
    'isInsufficientScope' in err &&
    (err as { isInsufficientScope?: unknown }).isInsufficientScope === true
  ) {
    return true;
  }
  return false;
}
