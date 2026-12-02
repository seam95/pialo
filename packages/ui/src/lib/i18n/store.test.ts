import { beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import { DEFAULT_LOCALE, LOCALE_STORAGE_KEY, type Locale } from './runtime';
import { resetI18nDictionaryCacheForTests, useI18nStore } from './store';

const withWindowStorage = async (run: () => Promise<void>) => {
  const dom = new Window({ url: 'http://localhost/' });
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: dom.localStorage });
  try {
    await run();
  } finally {
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
    else Reflect.deleteProperty(globalThis, 'window');
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    dom.happyDOM.close();
  }
};

const defaultDictionary = useI18nStore.getState().dictionary;

const resetStore = () => {
  resetI18nDictionaryCacheForTests();
  useI18nStore.setState({
    locale: DEFAULT_LOCALE,
    dictionary: defaultDictionary,
    loadingLocale: null,
  });
};

const waitForLocaleLoadToSettle = async (locale: Locale) => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (useI18nStore.getState().loadingLocale !== locale) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(`Timed out waiting for ${locale} dictionary load`);
};

describe('i18n store', () => {
  beforeEach(resetStore);

  test('retries loading the active locale when it is not cached', async () => {
    useI18nStore.setState({
      locale: 'es',
      dictionary: defaultDictionary,
      loadingLocale: null,
    });

    try {
      useI18nStore.getState().setLocale('es');

      expect(useI18nStore.getState().loadingLocale).toBe('es');
      await waitForLocaleLoadToSettle('es');
    } finally {
      resetStore();
    }
  });

  test('writes the saved preference only after the dictionary arrives', async () => {
    await withWindowStorage(async () => {
      localStorage.clear();
      expect(await useI18nStore.getState().setLocale('de')).toBe(true);
      expect(JSON.parse(localStorage.getItem(LOCALE_STORAGE_KEY) ?? '{}')).toEqual({ locale: 'de' });
      resetStore();
    });
  });

  test('keeps the active language and saved preference when the target dictionary fails', async () => {
    await withWindowStorage(async () => {
      localStorage.setItem(LOCALE_STORAGE_KEY, JSON.stringify({ locale: 'en' }));
      mock.module(new URL('./messages/ja.ts', import.meta.url).href, () => {
        throw new Error('offline');
      });
      const logged = spyOn(console, 'error').mockImplementation(() => {});
      try {
        const applied = await useI18nStore.getState().setLocale('ja');

        expect(applied).toBe(false);
        expect(useI18nStore.getState().locale).toBe(DEFAULT_LOCALE);
        expect(useI18nStore.getState().dictionary).toBe(defaultDictionary);
        expect(useI18nStore.getState().loadingLocale).toBeNull();
        expect(JSON.parse(localStorage.getItem(LOCALE_STORAGE_KEY) ?? '{}')).toEqual({ locale: 'en' });
      } finally {
        logged.mockRestore();
        mock.restore();
        localStorage.clear();
      }
    });
  });

  test('loads the french dictionary', async () => {
    try {
      useI18nStore.getState().setLocale('fr');

      expect(useI18nStore.getState().loadingLocale).toBe('fr');
      await waitForLocaleLoadToSettle('fr');
      expect(useI18nStore.getState().dictionary['common.language.french']).toBe('Français');
    } finally {
      resetStore();
    }
  });

  test('switching back to active cached locale cancels an in-flight load and clears loadingLocale', async () => {
    try {
      const pending = useI18nStore.getState().setLocale('zh-CN');
      expect(useI18nStore.getState().loadingLocale).toBe('zh-CN');

      const back = await useI18nStore.getState().setLocale(DEFAULT_LOCALE);
      expect(back).toBe(true);
      expect(useI18nStore.getState().locale).toBe(DEFAULT_LOCALE);
      expect(useI18nStore.getState().loadingLocale).toBeNull();

      expect(await pending).toBe(false);
      expect(useI18nStore.getState().locale).toBe(DEFAULT_LOCALE);
      expect(useI18nStore.getState().loadingLocale).toBeNull();
    } finally {
      resetStore();
    }
  });

  test('writes stored default locale when cancelling an initial non-default cold load', async () => {
    await withWindowStorage(async () => {
      localStorage.setItem(LOCALE_STORAGE_KEY, JSON.stringify({ locale: 'es' }));
      const pending = useI18nStore.getState().setLocale('es');
      expect(useI18nStore.getState().loadingLocale).toBe('es');

      expect(await useI18nStore.getState().setLocale(DEFAULT_LOCALE)).toBe(true);
      expect(JSON.parse(localStorage.getItem(LOCALE_STORAGE_KEY) ?? '{}')).toEqual({ locale: DEFAULT_LOCALE });
      expect(await pending).toBe(false);
    });
  });
});
