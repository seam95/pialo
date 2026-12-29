import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { registerRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import type { RuntimeAPIs, SettingsPayload } from '@/lib/api/types';
import { getSettingsSaveState, subscribeToSettingsSaveState } from '@/lib/persistence';
import { switchRuntimeEndpoint } from '@/lib/runtime-switch';
import { toast } from '@/components/ui';
import { useConfigStore } from '@/stores/useConfigStore';
import { getSafeStorage } from '@/stores/utils/safeStorage';

let runtimeSeq = 0;
const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

const nextRuntime = () => {
  runtimeSeq += 1;
  switchRuntimeEndpoint({
    apiBaseUrl: `https://voice-test-${runtimeSeq}.example`,
    runtimeKey: `voice-test-${runtimeSeq}`,
  });
};

const ensureWindow = () => {
  if (globalThis.window) return;
  const noop = () => undefined;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      location: { origin: 'http://localhost', pathname: '/' },
      addEventListener: noop,
      removeEventListener: noop,
      dispatchEvent: () => true,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    },
  });
};

const waitForSaveSettle = (target: 'idle' | 'error'): Promise<void> =>
  new Promise((resolve) => {
    const unsubscribe = subscribeToSettingsSaveState(() => {
      if (getSettingsSaveState() !== target) return;
      unsubscribe();
      resolve();
    });
  });

const registerSave = (save: (changes: Partial<SettingsPayload>) => Promise<SettingsPayload>) => {
  const settingsOnly: Pick<RuntimeAPIs, 'settings'> = {
    settings: {
      load: async () => ({ settings: {}, source: 'web' }),
      save,
    },
  };
  // SAFETY: voice settings persistence only invokes runtimeAPIs.settings; no other API namespace is accessed here.
  registerRuntimeAPIs(settingsOnly as RuntimeAPIs);
};

describe('voice settings persistence', () => {
  beforeEach(() => {
    ensureWindow();
    nextRuntime();
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: async () => new Response(null, { status: 503 }),
    });
    const storage = getSafeStorage();
    storage.removeItem('pialo.dictationEnabled');
    storage.removeItem('pialo.sttLanguage');
    useConfigStore.setState({ dictationEnabled: true, sttLanguage: '' });
  });

  afterEach(() => {
    if (originalFetch) Object.defineProperty(globalThis, 'fetch', originalFetch);
    else Reflect.deleteProperty(globalThis, 'fetch');
  });

  afterAll(() => {
    registerRuntimeAPIs(null);
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });

  test('rolls back store and storage and shows a toast when saving fails', async () => {
    let markToasted!: () => void;
    const toasted = new Promise<void>((resolve) => {
      markToasted = resolve;
    });
    const toastError = spyOn(toast, 'error').mockImplementation(() => {
      markToasted();
      return 'voice-toast';
    });
    registerSave(async () => {
      throw new Error('offline');
    });

    try {
      useConfigStore.getState().setSttLanguage('zh');
      expect(useConfigStore.getState().sttLanguage).toBe('zh');
      expect(getSafeStorage().getItem('pialo.sttLanguage')).toBe('zh');

      await toasted;

      expect(useConfigStore.getState().sttLanguage).toBe('');
      expect(getSafeStorage().getItem('pialo.sttLanguage')).toBeNull();
      expect(toastError).toHaveBeenCalledTimes(1);
    } finally {
      toastError.mockRestore();
    }
  });

  test('keeps the new value and skips the toast when saving succeeds', async () => {
    const toastError = spyOn(toast, 'error').mockImplementation(() => 'voice-toast');
    const settled = waitForSaveSettle('idle');
    // SAFETY: test echo mirrors the validated Partial<SettingsPayload> sent by updateDesktopSettings.
    registerSave(async (changes) => ({ ...changes }) as SettingsPayload);

    try {
      useConfigStore.getState().setDictationEnabled(false);
      await settled;
      await Promise.resolve();
      await Promise.resolve();

      expect(useConfigStore.getState().dictationEnabled).toBe(false);
      expect(getSafeStorage().getItem('pialo.dictationEnabled')).toBe('false');
      expect(toastError).not.toHaveBeenCalled();
    } finally {
      toastError.mockRestore();
    }
  });

  test('does not roll back a newer change when an earlier save fails', async () => {
    const toastError = spyOn(toast, 'error').mockImplementation(() => 'voice-toast');
    let rejectFirst!: (error: Error) => void;
    let firstStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    let calls = 0;
    let secondSettled!: Promise<void>;
    registerSave((changes) => {
      calls += 1;
      if (calls === 1) {
        firstStarted();
        return new Promise<SettingsPayload>((_, reject) => {
          rejectFirst = reject;
        });
      }
      // SAFETY: test echo mirrors the validated Partial<SettingsPayload> sent by updateDesktopSettings.
      return Promise.resolve({ ...changes } as SettingsPayload);
    });

    try {
      useConfigStore.getState().setSttLanguage('fr');
      await started;
      secondSettled = waitForSaveSettle('idle');
      useConfigStore.getState().setSttLanguage('de');
      rejectFirst(new Error('first failed'));
      await secondSettled;
      await Promise.resolve();
      await Promise.resolve();

      expect(useConfigStore.getState().sttLanguage).toBe('de');
      expect(getSafeStorage().getItem('pialo.sttLanguage')).toBe('de');
      expect(toastError).not.toHaveBeenCalled();
    } finally {
      toastError.mockRestore();
    }
  });
});
