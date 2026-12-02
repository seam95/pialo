import { describe, expect, test } from 'bun:test';

import { sessionContextBreakdownI18n } from './session-context-breakdown.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

const KEYS = Object.keys(sessionContextBreakdownI18n.en);

const LITERAL_ALLOWED_KEYS = new Map<string, ReadonlySet<string>>([
  ['chat.workStatus.context.exposureCodemode', new Set(locales)],
  ['chat.workStatus.context.exposureDirect', new Set(['fr', 'nl'])],
  ['chat.workStatus.context.category.messages', new Set(['fr'])],
  ['chat.workStatus.context.scopeGlobal', new Set(['de', 'fr', 'es', 'pt-BR'])],
  ['chat.workStatus.context.scopeProject', new Set(['nl'])],
  ['chat.workStatus.context.category.skills', new Set(['de', 'nl'])],
  ['chat.workStatus.context.mcpToolCountSingle', new Set(['nl'])],
  ['chat.workStatus.context.mcpToolCountPlural', new Set(['nl'])],
]);

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe('session context breakdown translations', () => {
  test('every locale has the exact key set with matching placeholders and real translations', () => {
    const english = new Map<string, string>(Object.entries(sessionContextBreakdownI18n.en));
    for (const locale of locales) {
      const dictionary = new Map<string, string>(Object.entries(sessionContextBreakdownI18n[locale]));
      expect(`${locale}: ${[...dictionary.keys()].sort().join(',')}`).toBe(`${locale}: ${[...KEYS].sort().join(',')}`);
      for (const key of KEYS) {
        const text = dictionary.get(key) ?? '';
        expect(`${locale} ${key}: ${text.trim().length > 0}`).toBe(`${locale} ${key}: true`);
        if (locale !== 'en' && !LITERAL_ALLOWED_KEYS.get(key)?.has(locale)) {
          expect(`${locale} ${key}: ${text}`).not.toBe(`${locale} ${key}: ${english.get(key)}`);
        }
        expect(`${locale} ${key}: ${placeholders(text).join(',')}`).toBe(
          `${locale} ${key}: ${placeholders(english.get(key) ?? '').join(',')}`,
        );
      }
    }
  });
});
