import { describe, expect, test } from 'bun:test';

import { planModeI18n } from './plan-mode.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

const sameAsEnglish = new Set([
  'settings.plugins.planMode.directory.placeholder',
  'chat.planMode.label',
  'files.plan.bar.title',
  'settings.plugins.planMode.title',
]);

describe('plan mode translations', () => {
  test('every locale has every key, translated and with matching placeholders', () => {
    const english = Object.entries(planModeI18n.en);
    expect(english.length).toBeGreaterThan(0);
    for (const locale of locales) {
      const dictionary = new Map<string, string>(Object.entries(planModeI18n[locale]));
      expect([...dictionary.keys()].sort()).toEqual(english.map(([key]) => key).sort());
      for (const [key, englishText] of english) {
        const text = dictionary.get(key) ?? '';
        expect(text.trim()).toBeTruthy();
        if (locale !== 'en' && !sameAsEnglish.has(key)) {
          expect(`${locale} ${key}: ${text}`).not.toBe(`${locale} ${key}: ${englishText}`);
        }
        for (const placeholder of englishText.match(/\{(?:count|error)\}/g) ?? []) {
          expect(`${locale} ${key}: ${text}`).toContain(placeholder);
        }
      }
    }
  });
});
