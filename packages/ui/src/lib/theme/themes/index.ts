import type { Theme } from '@/types/theme';
import { normalizeThemeId } from '@pialo/contracts';
import { presetThemes } from './presets';
import { withPrColors } from './prColors';
import { requireTheme } from '../definition';
import pialoLightRaw from './pialo-light.json';
import pialoDarkRaw from './pialo-dark.json';

const pialoLightTheme = withPrColors(requireTheme(pialoLightRaw));
const pialoDarkTheme = withPrColors(requireTheme(pialoDarkRaw));

export const DEFAULT_LIGHT_THEME_ID = 'pialo-light' as const;
export const DEFAULT_DARK_THEME_ID = 'pialo-dark' as const;

export const themes: Theme[] = [
  pialoLightTheme,
  pialoDarkTheme,
  ...presetThemes,
];

export function getThemeById(id: string): Theme | undefined {
  const normalizedId = normalizeThemeId(id);
  return themes.find(theme => theme.metadata.id === normalizedId);
}

export function getDefaultTheme(prefersDark: boolean): Theme {
  const variant: Theme['metadata']['variant'] = prefersDark ? 'dark' : 'light';

  const defaultId = prefersDark ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID;
  const defaultTheme = getThemeById(defaultId);
  if (defaultTheme && defaultTheme.metadata.variant === variant) {
    return defaultTheme;
  }

  return themes.find((theme) => theme.metadata.variant === variant) ?? themes[0] ?? pialoLightTheme;
}
