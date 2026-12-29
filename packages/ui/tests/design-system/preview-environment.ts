import { getLocaleDirection } from '@/lib/i18n/runtime';
import type { Locale } from '@/lib/i18n/runtime';
import type { Theme } from '@/types/theme';
import { CSSVariableGenerator } from '@/lib/theme/cssGenerator';
import { themes } from '@/lib/theme/themes';
import { fontScaleCss } from '@/lib/typography';

export type PreviewLocale = Extract<Locale, 'en' | 'zh-CN' | 'ar'>;
export type PreviewFontSize = 16 | 20;
export type PreviewScale = 100 | 120;

export type PreviewSelection = {
  themeId: string;
  fontSize: PreviewFontSize;
  scale: PreviewScale;
  locale: PreviewLocale;
};

export const PREVIEW_LOCALES: readonly PreviewLocale[] = ['zh-CN', 'en', 'ar'];
export const PREVIEW_FONT_SIZES: readonly PreviewFontSize[] = [16, 20];
export const PREVIEW_SCALES: readonly PreviewScale[] = [100, 120];
export const isPreviewLocale = (value: string | null | undefined): value is PreviewLocale => (
  value === 'zh-CN' || value === 'en' || value === 'ar'
);
export const parsePreviewFontSize = (value: string): PreviewFontSize => (value === '20' ? 20 : 16);
export const parsePreviewScale = (value: string): PreviewScale => (value === '120' ? 120 : 100);
export const DEFAULT_PREVIEW_SELECTION: PreviewSelection = {
  themeId: 'pialo-light',
  fontSize: 16,
  scale: 100,
  locale: 'zh-CN',
};

const generator = new CSSVariableGenerator();
const themeById = new Map(themes.map((theme) => [theme.metadata.id, theme]));

export const getPreviewTheme = (themeId: string): Theme => (
  themeById.get(themeId) ?? themeById.get(DEFAULT_PREVIEW_SELECTION.themeId) ?? themes[0]
);

export const getPreviewThemeLabel = (theme: Theme, variantLabel: string): string => (
  `${theme.metadata.name} · ${variantLabel}`
);

export const applyPreviewSelection = (selection: PreviewSelection): void => {
  const theme = getPreviewTheme(selection.themeId);
  const root = document.documentElement;
  generator.apply(theme);
  root.style.colorScheme = theme.metadata.variant;
  if (selection.fontSize === 16) root.style.removeProperty('--font-scale');
  else root.style.setProperty('--font-scale', fontScaleCss(selection.fontSize));
  if (selection.scale === 100) root.style.removeProperty('font-size');
  else root.style.fontSize = `${selection.scale}%`;
  root.lang = selection.locale;
  root.dir = getLocaleDirection(selection.locale);
};
