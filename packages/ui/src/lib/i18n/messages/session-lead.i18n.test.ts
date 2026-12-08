import { describe, expect, test } from 'bun:test';

import { sessionLeadI18n } from './session-lead.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

describe('session lead translations', () => {
  test('every locale has every key, translated and with its placeholders', () => {
    const english = Object.entries(sessionLeadI18n.en);
    expect(english.length).toBeGreaterThan(0);
    for (const locale of locales) {
      const dictionary = new Map<string, string>(Object.entries(sessionLeadI18n[locale]));
      expect([...dictionary.keys()].sort()).toEqual(english.map(([key]) => key).sort());
      for (const [key, englishText] of english) {
        const text = dictionary.get(key) ?? '';
        expect(text.trim()).toBeTruthy();
        if (locale !== 'en') {
          expect(`${locale} ${key}: ${text}`).not.toBe(`${locale} ${key}: ${englishText}`);
        }
        for (const placeholder of englishText.match(/\{count\}/g) ?? []) {
          expect(`${locale} ${key}: ${text}`).toContain(placeholder);
        }
      }
    }
  });
});
