// The tray submenu drops "Allow always" for a permission that carries no save
// patterns (#4698). The tray rebuilds its menu only when `trayMenuKey` changes,
// so the flag has to be part of that signature too, or a snapshot whose only
// delta is `canSave` leaves the previous submenu on screen.
import { describe, expect, test } from 'bun:test';

import { buildTrayMenuTemplate, trayMenuKey } from './tray-menu.mjs';

const permission = (id, canSave) => ({
  kind: 'permission', id, sessionId: 's1', sessionTitle: 'Session',
  label: `bash: ${id}`, directory: '/repo', canSave,
});

const snapshotWith = (...approvals) => ({ instanceName: 'Pialo', sessions: [], approvals });

const submenuLabels = (snapshot, id) => buildTrayMenuTemplate(snapshot, { onAction: () => {}, statusIcons: {} })
  .filter((row) => Array.isArray(row.submenu) && String(row.label).includes(id))
  .flatMap((row) => row.submenu.filter((item) => item.label).map((item) => item.label));

describe('tray approval submenu', () => {
  test('offers "Allow always" only when the request can be remembered', () => {
    const snapshot = snapshotWith(permission('savable', true), permission('one-off', false));

    expect(submenuLabels(snapshot, 'savable')).toEqual(['Allow once', 'Allow always', 'Deny', 'Open in app']);
    expect(submenuLabels(snapshot, 'one-off')).toEqual(['Allow once', 'Deny', 'Open in app']);
  });

  test('the menu key changes when canSave is the only change, so the submenu never goes stale', () => {
    const savable = trayMenuKey(snapshotWith(permission('p1', true)));
    const oneOff = trayMenuKey(snapshotWith(permission('p1', false)));

    expect(oneOff).not.toBe(savable);
    expect(trayMenuKey(snapshotWith(permission('p1', false)))).toBe(oneOff);
  });

  test('localizes keep-running quit labels across locales and updates menu key on locale or flag changes', () => {
    const labelsFor = (locale, keepServerRunning) => buildTrayMenuTemplate(
      { instanceName: 'Pialo', sessions: [], approvals: [], keepServerRunning, locale },
      { onAction: () => {}, statusIcons: {} },
    ).filter((item) => item.label).map((item) => item.label);

    expect(labelsFor('en', true).slice(-2)).toEqual(['Quit App (Keep Server Running)', 'Quit and Stop Server']);
    expect(labelsFor('zh-CN', true).slice(-2)).toEqual(['退出界面（保持服务运行）', '完全退出（含后台服务）']);
    expect(labelsFor('ja', true).slice(-2)).not.toEqual(['Quit App (Keep Server Running)', 'Quit and Stop Server']);

    const baseKey = trayMenuKey({ instanceName: 'Pialo', sessions: [], approvals: [], keepServerRunning: false, locale: 'en' });
    const keepKey = trayMenuKey({ instanceName: 'Pialo', sessions: [], approvals: [], keepServerRunning: true, locale: 'en' });
    const zhKey = trayMenuKey({ instanceName: 'Pialo', sessions: [], approvals: [], keepServerRunning: true, locale: 'zh-CN' });
    expect(keepKey).not.toBe(baseKey);
    expect(zhKey).not.toBe(keepKey);
  });
});
