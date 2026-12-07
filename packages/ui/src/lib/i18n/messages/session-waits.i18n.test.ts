import { describe, expect, test } from 'bun:test';

import { sessionWaitsI18n } from './session-waits.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

// Terms that read the same in another language are exempt from the "must differ" check.
const sameAsEnglish = new Set(['chat.sessionWaits.source.script', 'chat.sessionWaits.source.timer']);

describe('session waits translations', () => {
  test('every locale has every key, translated and with its placeholders', () => {
    const english = Object.entries(sessionWaitsI18n.en);
    expect(english.length).toBeGreaterThan(0);
    for (const locale of locales) {
      const dictionary = new Map<string, string>(Object.entries(sessionWaitsI18n[locale]));
      expect([...dictionary.keys()].sort()).toEqual(english.map(([key]) => key).sort());
      for (const [key, englishText] of english) {
        const text = dictionary.get(key) ?? '';
        expect(text.trim()).toBeTruthy();
        if (locale !== 'en' && !sameAsEnglish.has(key)) {
          expect(`${locale} ${key}: ${text}`).not.toBe(`${locale} ${key}: ${englishText}`);
        }
        for (const placeholder of englishText.match(/\{(?:count|minutes|label)\}/g) ?? []) {
          expect(`${locale} ${key}: ${text}`).toContain(placeholder);
        }
      }
    }
  });
});
