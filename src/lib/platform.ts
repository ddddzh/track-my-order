export const APP_VERSION =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() ? __APP_VERSION__.trim() : 'dev';

export type AppRuntimeMode =
  | 'ios_pwa'
  | 'ios_browser'
  | 'standalone'
  | 'desktop_browser';

function detectPlatformSignals(): { isIos: boolean; standalone: boolean } {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isIos: false, standalone: false };
  }
  const ua = navigator.userAgent || '';
  const isIos =
    /iP(hone|od|ad)/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone =
    (navigator as unknown as { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;
  return { isIos, standalone };
}

/**
 * Detects iOS Safari Standalone PWA ("Add to Home Screen") where WebKit aggressively
 * blocks OAuth popups and isolates cookies from Safari.
 */
export function isIosStandalonePwa(): boolean {
  const { isIos, standalone } = detectPlatformSignals();
  return isIos && standalone;
}

/**
 * True ONLY when running inside a regular iOS browser tab (not yet added to Home Screen),
 * used to conditionally display the "Add to iPhone Home Screen" guide.
 */
export function isIosBrowserNotInstalled(): boolean {
  const { isIos, standalone } = detectPlatformSignals();
  return isIos && !standalone;
}

/**
 * Classifies the active runtime environment for About & System Status display.
 */
export function detectAppRuntimeMode(): AppRuntimeMode {
  const { isIos, standalone } = detectPlatformSignals();
  if (isIos && standalone) return 'ios_pwa';
  if (isIos) return 'ios_browser';
  if (standalone) return 'standalone';
  return 'desktop_browser';
}
