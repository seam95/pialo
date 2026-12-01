import { afterEach, describe, expect, test } from 'bun:test';

import {
  getSetAsideSettingsFilesVersion,
  publishSetAsideSettingsFiles,
  readSetAsideSettingsFiles,
  subscribeSetAsideSettingsFiles,
  takeSetAsideSettingsFiles,
} from './setAsideSettingsFiles';

afterEach(() => {
  takeSetAsideSettingsFiles();
});

describe('set-aside settings files', () => {
  test('reads only safe damaged file names from a settings response', () => {
    expect(readSetAsideSettingsFiles({
      setAsideSettingsFiles: ['settings.json.damaged-2026-05-06T07-08-09-000Z', 'preferences.json.damaged-2026-05-06T07-08-09-000Z'],
    })).toEqual(['settings.json.damaged-2026-05-06T07-08-09-000Z', 'preferences.json.damaged-2026-05-06T07-08-09-000Z']);

    expect(readSetAsideSettingsFiles({ setAsideSettingsFiles: ['../secret', '/etc/passwd', 'a/b.damaged-1', 'plain.json'] })).toEqual([]);
    expect(readSetAsideSettingsFiles({ setAsideSettingsFiles: 'settings.json.damaged-1' })).toEqual([]);
    expect(readSetAsideSettingsFiles(null)).toEqual([]);
    expect(readSetAsideSettingsFiles({ settings: {} })).toEqual([]);
  });

  test('queues published names once and notifies subscribers', () => {
    const notified: number[] = [];
    const unsubscribe = subscribeSetAsideSettingsFiles(() => notified.push(getSetAsideSettingsFilesVersion()));
    try {
      expect(getSetAsideSettingsFilesVersion()).toBe(0);
      publishSetAsideSettingsFiles(['settings.json.damaged-1', '../ignored']);
      publishSetAsideSettingsFiles([]);

      expect(getSetAsideSettingsFilesVersion()).toBe(1);
      expect(notified).toEqual([1]);
      expect(takeSetAsideSettingsFiles()).toEqual(['settings.json.damaged-1']);
      expect(takeSetAsideSettingsFiles()).toEqual([]);
    } finally {
      unsubscribe();
    }
  });

  test('stops notifying after unsubscribe', () => {
    let count = 0;
    const unsubscribe = subscribeSetAsideSettingsFiles(() => { count += 1; });
    unsubscribe();
    publishSetAsideSettingsFiles(['preferences.json.damaged-2']);
    expect(count).toBe(0);
  });
});
