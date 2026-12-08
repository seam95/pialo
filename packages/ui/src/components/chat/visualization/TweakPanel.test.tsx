import React from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { TweakControlDefinition, TweakTargetSnapshot, TweakValue } from '@pialo/contracts';

const windowInstance = new Window({ url: 'https://app.test' });
Object.assign(globalThis, {
  window: windowInstance,
  document: windowInstance.document,
  navigator: windowInstance.navigator,
  HTMLElement: windowInstance.HTMLElement,
  Element: windowInstance.Element,
  Node: windowInstance.Node,
  NodeList: windowInstance.NodeList,
  Event: windowInstance.Event,
  CustomEvent: windowInstance.CustomEvent,
  MouseEvent: windowInstance.MouseEvent,
  KeyboardEvent: windowInstance.KeyboardEvent,
  FocusEvent: windowInstance.FocusEvent,
  DOMRect: windowInstance.DOMRect,
  customElements: windowInstance.customElements,
  MutationObserver: windowInstance.MutationObserver,
  CSS: windowInstance.CSS,
  getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { TweakPanel } = await import('./TweakPanel');
const { computeTweakDiff, formatTweakDiffPrompt } = await import('./tweakDiff');
const { useVisualizationTweakStore, TWEAK_SOFT_CAPACITY } = await import('@/stores/useVisualizationTweakStore');
const { getRuntimeKey } = await import('@/lib/runtime-switch');

type PanelProps = React.ComponentProps<typeof TweakPanel>;

const control = (id: string, kind: TweakControlDefinition['kind'], value: TweakValue, extra: Partial<TweakControlDefinition> = {}): TweakControlDefinition => ({
  id,
  kind,
  label: `Label ${id}`,
  value,
  ...extra,
});

const group = (groupId: string, visible: boolean, controls: TweakControlDefinition[]): TweakTargetSnapshot => ({
  groupId,
  title: `Group ${groupId}`,
  visible,
  controls,
});

const groups: TweakTargetSnapshot[] = [
  group('card', true, [
    control('card:0', 'range', 8, { min: 0, max: 24, step: 1, unit: 'px', reference: '--card-radius' }),
    control('card:1', 'color', '#3b82f6', { reference: '--card-accent' }),
    control('card:2', 'toggle', true),
    control('card:3', 'select', 'cozy', { options: ['compact', 'cozy'] }),
  ]),
  group('hidden', false, [control('hidden:0', 'toggle', false)]),
];

const roots: Array<ReturnType<typeof createRoot>> = [];

const renderPanel = async (overrides: Partial<PanelProps> = {}) => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  let applied = 0;
  const compares: boolean[] = [];
  const props: PanelProps = {
    groups,
    edits: {},
    comparingOriginal: false,
    readOnly: false,
    onChange: () => {},
    onToggleCompare: (comparing) => { compares.push(comparing); },
    onReset: () => {},
    onApply: () => { applied += 1; },
    ...overrides,
  };
  const Host = () => {
    const [comparing, setComparing] = React.useState(props.comparingOriginal);
    return (
      <TweakPanel
        {...props}
        comparingOriginal={comparing}
        onToggleCompare={(value) => {
          compares.push(value);
          setComparing(value);
        }}
      />
    );
  };
  await act(async () => {
    root.render(
      <I18nProvider>
        <Host />
      </I18nProvider>,
    );
  });
  const buttons = () => [...document.body.querySelectorAll('button')];
  return {
    root,
    text: () => document.body.textContent ?? '',
    buttons,
    applied: () => applied,
    compares,
    openPanel: async () => {
      const button = buttons().find((candidate) => (
        candidate.getAttribute('aria-label') === 'Adjust styles' || candidate.textContent?.includes('Adjust styles')
      ));
      if (!button) throw new Error('the adjust button is missing');
      await act(async () => { button.click(); });
    },
  };
};

afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = '';
});

beforeEach(() => {
  useVisualizationTweakStore.getState().resetForTests();
});

