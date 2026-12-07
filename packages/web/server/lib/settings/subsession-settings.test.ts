import { describe, expect, test } from 'vitest';

import { readSubsessionWaitsEnabled } from './subsession-settings.js';

describe('subsession settings', () => {
  test('defaults subsessionWaitsEnabled to true when unset and preserves explicit false', async () => {
    expect(await readSubsessionWaitsEnabled(async () => null)).toBe(true);
    expect(await readSubsessionWaitsEnabled(async () => ({}))).toBe(true);
    expect(await readSubsessionWaitsEnabled(async () => ({ subsessionWaitsEnabled: false }))).toBe(false);
    expect(await readSubsessionWaitsEnabled(async () => ({ subsessionWaitsEnabled: true }))).toBe(true);
    expect(await readSubsessionWaitsEnabled(async () => ({ subsessionWaitsEnabled: 'no' }))).toBe(true);
  });
});
