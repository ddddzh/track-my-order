import { create } from 'zustand';
import { en, type TranslationDict } from './en';
import { zh } from './zh';

export type Locale = 'en' | 'zh-CN';

const LOCALE_STORAGE_KEY = 'ordervault.locale.v1';

const DICTIONARIES: Record<Locale, TranslationDict> = {
  en,
  'zh-CN': zh,
};

function detectBrowserDefaultLocale(): Locale {
  const isTestEnv = typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test';
  if (isTestEnv || typeof navigator === 'undefined') return 'en';
  const lang = navigator.language || '';
  return /^zh\b/i.test(lang) ? 'zh-CN' : 'en';
}

function readStoredLocale(): Locale {
  try {
    if (typeof localStorage === 'undefined') return 'en';
    const raw = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (raw === 'zh-CN' || raw === 'en') return raw;
  } catch {
    // ignore
  }
  return detectBrowserDefaultLocale();
}

function applyDocumentLocale(locale: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  const curTitle = (document.title || '').trim();
  const isGenericTitle =
    !curTitle ||
    curTitle === DICTIONARIES.en.app.pageTitle ||
    curTitle === DICTIONARIES['zh-CN'].app.pageTitle ||
    curTitle === DICTIONARIES.en.app.name;
  if (isGenericTitle) {
    document.title = DICTIONARIES[locale].app.pageTitle;
  }
}

interface I18nState {
  locale: Locale;
  dict: TranslationDict;
  setLocale: (locale: Locale) => void;
}

const initialLocale = readStoredLocale();
applyDocumentLocale(initialLocale);

export const useI18nStore = create<I18nState>((set) => ({
  locale: initialLocale,
  dict: DICTIONARIES[initialLocale],
  setLocale: (locale) => {
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // ignore
    }
    applyDocumentLocale(locale);
    set({ locale, dict: DICTIONARIES[locale] });
  },
}));

/**
 * Interpolates `{key}` placeholders and `{key|singular|plural}` forms cleanly.
 */
export function fmt(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) return template;
  return template
    .replace(
      /\{(\w+)\|([^|{}]*)\|([^{}]*)\}/g,
      (match, key: string, singular: string, plural: string) => {
        const val = vars[key];
        if (val === undefined) return match;
        return Number(val) === 1 ? singular : plural;
      },
    )
    .replace(/\{(\w+)\}/g, (_, key: string) =>
      vars[key] !== undefined ? String(vars[key]) : `{${key}}`,
    );
}

export function getLocale(): Locale {
  return useI18nStore.getState().locale;
}

export function getDict(locale?: Locale): TranslationDict {
  return DICTIONARIES[locale ?? useI18nStore.getState().locale];
}

export function useI18n() {
  const locale = useI18nStore((s) => s.locale);
  const dict = useI18nStore((s) => s.dict);
  const setLocale = useI18nStore((s) => s.setLocale);
  return { locale, dict, setLocale, fmt };
}
