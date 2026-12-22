import type { ContextPanelMode } from '@/stores/useUIStore';

type DefaultComponent<T> = { default: T };
type DiffComponent = typeof import('@/components/views/DiffView').DiffView;
type FilesComponent = typeof import('@/components/views/FilesView').FilesView;

let diffPromise: Promise<DefaultComponent<DiffComponent>> | null = null;
let filesPromise: Promise<DefaultComponent<FilesComponent>> | null = null;

export const loadDiffView = (): Promise<DefaultComponent<DiffComponent>> => {
  diffPromise ??= import('@/components/views/DiffView').then((m) => ({ default: m.DiffView }));
  return diffPromise;
};

export const loadFilesView = (): Promise<DefaultComponent<FilesComponent>> => {
  filesPromise ??= import('@/components/views/FilesView').then((m) => ({ default: m.FilesView }));
  return filesPromise;
};

export const preloadContextSurface = (mode: ContextPanelMode): void => {
  if (mode === 'diff') void loadDiffView();
  else if (mode === 'file') void loadFilesView();
};
