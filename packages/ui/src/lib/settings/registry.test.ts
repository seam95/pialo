import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { useUIStore } from '@/stores/useUIStore';
import { DEFAULT_SELECTION_QUICK_REPLIES } from '@/lib/selectionQuickReplies';
import { useConfigStore } from '@/stores/useConfigStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { installHookTestDom } from '@/components/session/sidebar/test-utils/testDom';
import {
  AUTO_SAVE_KEYS,
  DESKTOP_SHELL_KEYS,
  LOCAL_DEVICE_KEYS,
  MIRRORED_KEYS,
  SETTINGS_KEYS,
  SETTINGS_REGISTRY,
  applySettingsToStores,
  buildSettingsRegistrySnapshot,
  parseSettingsDocument,
  readAutoSaveSnapshot,
} from './registry';
import { renderSettingsRegistrySnapshot, SETTINGS_REGISTRY_SNAPSHOT_PATHS } from './registry-snapshot';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');

describe('settings registry', () => {
  test('dictation auto-send is opt-in and adopts only explicit boolean preferences', () => {
    const dom = installHookTestDom();
    window.__zustand_config_store__ = useConfigStore;
    const original = useConfigStore.getState().dictationAutoSend;
    try {
      expect(useConfigStore.getInitialState().dictationAutoSend).toBe(false);
      expect(SETTINGS_REGISTRY.dictationAutoSend.scope).toBe('profile');
      expect(MIRRORED_KEYS).toContain('dictationAutoSend');
      for (const enabled of [true, false]) {
        const parsed = parseSettingsDocument(JSON.parse(JSON.stringify({ dictationAutoSend: enabled })));
        expect(parsed).toEqual({ dictationAutoSend: enabled });
        if (!parsed) throw new Error('Expected valid settings');
        applySettingsToStores(parsed);
        expect(useConfigStore.getState().dictationAutoSend).toBe(enabled);
        const partialize = useConfigStore.persist.getOptions().partialize;
        expect(partialize).toBeTruthy();
        expect(z.object({ dictationAutoSend: z.boolean() }).parse(partialize!(useConfigStore.getState())))
          .toEqual({ dictationAutoSend: enabled });
      }
      applySettingsToStores({ dictationAutoSend: true });
      applySettingsToStores({});
      expect(useConfigStore.getState().dictationAutoSend).toBe(true);
      expect(parseSettingsDocument({ dictationAutoSend: 'true' })).toEqual({});
    } finally {
      useConfigStore.setState({ dictationAutoSend: original });
      dom.restore();
    }
  });

  test('round-trips selection quick replies and migrates legacy selectionApprovalText', async () => {
    const options = useUIStore.persist.getOptions();
    const original = useUIStore.getState();
    let saved: Parameters<NonNullable<typeof options.storage>['setItem']>[1] = { state: original, version: options.version };
    try {
      useUIStore.persist.setOptions({ storage: { getItem: () => saved, setItem: (_name, value) => { saved = value; }, removeItem: () => undefined } });
      const lists = [
        [{ icon: 'thumb-up', prompt: '认可此方案 👍' }, { icon: 'question-mark', prompt: 'What changed?' }],
        [],
      ] as const;
      for (const replies of lists) {
        const parsed = parseSettingsDocument(JSON.parse(JSON.stringify({ selectionQuickReplies: replies })));
        expect(parsed).toEqual({ selectionQuickReplies: replies });
        if (!parsed) throw new Error('Expected valid settings');
        applySettingsToStores(parsed);
        expect(readAutoSaveSnapshot().selectionQuickReplies).toEqual(replies);
        const persisted = saved;
        useUIStore.persist.setOptions({ storage: { getItem: () => persisted, setItem: () => undefined, removeItem: () => undefined } });
        useUIStore.getState().setSelectionQuickReplies([{ icon: 'bug', prompt: 'other' }]);
        await useUIStore.persist.rehydrate();
        expect(useUIStore.getState().selectionQuickReplies).toEqual(replies);
        useUIStore.persist.setOptions({ storage: { getItem: () => saved, setItem: (_name, value) => { saved = value; }, removeItem: () => undefined } });
      }
      expect(parseSettingsDocument({ selectionApprovalText: '  Keep this  ' })?.selectionQuickReplies).toEqual([
        { icon: 'thumb-up', prompt: 'Keep this' },
      ]);
      expect(parseSettingsDocument({ selectionApprovalText: 'Keep this', selectionQuickReplies: [] })?.selectionQuickReplies).toEqual([]);
      expect(parseSettingsDocument({ selectionApprovalText: 'x'.repeat(1500) })?.selectionQuickReplies?.[0]?.prompt).toHaveLength(1000);
      expect(parseSettingsDocument({ selectionQuickReplies: [{ icon: 'unknown', prompt: 'x' }, { icon: 'bug', prompt: 42 }] })).toEqual({});
      expect(parseSettingsDocument({ selectionQuickReplies: 42, selectionApprovalText: '' })).toEqual({ selectionApprovalText: '' });
      expect(parseSettingsDocument({ selectionQuickReplies: 'thumb-up' })).toEqual({});

      useUIStore.persist.setOptions({
        storage: {
          getItem: () => ({ state: { selectionApprovalText: '  Keep this offline  ' }, version: 39 }),
          setItem: () => undefined,
          removeItem: () => undefined,
        },
      });
      await useUIStore.persist.rehydrate();
      expect(useUIStore.getState().selectionQuickReplies).toEqual([{ icon: 'thumb-up', prompt: 'Keep this offline' }]);
    } finally {
      useUIStore.persist.setOptions(options);
      useUIStore.setState({ ...original, selectionQuickReplies: [...DEFAULT_SELECTION_QUICK_REPLIES] }, true);
    }
  });

  test('round-trips attachment save modes and migrates legacy savePastedImagesAsFiles', async () => {
    const options = useUIStore.persist.getOptions();
    const original = useUIStore.getState();
    try {
      expect(useUIStore.getInitialState().attachmentSaveMode).toBe('none');
      expect(parseSettingsDocument({ attachmentSaveMode: true })).toEqual({});
      for (const mode of ['none', 'pasted-images', 'all'] as const) {
        expect(parseSettingsDocument({ attachmentSaveMode: mode, savePastedImagesAsFiles: true }))
          .toEqual({ attachmentSaveMode: mode });
        applySettingsToStores({ attachmentSaveMode: mode });
        expect(readAutoSaveSnapshot().attachmentSaveMode).toBe(mode);
      }
      for (const legacy of [true, false]) {
        const expected = legacy ? 'pasted-images' : 'none';
        expect(parseSettingsDocument({ savePastedImagesAsFiles: legacy })).toEqual({ attachmentSaveMode: expected });
        useUIStore.persist.setOptions({
          storage: {
            getItem: () => ({ version: 38, state: { savePastedImagesAsFiles: legacy } }),
            setItem: () => undefined,
            removeItem: () => undefined,
          },
        });
        await useUIStore.persist.rehydrate();
        expect(useUIStore.getState().attachmentSaveMode).toBe(expected);
        expect(Object.hasOwn(useUIStore.getState(), 'savePastedImagesAsFiles')).toBe(false);
      }
    } finally {
      useUIStore.persist.setOptions(options);
      useUIStore.setState(original, true);
    }
  });

  test('round-trips all large text paste modes through settings and local persistence', async () => {
    const options = useUIStore.persist.getOptions();
    const original = useUIStore.getState();
    let saved: Parameters<NonNullable<typeof options.storage>['setItem']>[1] = { state: original, version: options.version };
    try {
      useUIStore.persist.setOptions({ storage: { getItem: () => saved, setItem: (_name, value) => { saved = value; }, removeItem: () => undefined } });
      for (const mode of ['ask', 'attach', 'inline', 'inline-double-paste']) {
        const parsed = parseSettingsDocument(JSON.parse(JSON.stringify({ largeTextPasteBehavior: mode })));
        expect(parsed).toEqual({ largeTextPasteBehavior: mode });
        if (!parsed) throw new Error('Expected valid mode');
        applySettingsToStores(parsed);
        expect(useUIStore.getState().largeTextPasteBehavior).toBe(mode);
        expect(readAutoSaveSnapshot().largeTextPasteBehavior).toBe(mode);
        const persisted = saved;
        useUIStore.persist.setOptions({ storage: { getItem: () => persisted, setItem: () => undefined, removeItem: () => undefined } });
        useUIStore.getState().setLargeTextPasteBehavior('ask');
        await useUIStore.persist.rehydrate();
        expect(useUIStore.getState().largeTextPasteBehavior).toBe(mode);
        useUIStore.persist.setOptions({ storage: { getItem: () => saved, setItem: (_name, value) => { saved = value; }, removeItem: () => undefined } });
      }
      expect(parseSettingsDocument({ largeTextPasteBehavior: 'invalid' })).toEqual({});
    } finally {
      useUIStore.persist.setOptions(options);
      useUIStore.setState(original, true);
    }
  });

  test('restores section order from the actual local persisted projection', async () => {
    const options = useUIStore.persist.getOptions();
    const original = useUIStore.getState();
    let saved: Parameters<NonNullable<typeof options.storage>['setItem']>[1] = { state: original, version: options.version };
    try {
      useUIStore.persist.setOptions({ storage: {
        getItem: () => saved,
        setItem: (_name, value) => { saved = value; },
        removeItem: () => undefined,
      } });
      useUIStore.getState().setWorkStatusSectionOrder(['tasks', 'mcp', 'session']);
      const chosen = useUIStore.getState().workStatusSectionOrder;
      useUIStore.persist.setOptions({ storage: { getItem: () => saved, setItem: () => undefined, removeItem: () => undefined } });
      useUIStore.getState().setWorkStatusSectionOrder([]);
      await useUIStore.persist.rehydrate();
      expect(useUIStore.getState().workStatusSectionOrder).toEqual(chosen);
    } finally {
      useUIStore.persist.setOptions(options);
      useUIStore.setState(original, true);
    }
  });

  test('leaves renderer diagnostics to the desktop device store', () => {
    const parsed = parseSettingsDocument({
      rendererDiagnostics: { enabled: true, autoHeapSnapshots: true },
      desktopRendererDiagnosticsEnabled: true,
      fontSize: 120,
    });
    expect(parsed?.fontSize).toBe(120);
    expect(Object.keys(parsed ?? {}).some((key) => /diagnostic/i.test(key))).toBe(false);
    expect(SETTINGS_KEYS.some((key) => /diagnostic/i.test(key))).toBe(false);
  });

  test('every key lives in exactly one table', () => {
    const all = [...SETTINGS_KEYS, ...LOCAL_DEVICE_KEYS, ...DESKTOP_SHELL_KEYS];
    expect(new Set(all).size).toBe(all.length);
  });

  test('covers every key the ui-store persists, under its settings name', () => {
    const partialize = useUIStore.persist.getOptions().partialize;
    expect(partialize).toBeTruthy();
    // zustand types the persisted slice loosely; only its key names matter here.
    const persistedKeys = Object.keys(z.object({}).passthrough().parse(partialize!(useUIStore.getInitialState())));
    const known = new Set<string>([...SETTINGS_KEYS, ...LOCAL_DEVICE_KEYS]);
    const missing = persistedKeys.filter((key) => !known.has(key));
    expect(missing).toEqual([]);
  });

  test('per-surface storage is a profile-only marker', () => {
    for (const key of SETTINGS_KEYS) {
      if (SETTINGS_REGISTRY[key].perSurface) {
        expect(SETTINGS_REGISTRY[key].scope).toBe('profile');
      }
    }
  });

  test('computed and secret fields never reach the mirror; computed ones are never auto-saved', () => {
    for (const key of MIRRORED_KEYS) {
      expect(SETTINGS_REGISTRY[key].secret).toBe(undefined);
      expect(SETTINGS_REGISTRY[key].computed).toBe(undefined);
      expect(SETTINGS_REGISTRY[key].scope).not.toBe('device');
    }
    for (const key of AUTO_SAVE_KEYS) {
      expect(SETTINGS_REGISTRY[key].computed).toBe(undefined);
    }
  });

  test('parses a document at the boundary: unknown keys dropped, rejected values absent, legacy keys mapped', () => {
    const parsed = parseSettingsDocument({
      fontSize: 15,
      toolJsonViewMode: 'invalid',
      queueModeEnabled: false,
      gitProviderId: 'anthropic',
      markdownDisplayMode: 'x',
      autoDeleteAfterDays: 900,
      sttProvider: 'server',
    });
    expect(parsed).toEqual({
      fontSize: 15,
      followUpBehavior: 'steer',
      queueModeEnabled: false,
      autoDeleteAfterDays: 365,
      sttProvider: 'openai-compatible',
    });
    expect(parseSettingsDocument(null)).toBeNull();
    expect(parseSettingsDocument([])).toBeNull();
  });

  test('migrates interface font weight presets and clamps numeric values', () => {
    expect(parseSettingsDocument({ uiFontWeight: 'regular' })).toEqual({ uiFontWeight: 400 });
    expect(parseSettingsDocument({ uiFontWeight: 'balanced' })).toEqual({ uiFontWeight: 450 });
    expect(parseSettingsDocument({ uiFontWeight: 'strong' })).toEqual({ uiFontWeight: 500 });
    expect(parseSettingsDocument({ uiFontWeight: 425 })).toEqual({ uiFontWeight: 425 });
    expect(parseSettingsDocument({ uiFontWeight: 450.6 })).toEqual({ uiFontWeight: 451 });
    expect(parseSettingsDocument({ uiFontWeight: 100 })).toEqual({ uiFontWeight: 200 });
    expect(parseSettingsDocument({ uiFontWeight: 900 })).toEqual({ uiFontWeight: 800 });
    expect(parseSettingsDocument({ uiFontWeight: 'invalid' })).toEqual({});
  });

  test('reads legacy work details and round-trips each current mode', () => {
    expect(parseSettingsDocument({ chatRenderMode: 'sorted', activityRenderMode: 'summary' }))
      .toEqual({ chatRenderMode: 'sorted', activityRenderMode: 'detailed' });
    expect(parseSettingsDocument({ chatRenderMode: 'sorted' }))
      .toEqual({ chatRenderMode: 'sorted', activityRenderMode: 'detailed' });
    for (const activityRenderMode of ['collapsed', 'summary', 'verbose']) {
      expect(parseSettingsDocument({ activityRenderMode })).toEqual({ activityRenderMode: 'detailed' });
    }
    for (const activityRenderMode of ['compact', 'standard', 'detailed']) {
      expect(parseSettingsDocument({ activityRenderMode, activityCollapseTiming: 'next-input' }))
        .toEqual({ activityRenderMode });
    }
    expect(parseSettingsDocument({ activityRenderMode: 'invalid' })).toEqual({});
  });

  test('hydrates legacy work details through v34 and drops collapse timing', async () => {
    const options = useUIStore.persist.getOptions();
    const original = useUIStore.getState();
    try {
      for (const { version, mode, expected } of [
        { version: 30, mode: 'collapsed', expected: 'detailed' },
        { version: 30, mode: 'summary', expected: 'detailed' },
        { version: 32, mode: 'compact', expected: 'compact' },
        { version: 33, mode: 'verbose', expected: 'detailed' },
        { version: 33, mode: 'standard', expected: 'standard' },
      ]) {
        useUIStore.persist.setOptions({ storage: {
          getItem: () => ({
            version,
            state: {
              activityRenderMode: mode,
              activityCollapseTiming: 'next-input',
              ...(version < 32 ? { activityFoldedReplies: 'final' } : {}),
            },
          }),
          setItem: () => undefined,
          removeItem: () => undefined,
        } });
        await useUIStore.persist.rehydrate();
        expect(useUIStore.getState().activityRenderMode).toBe(expected);
        expect(useUIStore.getState()).not.toHaveProperty('activityCollapseTiming');
        expect(useUIStore.getState()).not.toHaveProperty('activityFoldedReplies');
      }
    } finally {
      useUIStore.persist.setOptions(options);
      useUIStore.setState(original, true);
    }
  });

  test('reads the old Wide chat layout switch as the Full chat width until a width is picked', () => {
    expect(parseSettingsDocument({ wideChatLayoutEnabled: true }))
      .toEqual({ wideChatLayoutEnabled: true, chatWidth: 'full' });
    expect(parseSettingsDocument({ wideChatLayoutEnabled: false }))
      .toEqual({ wideChatLayoutEnabled: false, chatWidth: 'default' });
    expect(parseSettingsDocument({ wideChatLayoutEnabled: true, chatWidth: 'wider' }))
      .toEqual({ wideChatLayoutEnabled: true, chatWidth: 'wider' });
    expect(parseSettingsDocument({ chatWidth: 'wide' })).toEqual({});
  });

  test('applies only the fields a snapshot carries and leaves the rest alone', () => {
    useUIStore.getState().setTerminalShell('fish');
    useUIStore.getState().setShowReasoningTraces(true);
    applySettingsToStores({ showReasoningTraces: false });
    expect(useUIStore.getState().showReasoningTraces).toBe(false);
    expect(useUIStore.getState().terminalShell).toBe('fish');
    useUIStore.getState().setShowReasoningTraces(true);
  });

  test('defaults reasoning streaming expansion to on and applies a stored choice', () => {
    expect(useUIStore.getInitialState().expandReasoningWhileStreaming).toBe(true);
    applySettingsToStores({ expandReasoningWhileStreaming: false });
    expect(useUIStore.getState().expandReasoningWhileStreaming).toBe(false);
    applySettingsToStores({ expandReasoningWhileStreaming: true });
    expect(useUIStore.getState().expandReasoningWhileStreaming).toBe(true);
  });

  test('defaults groupWorktreeSessions off, marks it perSurface, and round-trips booleans', () => {
    const previous = useSessionDisplayStore.getState().groupWorktreeSessions;
    try {
      expect(useSessionDisplayStore.getInitialState().groupWorktreeSessions).toBe(false);
      expect(SETTINGS_REGISTRY.sidebarGroupWorktreeSessions.scope).toBe('profile');
      expect(SETTINGS_REGISTRY.sidebarGroupWorktreeSessions.perSurface).toBe(true);
      expect(parseSettingsDocument({ sidebarGroupWorktreeSessions: 'true' })).toEqual({});

      const parsed = parseSettingsDocument({ sidebarGroupWorktreeSessions: true });
      expect(parsed).toEqual({ sidebarGroupWorktreeSessions: true });
      if (!parsed) throw new Error('Expected parsed settings');
      applySettingsToStores(parsed);
      expect(useSessionDisplayStore.getState().groupWorktreeSessions).toBe(true);
      applySettingsToStores({});
      expect(useSessionDisplayStore.getState().groupWorktreeSessions).toBe(true);
    } finally {
      useSessionDisplayStore.getState().setGroupWorktreeSessions(previous);
    }
  });

  test('defaults subagent error notifications off, round-trips booleans, and stays independent of agent errors', () => {
    const original = useUIStore.getState();
    try {
      expect(useUIStore.getInitialState().notifyOnSubagentErrors).toBe(false);
      expect(SETTINGS_REGISTRY.notifyOnSubagentErrors.scope).toBe('profile');
      expect(parseSettingsDocument({ notifyOnSubagentErrors: 'false' })).toEqual({});

      const parsed = parseSettingsDocument(JSON.parse(JSON.stringify({ notifyOnSubagentErrors: true })));
      expect(parsed).toEqual({ notifyOnSubagentErrors: true });
      if (!parsed) throw new Error('Expected parsed settings');
      applySettingsToStores(parsed);
      expect(useUIStore.getState().notifyOnSubagentErrors).toBe(true);
      expect(readAutoSaveSnapshot().notifyOnSubagentErrors).toBe(true);

      useUIStore.getState().setNotifyOnError(false);
      expect(useUIStore.getState().notifyOnSubagentErrors).toBe(true);
      useUIStore.getState().setNotifyOnSubagentErrors(false);
      expect(useUIStore.getState().notifyOnError).toBe(false);
      expect(readAutoSaveSnapshot().notifyOnSubagentErrors).toBe(false);
    } finally {
      useUIStore.setState(original, true);
    }
  });

  test('applies the hidden-sections list together with its explicit marker', () => {
    applySettingsToStores({ workStatusHiddenSections: ['removed_section', 'telemetry'] });
    expect(useUIStore.getState().workStatusHiddenSections).toEqual(['stats']);
    expect(useUIStore.getState().workStatusHiddenSectionsExplicit).toBe(false);
    applySettingsToStores({ workStatusHiddenSections: ['removed_section', 'telemetry'], workStatusHiddenSectionsExplicit: true });
    expect(useUIStore.getState().workStatusHiddenSections).toEqual(['stats']);
    expect(useUIStore.getState().workStatusHiddenSectionsExplicit).toBe(true);
  });

  test('defaults work details to standard and no longer registers collapse timing', () => {
    expect(useUIStore.getInitialState().activityRenderMode).toBe('standard');
    expect(useUIStore.getInitialState()).not.toHaveProperty('activityCollapseTiming');
    expect('activityCollapseTiming' in SETTINGS_REGISTRY).toBe(false);
    expect(AUTO_SAVE_KEYS).not.toContain('activityCollapseTiming');
    expect(MIRRORED_KEYS).not.toContain('activityCollapseTiming');
    expect(SETTINGS_KEYS).not.toContain('activityCollapseTiming');

    const legacy = { activityCollapseTiming: 'next-input', activityFoldedReplies: 'final' } as const;
    expect(parseSettingsDocument(legacy)).toEqual({});
    expect(readAutoSaveSnapshot()).not.toHaveProperty('activityCollapseTiming');
  });

  test('sidebarShowSessionTime is a per-surface profile boolean that defaults on and preserves missing snapshots', () => {
    const original = useSessionDisplayStore.getState().showSessionTime;
    try {
      expect(SETTINGS_REGISTRY.sidebarShowSessionTime.scope).toBe('profile');
      expect(SETTINGS_REGISTRY.sidebarShowSessionTime.perSurface).toBe(true);
      expect(parseSettingsDocument({ sidebarShowSessionTime: false })).toEqual({ sidebarShowSessionTime: false });
      expect(parseSettingsDocument({ sidebarShowSessionTime: 'false' })).toEqual({});
      applySettingsToStores({ sidebarShowSessionTime: false });
      expect(useSessionDisplayStore.getState().showSessionTime).toBe(false);
      applySettingsToStores({});
      expect(useSessionDisplayStore.getState().showSessionTime).toBe(false);
      applySettingsToStores({ sidebarShowSessionTime: true });
      expect(useSessionDisplayStore.getState().showSessionTime).toBe(true);
    } finally {
      useSessionDisplayStore.getState().setShowSessionTime(original);
    }
  });

  test('the checked-in JSON snapshots match the registry (run `bun run settings-registry:generate`)', () => {
    const rendered = renderSettingsRegistrySnapshot();
    for (const relativePath of SETTINGS_REGISTRY_SNAPSHOT_PATHS) {
      expect(readFileSync(resolve(repoRoot, relativePath), 'utf8')).toBe(rendered);
    }
  });

  test('the snapshot names every key of every table', () => {
    const snapshot = buildSettingsRegistrySnapshot();
    const keys = Object.keys(snapshot.fields);
    expect(keys.length).toBe(SETTINGS_KEYS.length + LOCAL_DEVICE_KEYS.length + DESKTOP_SHELL_KEYS.length);
    for (const key of LOCAL_DEVICE_KEYS) expect(snapshot.fields[key]).toEqual({ scope: 'device', local: true });
    for (const key of DESKTOP_SHELL_KEYS) expect(snapshot.fields[key].owner).toBe('desktop-shell');
  });
});

