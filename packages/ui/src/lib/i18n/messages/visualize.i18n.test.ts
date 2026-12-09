import { describe, expect, test } from 'bun:test';

import { visualizeI18n } from './visualize.i18n';

const englishKeys = Object.keys(visualizeI18n.en).sort();
const locales = Object.entries(visualizeI18n);

const textOf = (dictionary: Record<string, string>, key: string): string => dictionary[key] ?? '';

describe('visualize translations', () => {
  test('every locale carries the same keys as English', () => {
    for (const [locale, dictionary] of locales) {
      expect(`${locale}: ${Object.keys(dictionary).sort().join(',')}`).toBe(`${locale}: ${englishKeys.join(',')}`);
    }
  });

  test('the counted phrases keep a singular variant without the count', () => {
    for (const [locale, dictionary] of locales) {
      expect(`${locale}: ${textOf(dictionary, 'chat.visualize.hiddenImages.one')}`).not.toBe(`${locale}: `);
      expect(textOf(dictionary, 'chat.visualize.hiddenImages.one')).not.toContain('{count}');
      expect(textOf(dictionary, 'chat.visualize.tweak.appliedSummary.one')).toContain('{title}');
    }
  });

  test('the tweak confirmation title is translated', () => {
    for (const [locale, dictionary] of locales) {
      expect(`${locale}: ${textOf(dictionary, 'chat.visualize.tweak.confirmTitle')}`).toContain('{title}');
    }
  });
});
