import { describe, expect, test } from 'bun:test';
import { isWorkStatusPanelMountable } from './useWorkStatusPlacement';

describe('isWorkStatusPanelMountable', () => {
  test('refuses a session that has not started', () => {
    expect(isWorkStatusPanelMountable({ isMobile: false, pinned: false, sessionStarted: false })).toBe(false);
  });

  test('allows a started session column on the desktop', () => {
    expect(isWorkStatusPanelMountable({ isMobile: false, pinned: false, sessionStarted: true })).toBe(true);
  });

  test('keeps the phone and pinned columns out', () => {
    expect(isWorkStatusPanelMountable({ isMobile: true, pinned: false, sessionStarted: true })).toBe(false);
    expect(isWorkStatusPanelMountable({ isMobile: false, pinned: true, sessionStarted: true })).toBe(false);
  });
});
