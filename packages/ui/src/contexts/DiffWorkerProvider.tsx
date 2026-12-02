import React, { useEffect, useSyncExternalStore } from 'react';
import type { HighlighterTypes, SupportedLanguages } from '@pierre/diffs';
import type { WorkerPoolManager } from '@pierre/diffs/worker';

import { useOptionalThemeSystem } from './useThemeSystem';
import { getDefaultTheme } from '@/lib/theme/themes';
import type { Theme } from '@/types/theme';

const PRELOAD_LANGS: SupportedLanguages[] = [
  'typescript',
  'javascript',
  'tsx',
  'jsx',
  'json',
  'markdown',
];

interface DiffWorkerProviderProps {
  children: React.ReactNode;
}

type WorkerPoolStyle = 'unified' | 'split';

const MAIN_THREAD_MAX_CHARACTERS = 64 * 1024;

const WORKER_POOL_CONFIG: Record<WorkerPoolStyle, { poolSize: number; totalASTLRUCacheSize: number; lineDiffType: 'none' | 'word-line' }> = {
  unified: {
    poolSize: 1,
    totalASTLRUCacheSize: 24,
    lineDiffType: 'none',
  },
  split: {
    poolSize: 2,
    totalASTLRUCacheSize: 56,
    lineDiffType: 'word-line',
  },
};

type PoolModules = {
  WorkerPoolManager: typeof WorkerPoolManager;
  workerFactory: () => Worker;
  ensurePierreThemeRegistered: (theme: Theme) => string;
  highlighter: HighlighterTypes;
};

let poolModulesPromise: Promise<PoolModules> | null = null;

const loadPoolModules = (): Promise<PoolModules> => {
  poolModulesPromise ??= retryablePoolModules();
  return poolModulesPromise;
};

const retryablePoolModules = (): Promise<PoolModules> => (
  Promise.all([
    import('@pierre/diffs/worker'),
    import('@/lib/diff/workerFactory').then(({ workerFactory }) => workerFactory),
    import('@/lib/shiki/appThemeRegistry'),
    import('@/lib/shiki/diffsHighlighter'),
  ]).then(([workerModule, workerFactory, themeRegistryModule, highlighterModule]) => ({
    WorkerPoolManager: workerModule.WorkerPoolManager,
    workerFactory,
    ensurePierreThemeRegistered: themeRegistryModule.ensurePierreThemeRegistered,
    highlighter: highlighterModule.DIFFS_HIGHLIGHTER,
  })).catch((error: Error) => {
    poolModulesPromise = null;
    throw error;
  })
);

const pools: Partial<Record<WorkerPoolStyle, WorkerPoolManager>> = {};
const poolsRequested = new Set<WorkerPoolStyle>();
const poolListeners = new Set<() => void>();

let currentRenderTheme: { light: string; dark: string } = {
  light: 'pierre-light',
  dark: 'pierre-dark',
};

const notifyPoolListeners = () => {
  for (const listener of poolListeners) listener();
};

const reportDiffWorkerFailure = (style: WorkerPoolStyle, error: Error): void => {
  console.warn(`Diff worker pool (${style}) is unavailable:`, error);
};

const createPoolWorkerFactory = (factory: () => Worker, size: number) => {
  let available: Worker[] = [];
  return () => {
    const prepared = available.pop();
    if (prepared) return prepared;

    const first = factory();
    try {
      for (let count = 1; count < size; count += 1) available.push(factory());
      return first;
    } catch (error) {
      first.terminate();
      for (const worker of available) worker.terminate();
      available = [];
      throw error;
    }
  };
};

const applyRenderOptions = (style: WorkerPoolStyle, pool: WorkerPoolManager) => {
  void pool.setRenderOptions({
    theme: currentRenderTheme,
    lineDiffType: WORKER_POOL_CONFIG[style].lineDiffType,
  }).catch((error: Error) => reportDiffWorkerFailure(style, error));
};

