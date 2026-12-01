const listeners = new Set<() => void>();
let pending: string[] = [];
let version = 0;

const isSafeDamagedFileName = (value: unknown): value is string => (
  typeof value === 'string'
  && value.length <= 300
  && !value.includes('..')
  && !value.includes('/')
  && !value.includes('\\')
  && /^[A-Za-z0-9._-]+\.damaged-[A-Za-z0-9._-]+$/.test(value)
);

const isRecord = (value: unknown): value is { setAsideSettingsFiles?: unknown } => (
  value !== null && typeof value === 'object'
);

export const readSetAsideSettingsFiles = (payload: unknown): string[] => {
  if (!isRecord(payload)) return [];
  const raw = payload.setAsideSettingsFiles;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isSafeDamagedFileName);
};

const emit = () => {
  for (const listener of listeners) listener();
};

export const publishSetAsideSettingsFiles = (names: string[]): void => {
  const valid = names.filter(isSafeDamagedFileName);
  if (valid.length === 0) return;
  pending = [...pending, ...valid];
  version += 1;
  emit();
};

export const takeSetAsideSettingsFiles = (): string[] => {
  const next = pending;
  pending = [];
  return next;
};

export const subscribeSetAsideSettingsFiles = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getSetAsideSettingsFilesVersion = (): number => version;
