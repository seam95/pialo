import type { Theme } from '@/types/theme'
import { getReadableThemeColors } from '@/lib/theme/readableColors'

const CHART_SERIES = {
  dark: ['#60a5fa', '#2dd4bf', '#a78bfa', '#f472b6', '#a3e635'],
  light: ['#2563eb', '#0d9488', '#7c3aed', '#db2777', '#65a30d'],
} as const

const SERIES_COUNT = 6

export const chartSeriesColors = (theme: Theme): string[] => [theme.colors.primary.base, ...CHART_SERIES[theme.metadata.variant]]

export const seriesColor = (index: number) => `var(--tr-series-${(index % SERIES_COUNT) + 1})`

export const TILE_TONES = {
  dark: { '--tr-tile-tone': '3%', '--tr-tile-inset-tone': '4.5%', '--tr-tile-hover-tone': '5.5%' },
  light: { '--tr-tile-tone': '4%', '--tr-tile-inset-tone': '6%', '--tr-tile-hover-tone': '7%' },
} as const

export function kitVariables(theme: Theme) {
  const readable = getReadableThemeColors(theme)
  const { status } = theme.colors
  return {
    ...Object.fromEntries(chartSeriesColors(theme).map((color, index) => [`--tr-series-${index + 1}`, color])),
    '--tr-tone-success': status.success,
    '--tr-tone-warning': status.warning,
    '--tr-tone-error': status.error,
    '--tr-tone-info': status.info,
    '--tr-success-text': readable.tinted.success,
    '--tr-warning-text': readable.tinted.warning,
    '--tr-error-text': readable.tinted.error,
    '--tr-info-text': readable.tinted.info,
    ...TILE_TONES[theme.metadata.variant],
  }
}
