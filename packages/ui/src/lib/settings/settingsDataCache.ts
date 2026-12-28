import React from 'react';
import { getRuntimeKey } from '@/lib/runtime-switch';

export interface SettingsDataCache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
  delete(key: string): void;
  clear(): void;
}

export function createSettingsDataCache(): SettingsDataCache {
  const entries = new Map<string, unknown>();
  const scopedKey = (key: string): string => `${getRuntimeKey()}\0${key}`;

  return {
    get<T>(key: string): T | undefined {
      return entries.get(scopedKey(key)) as T | undefined;
    },
    set<T>(key: string, value: T): void {
      entries.set(scopedKey(key), value);
    },
    delete(key: string): void {
      entries.delete(scopedKey(key));
    },
    clear(): void {
      entries.clear();
    },
  };
}

export const SettingsDataCacheContext = React.createContext<SettingsDataCache | null>(null);

export function useSettingsDataCache(): SettingsDataCache | null {
  return React.useContext(SettingsDataCacheContext);
}
