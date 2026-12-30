import type { Theme } from '@/types/theme';
import { withPrColors } from './prColors';
import { requireTheme } from '../definition';

import dracula_dark_Raw from './dracula-dark.json';
import dracula_light_Raw from './dracula-light.json';
import github_dark_Raw from './github-dark.json';
import github_light_Raw from './github-light.json';
import jetbrains_dark_Raw from './jetbrains-dark.json';
import jetbrains_light_Raw from './jetbrains-light.json';
import vercel_dark_Raw from './vercel-dark.json';
import vercel_light_Raw from './vercel-light.json';

export const presetThemes: Theme[] = [
  dracula_dark_Raw,
  dracula_light_Raw,
  github_dark_Raw,
  github_light_Raw,
  jetbrains_dark_Raw,
  jetbrains_light_Raw,
  vercel_dark_Raw,
  vercel_light_Raw,
].map((theme) => withPrColors(requireTheme(theme)));