describe('TweakPanel', () => {
  test('shows the current range value with its unit', async () => {
    const panel = await renderPanel({ edits: { 'card:0': 14 } });
    await panel.openPanel();
    const readout = document.body.querySelector('[data-tweak-value]');
    expect(readout?.textContent).toBe('14 px');
    expect(readout?.classList.contains('tabular-nums')).toBe(true);
  });

  test('ignores edits that belong only to a hidden group', async () => {
    const panel = await renderPanel({ edits: { 'hidden:0': true } });
    await panel.openPanel();
    const applyButton = panel.buttons().find((button) => button.textContent?.includes('Send changes'));
    expect(applyButton?.disabled).toBe(true);
  });

  test('closing the panel releases the compare preview', async () => {
    const panel = await renderPanel();
    await panel.openPanel();
    const compareButton = panel.buttons().find((button) => button.textContent?.includes('Hold to compare'));
    if (!compareButton) throw new Error('the compare button is missing');
    await act(async () => {
      const down = document.createEvent('Event');
      down.initEvent('pointerdown', true, true);
      compareButton.dispatchEvent(down);
    });
    expect(panel.compares).toEqual([true]);

    await panel.openPanel();
    expect(panel.compares.at(-1)).toBe(false);
  });

  test('applying closes the panel before the confirmation opens', async () => {
    const panel = await renderPanel({ edits: { 'card:0': 14 } });
    await panel.openPanel();
    expect(panel.text()).toContain('Group card');
    const applyButton = panel.buttons().find((button) => button.textContent?.includes('Send changes'));
    await act(async () => { applyButton?.click(); });
    expect(panel.applied()).toBe(1);
    expect(panel.text()).not.toContain('Group card');
  });

  test('a rejected apply keeps the panel open', async () => {
    const panel = await renderPanel({ edits: { 'card:0': 14 }, onApply: () => Promise.resolve('rejected') });
    await panel.openPanel();
    const applyButton = panel.buttons().find((button) => button.textContent?.includes('Send changes'));
    await act(async () => { applyButton?.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(panel.applied()).toBe(0);
    expect(panel.text()).toContain('Group card');
  });

  test('an accepted apply closes the panel once the host accepts it', async () => {
    let release: (value: 'sent') => void = () => {};
    let applied = 0;
    const panel = await renderPanel({
      edits: { 'card:0': 14 },
      onApply: () => { applied += 1; return new Promise<'sent'>((resolve) => { release = resolve; }); },
    });
    await panel.openPanel();
    const applyButton = panel.buttons().find((button) => button.textContent?.includes('Send changes'));
    await act(async () => { applyButton?.click(); });
    expect(applied).toBe(1);
    expect(panel.text()).toContain('Group card');
    await act(async () => { release('sent'); });
    expect(panel.text()).not.toContain('Group card');
  });

  test('the diff prompt flattens every free-form value onto one line', () => {
    const formatted = formatTweakDiffPrompt('A\nB', 'var\nname', [
      { reference: '--r\nx', group: 'G\nH', kind: 'range', label: 'L\nM', from: 'a\nb', to: 'c\nd' },
    ]);
    expect(formatted.title).toBe('Update A B');
    expect(formatted.prompt).toContain('variant "var name"');
    expect(formatted.prompt).toContain('a b -> c d (--r x)');
  });

  test('stays hidden without a visible group', async () => {
    const panel = await renderPanel({ groups: [group('hidden', false, [control('hidden:0', 'toggle', false)])] });
    expect(panel.text()).not.toContain('Adjust styles');
  });

  test('an inherited property name is not read as an edit', () => {
    const inherited = [group('c', true, [control('constructor', 'toggle', true)])];
    expect(computeTweakDiff(inherited, {})).toEqual([]);
  });

  test('a color returned to its normalized start value is not a diff', () => {
    const groups = [group('c', true, [control('c:0', 'color', '#ABC')])];
    expect(computeTweakDiff(groups, { 'c:0': '#aabbcc' })).toEqual([]);
  });

  test('the diff prompt keeps group and label on one line', () => {
    const prompt = formatTweakDiffPrompt('Title', null, [
      { reference: '--x', group: 'Group\nName', kind: 'range', label: 'Line\nLabel', from: 1, to: 2 },
    ]);
    expect(prompt.prompt).toContain('- Group Name / Line Label: 1 -> 2 (--x)');
  });

  test('normalizes short, upper-case and alpha color values for the native picker', async () => {
    const panel = await renderPanel({
      groups: [group('c', true, [
        control('c:0', 'color', '#ABC'),
        control('c:1', 'color', '#3B82F6'),
        control('c:2', 'color', '#AABBCCDD'),
      ])],
    });
    await panel.openPanel();
    // SAFETY: the query selects native color inputs; the test reads their value string.
    const values = [...document.body.querySelectorAll('input[type="color"]')].map((input) => (input as HTMLInputElement).value);
    expect(values).toEqual(['#aabbcc', '#3b82f6', '#aabbcc']);
  });

  test('opens the native controls of visible groups only', async () => {
    const panel = await renderPanel();
    expect(panel.buttons().some((button) => button.getAttribute('aria-label') === 'Adjust styles')).toBe(true);
    await panel.openPanel();

    expect(panel.text()).toContain('Group card');
    expect(panel.text()).not.toContain('Group hidden');
    expect(document.body.querySelector('input[type="range"]')).not.toBeNull();
    expect(document.body.querySelector('input[type="color"]')).not.toBeNull();
    expect(document.body.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(document.body.querySelector('select')).not.toBeNull();
  });

  test('focus leaving the popup for the canvas keeps it open', async () => {
    const panel = await renderPanel();
    await panel.openPanel();
    const input = document.body.querySelector<HTMLInputElement>('input[type="range"]');
    if (!input) throw new Error('Missing range input');
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
      document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: null }));
    });
    expect(panel.text()).toContain('Group card');
  });

  test('the desktop trigger carries the toolbar tooltip', async () => {
    const panel = await renderPanel();
    const trigger = panel.buttons().find((button) => button.getAttribute('aria-label') === 'Adjust styles');
    if (!trigger) throw new Error('Missing trigger');
    expect(trigger.closest('[data-slot="tooltip-trigger"]')).not.toBeNull();
    expect(trigger.getAttribute('title')).toBeNull();
  });

  test('disables the apply button without changes', async () => {
    const panel = await renderPanel();
    await panel.openPanel();
    const applyButton = panel.buttons().find((button) => button.textContent?.includes('Send changes'));
    expect(applyButton?.disabled).toBe(true);
  });

  test('enables it with edits and applies them', async () => {
    const panel = await renderPanel({ edits: { 'card:0': 14 } });
    await panel.openPanel();
    const applyButton = panel.buttons().find((button) => button.textContent?.includes('Send changes'));
    expect(applyButton?.disabled).toBe(false);
    await act(async () => { applyButton?.click(); });
    expect(panel.applied()).toBe(1);
  });

  test('a read-only panel keeps the controls visible but refuses to send', async () => {
    const panel = await renderPanel({ edits: { 'card:0': 14 }, readOnly: true });
    await panel.openPanel();
    expect(document.body.querySelector('input[type="range"]')).not.toBeNull();
    // SAFETY: the panel renders a native range input; the test reads its disabled state.
    expect((document.body.querySelector('input[type="range"]') as HTMLInputElement).disabled).toBe(true);
    const applyButton = panel.buttons().find((button) => button.textContent?.includes('Send changes'));
    expect(applyButton?.disabled).toBe(true);
  });

  test('holding compare reports the original preview and releasing restores it', async () => {
    const panel = await renderPanel();
    await panel.openPanel();
    const compareButton = panel.buttons().find((button) => button.textContent?.includes('Hold to compare'));
    if (!compareButton) throw new Error('the compare button is missing');

    await act(async () => {
      const down = document.createEvent('Event');
      down.initEvent('pointerdown', true, true);
      compareButton.dispatchEvent(down);
    });
    await act(async () => {
      const up = document.createEvent('Event');
      up.initEvent('pointerup', true, true);
      compareButton.dispatchEvent(up);
    });
    expect(panel.compares).toEqual([true, false]);
  });
});