describe('background command tool setting', () => {
  test('is an instance setting on by default that writes the UI store and autosaves', () => {
    const original = useUIStore.getState().agentBackgroundCommandsToolEnabled;
    try {
      expect(useUIStore.getInitialState().agentBackgroundCommandsToolEnabled).toBe(true);
      expect(SETTINGS_REGISTRY.agentBackgroundCommandsToolEnabled.scope).toBe('instance');
      expect(AUTO_SAVE_KEYS).toContain('agentBackgroundCommandsToolEnabled');
      for (const enabled of [true, false]) {
        const parsed = parseSettingsDocument(JSON.parse(JSON.stringify({ agentBackgroundCommandsToolEnabled: enabled })));
        expect(parsed).toEqual({ agentBackgroundCommandsToolEnabled: enabled });
        if (!parsed) throw new Error('Expected valid settings');
        applySettingsToStores(parsed);
        expect(useUIStore.getState().agentBackgroundCommandsToolEnabled).toBe(enabled);
        expect(readAutoSaveSnapshot()).toMatchObject({ agentBackgroundCommandsToolEnabled: enabled });
      }
      expect(parseSettingsDocument({ agentBackgroundCommandsToolEnabled: 'true' })).toEqual({});
      useUIStore.getState().setAgentBackgroundCommandsToolEnabled(false);
      expect(useUIStore.getState().agentBackgroundCommandsToolEnabled).toBe(false);
    } finally {
      useUIStore.getState().setAgentBackgroundCommandsToolEnabled(original);
    }
  });
});
describe('custom stt endpoint path setting', () => {
  test('is an instance setting that trims and caps the path', () => {
    expect(SETTINGS_REGISTRY.sttEndpointPath.scope).toBe('instance');
    expect(parseSettingsDocument({ sttEndpointPath: ' /speech_to_text ' })).toEqual({ sttEndpointPath: '/speech_to_text' });
    expect(parseSettingsDocument({ sttEndpointPath: `/${'a'.repeat(1024)}` })).toEqual({});
  });

  test('a saved effort-map clear replaces populated client state while malformed maps leave it alone', () => {
    const { recentEfforts, lastUsedEfforts } = useUIStore.getState();
    try {
      useUIStore.setState({
        recentEfforts: { 'anthropic/claude': ['high'] },
        lastUsedEfforts: { 'anthropic/claude': 'high' },
      });
      expect(parseSettingsDocument({ recentEfforts: { 'anthropic/claude': [3] }, lastUsedEfforts: { 'anthropic/claude': 3 } })).toEqual({});
      const parsed = parseSettingsDocument({ recentEfforts: {}, lastUsedEfforts: {} });
      expect(parsed).toEqual({ recentEfforts: {}, lastUsedEfforts: {} });
      if (!parsed) throw new Error('Expected valid settings');
      applySettingsToStores(parsed);
      expect(useUIStore.getState().recentEfforts).toEqual({});
      expect(useUIStore.getState().lastUsedEfforts).toEqual({});
    } finally {
      useUIStore.setState({ recentEfforts, lastUsedEfforts });
    }
  });
});
