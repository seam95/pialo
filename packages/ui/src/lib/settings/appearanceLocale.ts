import { getLocaleDirection, type Locale } from '@/lib/i18n/runtime';
import { useI18nStore } from '@/lib/i18n/store';

export function activeAppearanceLocale(): Locale {
  return useI18nStore.getState().locale;
}

export function applyAppearanceLocale(locale: Locale): Promise<boolean> {
  return useI18nStore.getState().setLocale(locale);
}

export function applyAppearanceLocaleAttributes(locale: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.documentElement.dir = getLocaleDirection(locale);
}