describe('tweak drafts', () => {
  test('a diff keeps the reference, label and both values', () => {
    const diffs = computeTweakDiff(groups, { 'card:0': 14, 'card:1': '#ffffff', 'card:2': true });
    expect(diffs).toEqual([
      { reference: '--card-radius', group: 'Group card', kind: 'range', label: 'Label card:0', from: 8, to: 14 },
      { reference: '--card-accent', group: 'Group card', kind: 'color', label: 'Label card:1', from: '#3b82f6', to: '#ffffff' },
    ]);
    const formatted = formatTweakDiffPrompt('Pricing card', 'Compact', diffs);
    expect(formatted.title).toBe('Update Pricing card');
    expect(formatted.prompt).toContain('"Pricing card"');
    expect(formatted.prompt).toContain('variant "Compact"');
    expect(formatted.prompt).toContain('--card-radius');
    expect(formatted.prompt).toContain('8 -> 14');
    expect(formatted.context).toEqual(diffs);
  });

  test('the store keeps drafts per runtime and never evicts a mounted frame', () => {
    const store = useVisualizationTweakStore.getState();
    const runtime = getRuntimeKey();
    const other = `${runtime}-other`;
    const firstGroup = groups[0];
    if (!firstGroup) throw new Error('the fixture lost its group');

    store.register('viz-a', { targets: [firstGroup], activeVariant: 'Compact' }, runtime);
    store.register('viz-a', { targets: [firstGroup], activeVariant: 'Empty' }, other);
    store.setEdit('viz-a', 'card:0', 14, runtime);
    store.setEdit('viz-a', 'card:0', 2, other);

    expect(store.entryOf('viz-a', runtime)?.edits['card:0']).toBe(14);
    expect(store.entryOf('viz-a', other)?.edits['card:0']).toBe(2);
    expect(store.entryOf('viz-a', runtime)?.activeVariant).toBe('Compact');

    const release = store.observe('viz-a', runtime);
    for (let index = 0; index < TWEAK_SOFT_CAPACITY + 6; index += 1) {
      store.register(`viz-${index}`, { targets: [group(`g-${index}`, true, [])], activeVariant: null }, runtime);
      store.setEdit(`viz-${index}`, `g-${index}:0`, index, runtime);
    }
    expect(store.entryOf('viz-a', runtime)?.edits['card:0']).toBe(14);
    release();
  });

  test('a remount registration does not drop drafts for controls it has not reported yet', () => {
    const store = useVisualizationTweakStore.getState();
    const runtime = getRuntimeKey();
    const first = groups[0];
    if (!first) throw new Error('the fixture lost its group');
    store.register('viz-c', { targets: [first], activeVariant: null }, runtime);
    store.setEdit('viz-c', 'card:0', 20, runtime);
    store.setEdit('viz-c', 'card:2', false, runtime);

    const firstControl = first.controls[0];
    if (!firstControl) throw new Error('the fixture lost its control');
    store.register('viz-c', {
      targets: [{ groupId: 'card', title: 'Group card', visible: true, controls: [firstControl] }],
      activeVariant: null,
    }, runtime);

    expect(store.entryOf('viz-c', runtime)?.edits).toEqual({ 'card:0': 20, 'card:2': false });
  });

  test('an unchanged registration keeps the same draft object', () => {
    const store = useVisualizationTweakStore.getState();
    const runtime = getRuntimeKey();
    const first = groups[0];
    if (!first) throw new Error('the fixture lost its group');
    store.register('viz-d', { targets: [first], activeVariant: null }, runtime);
    store.setEdit('viz-d', 'card:0', 20, runtime);
    const before = store.entryOf('viz-d', runtime)?.edits;
    store.register('viz-d', { targets: [first], activeVariant: null }, runtime);
    expect(store.entryOf('viz-d', runtime)?.edits).toBe(before);
  });

  test('an update drops drafts for controls the container no longer reports', () => {
    const store = useVisualizationTweakStore.getState();
    const runtime = getRuntimeKey();
    store.register('viz-u', { targets: groups.slice(0, 1), activeVariant: 'Compact' }, runtime);
    store.setEdit('viz-u', 'card:0', 20, runtime);
    store.setEdit('viz-u', 'card:1', '#ffffff', runtime);

    const first = groups[0];
    if (!first) throw new Error('the fixture lost its group');
    const onlyControl = first.controls[0];
    if (!onlyControl) throw new Error('the fixture lost its control');
    store.update('viz-u', {
      targets: [{ groupId: first.groupId, title: first.title, visible: true, controls: [onlyControl] }],
      activeVariant: 'Compact',
    }, runtime);

    expect(store.entryOf('viz-u', runtime)?.edits).toEqual({ 'card:0': 20 });
  });

  test('an update for one group keeps drafts of another registered group', () => {
    const store = useVisualizationTweakStore.getState();
    const runtime = getRuntimeKey();
    store.register('viz-w', { targets: groups, activeVariant: null }, runtime);
    store.setEdit('viz-w', 'card:0', 20, runtime);
    store.setEdit('viz-w', 'hidden:0', true, runtime);

    const first = groups[0];
    if (!first) throw new Error('the fixture lost its group');
    store.update('viz-w', { targets: [first], activeVariant: null }, runtime);
    expect(store.entryOf('viz-w', runtime)?.edits).toEqual({ 'card:0': 20, 'hidden:0': true });
  });

  test('resetting visible controls keeps their initial value in the preview and drops equal entries', () => {
    const store = useVisualizationTweakStore.getState();
    const runtime = getRuntimeKey();
    store.register('viz-r', { targets: groups, activeVariant: null }, runtime);
    store.setEdit('viz-r', 'card:0', 14, runtime);
    store.setEdit('viz-r', 'card:1', '#ffffff', runtime);
    store.setEdit('viz-r', 'hidden:0', true, runtime);

    store.resetEditsFor('viz-r', groups[0]!.controls, runtime);

    expect(store.entryOf('viz-r', runtime)?.edits).toEqual({ 'card:0': 8, 'card:1': '#3b82f6', 'hidden:0': true });
    expect(computeTweakDiff(groups.filter((item) => item.visible), store.entryOf('viz-r', runtime)?.edits ?? {})).toEqual([]);

    store.setEdit('viz-r', 'card:2', false, runtime);
    store.resetEditsFor('viz-r', groups[0]!.controls, runtime);
    expect(store.entryOf('viz-r', runtime)?.edits).toEqual({ 'card:2': true, 'hidden:0': true });
  });

  test('a registration outside the carousel keeps the known active variant', () => {
    const store = useVisualizationTweakStore.getState();
    const runtime = getRuntimeKey();
    store.register('viz-v', { targets: groups.slice(0, 1), activeVariant: 'Compact' }, runtime);
    store.register('viz-v', { targets: [group('outside', true, [])], activeVariant: null }, runtime);
    expect(store.entryOf('viz-v', runtime)?.activeVariant).toBe('Compact');
  });

  test('a group removal drops its draft but keeps the other groups', () => {
    const store = useVisualizationTweakStore.getState();
    const runtime = getRuntimeKey();
    store.register('viz-b', { targets: groups, activeVariant: null }, runtime);
    store.setEdit('viz-b', 'card:0', 14, runtime);
    store.setEdit('viz-b', 'hidden:0', true, runtime);

    store.removeGroup('viz-b', 'card', runtime);
    expect(store.entryOf('viz-b', runtime)?.groups.map((item) => item.groupId)).toEqual(['hidden']);
    expect(store.entryOf('viz-b', runtime)?.edits).toEqual({ 'hidden:0': true });
  });
});
