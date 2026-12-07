import { describe, expect, test } from 'bun:test';
import { getDefaultTheme } from '@/lib/theme/themes';
import { chartSeriesColors, KIT_SHARED_CSS, kitVariables, seriesColor } from './visualKit';

const theme = getDefaultTheme(false);

describe('visual kit variables', () => {
    test('a theme yields six series colors, starting with its primary', () => {
        const colors = chartSeriesColors(theme);
        expect(colors).toHaveLength(6);
        expect(colors[0]).toBe(theme.colors.primary.base);
        expect(new Set(colors).size).toBe(6);
    });

    test('the series variables cycle every six series', () => {
        expect(seriesColor(0)).toBe('var(--tr-series-1)');
        expect(seriesColor(5)).toBe('var(--tr-series-6)');
        expect(seriesColor(6)).toBe('var(--tr-series-1)');
    });

    test('the kit publishes the series, status tones and tile tones the shell reads', () => {
        const entries = new Map(Object.entries(kitVariables(theme)));
        const variable = (name: string) => entries.get(name);
        for (const name of ['--tr-series-1', '--tr-series-6', '--tr-tone-success', '--tr-success-text', '--tr-tile-tone']) {
            expect(variable(name)).toBeTruthy();
        }
        expect(variable('--tr-series-1')).toBe(theme.colors.primary.base);
        expect(variable('--tr-tone-error')).toBe(theme.colors.status.error);
    });

    test('every kit rule stays inside the pialo layer', () => {
        expect(KIT_SHARED_CSS).toContain('.tr-box');
        expect(KIT_SHARED_CSS).not.toContain('@layer');
    });
});