const ensurePool = (style: WorkerPoolStyle): void => {
  if (typeof window === 'undefined' || poolsRequested.has(style)) return;
  poolsRequested.add(style);
  void loadPoolModules().then((modules) => {
    if (pools[style]) return;
    const config = WORKER_POOL_CONFIG[style];
    const pool = new modules.WorkerPoolManager(
      {
        workerFactory: createPoolWorkerFactory(modules.workerFactory, config.poolSize),
        poolSize: config.poolSize,
        totalASTLRUCacheSize: config.totalASTLRUCacheSize,
        mainThreadMaxCharacters: MAIN_THREAD_MAX_CHARACTERS,
      },
      {
        theme: {
          light: 'pierre-light',
          dark: 'pierre-dark',
        },
        langs: PRELOAD_LANGS,
        lineDiffType: config.lineDiffType,
        preferredHighlighter: modules.highlighter,
      }
    );
    void pool.initialize().catch((error: Error) => reportDiffWorkerFailure(style, error));
    pools[style] = pool;
    applyRenderOptions(style, pool);
    notifyPoolListeners();
  }).catch((error: Error) => {
    poolsRequested.delete(style);
    reportDiffWorkerFailure(style, error);
  });
};

const subscribeToPools = (listener: () => void): (() => void) => {
  poolListeners.add(listener);
  return () => poolListeners.delete(listener);
};

const setRenderTheme = (renderTheme: { light: string; dark: string }) => {
  if (currentRenderTheme.light === renderTheme.light && currentRenderTheme.dark === renderTheme.dark) {
    return;
  }
  currentRenderTheme = renderTheme;
  // SAFETY: pools is keyed only by WorkerPoolStyle.
  for (const style of Object.keys(pools) as WorkerPoolStyle[]) {
    const pool = pools[style];
    if (pool) applyRenderOptions(style, pool);
  }
};

// oxlint-disable-next-line react/only-export-components
export const settleOptionalWarmup = (task: Promise<unknown>, message: string): Promise<void> => (
  task.then(() => undefined, (error: Error) => {
    console.warn(message, error);
  })
);

// oxlint-disable-next-line react/only-export-components
export const warmDiffWorkerRuntime = (): void => {
  void settleOptionalWarmup(
    import('@/components/chat/markdown/highlightsEngine').then(({ loadHighlights }) => loadHighlights()),
    'Chat highlights are unavailable:',
  );
};

export const DiffWorkerProvider: React.FC<DiffWorkerProviderProps> = ({ children }) => {
  const themeSystem = useOptionalThemeSystem();

  const fallbackLight = getDefaultTheme(false);
  const fallbackDark = getDefaultTheme(true);

  const lightThemeId = themeSystem?.lightThemeId ?? fallbackLight.metadata.id;
  const darkThemeId = themeSystem?.darkThemeId ?? fallbackDark.metadata.id;

  const lightTheme =
    themeSystem?.availableThemes.find((theme) => theme.metadata.id === lightThemeId) ??
    fallbackLight;
  const darkTheme =
    themeSystem?.availableThemes.find((theme) => theme.metadata.id === darkThemeId) ??
    fallbackDark;

  useEffect(() => {
    let cancelled = false;
    void loadPoolModules().then((modules) => {
      if (cancelled) return;
      setRenderTheme({
        light: modules.ensurePierreThemeRegistered(lightTheme),
        dark: modules.ensurePierreThemeRegistered(darkTheme),
      });
    }).catch((error: Error) => console.warn('Diff worker themes are unavailable:', error));
    return () => {
      cancelled = true;
    };
  }, [darkTheme, lightTheme]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(warmDiffWorkerRuntime, { timeout: 5000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timeout = window.setTimeout(warmDiffWorkerRuntime, 2000);
    return () => window.clearTimeout(timeout);
  }, []);

  return <>{children}</>;
};

// oxlint-disable-next-line react/only-export-components
export const terminateWorkerPoolsForTests = async (): Promise<void> => {
  if (poolModulesPromise) await poolModulesPromise.catch(() => undefined);
  for (const style of Object.keys(pools) as WorkerPoolStyle[]) {
    pools[style]?.terminate();
    delete pools[style];
  }
  poolsRequested.clear();
  notifyPoolListeners();
};

// oxlint-disable-next-line react/only-export-components
export const useWorkerPool = (style: WorkerPoolStyle = 'unified'): WorkerPoolManager | undefined => {
  const pool = useSyncExternalStore(
    subscribeToPools,
    () => pools[style],
    () => undefined,
  );
  useEffect(() => {
    ensurePool('unified');
    ensurePool(style);
  }, [style]);
  return pool;
};
