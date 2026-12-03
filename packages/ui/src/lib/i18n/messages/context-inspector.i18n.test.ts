import { describe, expect, test } from 'bun:test';

import { contextInspectorI18n } from './context-inspector.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

const placeholdersOf = (text: string): string[] =>
  [...text.matchAll(/\{[a-zA-Z]+\}/g)].map((match) => match[0]).sort();

describe('context inspector translations', () => {
  test('every locale has every key, translated and with its placeholders', () => {
    const english = Object.entries(contextInspectorI18n.en);
    expect(english.length).toBeGreaterThan(100);
    for (const locale of locales) {
      const dictionary = new Map<string, string>(Object.entries(contextInspectorI18n[locale]));
      expect([...dictionary.keys()].sort()).toEqual(english.map(([key]) => key).sort());
      for (const [key, englishText] of english) {
        const text = dictionary.get(key) ?? '';
        expect(`${locale} ${key}: ${text.trim().length > 0}`).toBe(`${locale} ${key}: true`);
        if (locale !== 'en' && /[A-Za-z]/.test(englishText.replace(/\{[a-zA-Z]+\}/g, ''))) {
          expect(`${locale} ${key}: ${text}`).not.toBe(`${locale} ${key}: ${englishText}`);
        }
        expect(placeholdersOf(text)).toEqual(placeholdersOf(englishText));
      }
    }
  });
});
