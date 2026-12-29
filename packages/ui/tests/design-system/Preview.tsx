import React from 'react';

import { DirectionProvider } from '@base-ui/react/direction-provider';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatMessage, type I18nKey, type I18nParams } from '@/lib/i18n';
import type { I18nDictionary } from '@/lib/i18n/store';
import { I18nContext } from '@/lib/i18n/react-context';
import { LOCALE_LABEL_KEYS, getLocaleDirection } from '@/lib/i18n/runtime';
import type { I18nContextValue } from '@/lib/i18n/react-context';
import { dict as arDictionary } from '@/lib/i18n/messages/ar';
import { dict as enDictionary } from '@/lib/i18n/messages/en';
import { dict as zhCnDictionary } from '@/lib/i18n/messages/zh-CN';
import { themes } from '@/lib/theme/themes';
import {
  DEFAULT_PREVIEW_SELECTION,
  PREVIEW_FONT_SIZES,
  PREVIEW_LOCALES,
  PREVIEW_SCALES,
  applyPreviewSelection,
  getPreviewThemeLabel,
  isPreviewLocale,
  parsePreviewFontSize,
  parsePreviewScale,
  type PreviewLocale,
  type PreviewSelection,
} from './preview-environment';

const DICTIONARIES = {
  'zh-CN': zhCnDictionary,
  en: enDictionary,
  ar: arDictionary,
} satisfies Record<PreviewLocale, I18nDictionary>;

const ThemeControls: React.FC<{
  selection: PreviewSelection;
  onChange: (patch: Partial<PreviewSelection>) => void;
  t: I18nContextValue['t'];
}> = ({ selection, onChange, t }) => (
  <>
    <div className="flex flex-col gap-1">
      <span className="typography-micro text-muted-foreground">{t('settings.pialo.visual.section.themes')}</span>
      <Select value={selection.themeId} onValueChange={(value) => onChange({ themeId: value })}>
        <SelectTrigger id="preview-control-theme" className="w-52" aria-label={t('settings.pialo.visual.section.themes')}>
          <SelectValue>
            {(value) => {
              const theme = themes.find((item) => item.metadata.id === value) ?? themes[0];
              return getPreviewThemeLabel(theme, t(theme.metadata.variant === 'dark'
                ? 'settings.pialo.visual.option.themeMode.dark'
                : 'settings.pialo.visual.option.themeMode.light'));
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectContent portalToBody>
          {themes.map((theme) => (
            <SelectItem key={theme.metadata.id} value={theme.metadata.id}>
              <span data-option-value={theme.metadata.id}>
                {getPreviewThemeLabel(theme, t(theme.metadata.variant === 'dark'
                  ? 'settings.pialo.visual.option.themeMode.dark'
                  : 'settings.pialo.visual.option.themeMode.light'))}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>

    <div className="flex flex-col gap-1">
      <span className="typography-micro text-muted-foreground">{t('settings.pialo.visual.field.uiFontSize')}</span>
      <Select
        value={String(selection.fontSize)}
        onValueChange={(value) => onChange({ fontSize: parsePreviewFontSize(value) })}
      >
        <SelectTrigger id="preview-control-font-size" className="w-32" aria-label={t('settings.pialo.visual.field.uiFontSize')}>
          <SelectValue>{(value) => `${value} px`}</SelectValue>
        </SelectTrigger>
        <SelectContent portalToBody>
          {PREVIEW_FONT_SIZES.map((size) => (
            <SelectItem key={size} value={String(size)}>
              <span data-option-value={String(size)}>{`${size} px`}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>

    <div className="flex flex-col gap-1">
      <span className="typography-micro text-muted-foreground">{t('settings.pialo.visual.field.interfaceFontSize')}</span>
      <Select
        value={String(selection.scale)}
        onValueChange={(value) => onChange({ scale: parsePreviewScale(value) })}
      >
        <SelectTrigger id="preview-control-ui-scale" className="w-28" aria-label={t('settings.pialo.visual.field.interfaceFontSize')}>
          <SelectValue>{(value) => `${value}%`}</SelectValue>
        </SelectTrigger>
        <SelectContent portalToBody>
          {PREVIEW_SCALES.map((scale) => (
            <SelectItem key={scale} value={String(scale)}>
              <span data-option-value={String(scale)}>{`${scale}%`}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>

    <div className="flex flex-col gap-1">
      <span className="typography-micro text-muted-foreground">{t('settings.appearance.language.label')}</span>
      <Select
        value={selection.locale}
        onValueChange={(value) => {
          if (isPreviewLocale(value)) onChange({ locale: value });
        }}
      >
        <SelectTrigger id="preview-control-locale" className="w-36" aria-label={t('settings.appearance.language.label')}>
          <SelectValue>{(value) => t(LOCALE_LABEL_KEYS[isPreviewLocale(value) ? value : selection.locale])}</SelectValue>
        </SelectTrigger>
        <SelectContent portalToBody>
          {PREVIEW_LOCALES.map((locale) => (
            <SelectItem key={locale} value={locale}>
              <span data-option-value={locale}>{t(LOCALE_LABEL_KEYS[locale])}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  </>
);

export const Preview: React.FC = () => {
  const [selection, setSelection] = React.useState<PreviewSelection>(DEFAULT_PREVIEW_SELECTION);
  const [resetVersion, setResetVersion] = React.useState(0);
  const dictionary = DICTIONARIES[selection.locale];
  const direction = getLocaleDirection(selection.locale);

  const t = React.useCallback((key: I18nKey, params?: I18nParams) => (
    formatMessage(dictionary, key, params)
  ), [dictionary]);

  const changeSelection = (patch: Partial<PreviewSelection>) => {
    const next = { ...selection, ...patch };
    applyPreviewSelection(next);
    setSelection(next);
  };

  const reset = () => {
    applyPreviewSelection(DEFAULT_PREVIEW_SELECTION);
    setSelection(DEFAULT_PREVIEW_SELECTION);
    setResetVersion((version) => version + 1);
  };

  const i18nValue: I18nContextValue = {
    locale: selection.locale,
    direction,
    locales: PREVIEW_LOCALES,
    setLocale: (locale) => {
      if (isPreviewLocale(locale)) changeSelection({ locale });
    },
    label: (locale) => t(LOCALE_LABEL_KEYS[locale]),
    t,
  };

  return (
    <I18nContext.Provider value={i18nValue}>
      <DirectionProvider direction={direction}>
        <div data-design-system-preview className="flex h-dvh flex-col bg-background text-foreground">
          <header data-preview-toolbar className="flex flex-wrap items-end gap-3 border-b border-edge-muted px-4 py-3">
            <h1 className="me-2 typography-ui-header font-semibold">Pialo</h1>
            <ThemeControls selection={selection} onChange={changeSelection} t={t} />
            <Button id="preview-control-reset" variant="outline" size="sm" onClick={reset}>
              {t('settings.common.actions.reset')}
            </Button>
          </header>
          <ScrollableOverlay className="p-4" outerClassName="min-h-0 flex-1">
            <div key={resetVersion} data-preview-content className="space-y-3">
              <h2 className="typography-settings-page-title text-foreground">Design system</h2>
              <p className="typography-meta text-muted-foreground">{t('settings.pialo.visual.section.themes')}</p>
            </div>
          </ScrollableOverlay>
        </div>
      </DirectionProvider>
    </I18nContext.Provider>
  );
};
