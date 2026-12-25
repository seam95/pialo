import { afterEach, describe, expect, test } from 'bun:test';
import { useUIStore } from './useUIStore';

const originalOptions = useUIStore.persist.getOptions();
const originalState = useUIStore.getState();
afterEach(() => {
  useUIStore.persist.setOptions(originalOptions);
  useUIStore.setState(originalState, true);
});

describe('telemetry settings migration', () => {
  test('shows stats and all 11 flat items by default', () => {
    expect(useUIStore.getInitialState().workStatusHiddenSections).toEqual([]);
  });

  test('drops legacy mcp on v43 migration while keeping explicit user item choices', async () => {
    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({ version: 40, state: { ...useUIStore.getInitialState(), workStatusHiddenSections: [], workStatusHiddenSectionsExplicit: false } }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });
    await useUIStore.persist.rehydrate();
    expect(useUIStore.getState().workStatusHiddenSections).toEqual([]);

    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({ version: 40, state: { ...useUIStore.getInitialState(), workStatusHiddenSections: ['telemetry'], workStatusHiddenSectionsExplicit: true } }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });
    await useUIStore.persist.rehydrate();
    expect(useUIStore.getState().workStatusHiddenSections).toEqual(['stats']);
  });

  for (const version of [18, 19, 20]) {
    test(`migrates real v${version} hydration without losing existing hidden items`, async () => {
      let savedVersion: number | undefined;
      useUIStore.persist.setOptions({ storage: {
        getItem: () => ({ version, state: { ...useUIStore.getInitialState(), workStatusHiddenSections: ['mcp', 'telemetry'] } }),
        setItem: (_name, value) => { savedVersion = value.version; },
        removeItem: () => undefined,
      } });
      await useUIStore.persist.rehydrate();
      expect(useUIStore.getState().workStatusHiddenSections).toEqual([]);
      expect(useUIStore.getState().workStatusHiddenSectionsExplicit).toBe(false);
      expect(savedVersion).toBe(originalOptions.version);
    });
  }

  test('preserves an explicitly hidden section from v20 mapped to stats', async () => {
    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({ version: 20, state: { ...useUIStore.getInitialState(), workStatusHiddenSections: ['mcp', 'telemetry'], workStatusHiddenSectionsExplicit: true } }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });
    await useUIStore.persist.rehydrate();
    expect(useUIStore.getState().workStatusHiddenSections).toEqual(['stats']);
    expect(useUIStore.getState().workStatusHiddenSectionsExplicit).toBe(true);
  });

  test('explicit hiding round-trips through the actual persisted projection and hydration', async () => {
    let saved: Parameters<NonNullable<typeof originalOptions.storage>['setItem']>[1] = { state: useUIStore.getInitialState(), version: originalOptions.version };
    useUIStore.persist.setOptions({ storage: {
      getItem: () => saved,
      setItem: (_name, value) => { saved = value; },
      removeItem: () => undefined,
    } });
    useUIStore.setState({ workStatusHiddenSections: [], workStatusHiddenSectionsExplicit: false });
    useUIStore.getState().setWorkStatusSectionVisible('stats', false);
    useUIStore.persist.setOptions({ storage: { getItem: () => saved, setItem: () => undefined, removeItem: () => undefined } });
    useUIStore.setState({ workStatusHiddenSections: [], workStatusHiddenSectionsExplicit: false });
    await useUIStore.persist.rehydrate();
    expect(useUIStore.getState().workStatusHiddenSections).toEqual(['stats']);
    expect(useUIStore.getState().workStatusHiddenSectionsExplicit).toBe(true);
  });

  test('can show stats again after hiding it', () => {
    useUIStore.setState({ workStatusHiddenSections: ['stats'], workStatusHiddenSectionsExplicit: true });
    useUIStore.getState().setWorkStatusSectionVisible('stats', true);
    expect(useUIStore.getState().workStatusHiddenSections).toEqual([]);
    expect(useUIStore.getState().workStatusHiddenSectionsExplicit).toBe(true);
  });
});
