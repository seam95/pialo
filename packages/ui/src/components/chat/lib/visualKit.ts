import type { Theme } from '@/types/theme'
import { getReadableThemeColors } from '@/lib/theme/readableColors'

const CHART_SERIES = {
  dark: ['#7b9ec9', '#c4ab88', '#4a9496', '#a597ba', '#d18878', '#75a398'],
  light: ['#49658a', '#8f7a5e', '#3e8583', '#756a85', '#a65d4f', '#52736b'],
} as const

const SERIES_COUNT = 6

export const chartSeriesColors = (theme: Theme): string[] => {
  const primary = theme.colors.primary.base
  const primaryLower = primary.toLowerCase()
  const rest = CHART_SERIES[theme.metadata.variant].filter((color) => color.toLowerCase() !== primaryLower)
  return [primary, ...rest.slice(0, SERIES_COUNT - 1)]
}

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
