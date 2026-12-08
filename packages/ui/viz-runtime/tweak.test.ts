import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const windowInstance = new Window({ url: 'https://app.test' });
Object.assign(globalThis, {
  window: windowInstance,
  document: windowInstance.document,
  MutationObserver: windowInstance.MutationObserver,
  Element: windowInstance.Element,
});

const { Tweak } = await import('./tweak');

type TweakValue = string | number | boolean;

interface ControlPayload {
  id: string;
  kind: string;
  label: string;
  value: TweakValue;
  reference?: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

interface RegistrationPayload {
  targets: Array<{ groupId: string; title: string; visible: boolean; controls: ControlPayload[] }>;
  activeVariant: string | null;
}

const registrations: RegistrationPayload[] = [];
const updates: RegistrationPayload[] = [];
const disposed: number[] = [];
const tweaks: Array<InstanceType<typeof Tweak>> = [];
let previewListener: ((preview: Record<string, TweakValue>) => void) | null = null;
let resendListener: (() => void) | null = null;

const installBridge = (options: { registerFails?: boolean } = {}): void => {
  Object.assign(globalThis, {
    pialo: {
      tweak: {
        register: (payload: RegistrationPayload) => {
          if (options.registerFails === true) throw new Error('bridge down');
          registrations.push(payload);
        },
        update: (payload: RegistrationPayload) => { updates.push(payload); },
        dispose: () => { disposed.push(1); },
        subscribe: (listener: (preview: Record<string, TweakValue>) => void) => {
          previewListener = listener;
          return () => { previewListener = null; };
        },
        resend: (listener: () => void) => {
          resendListener = listener;
          return () => { resendListener = null; };
        },
      },
    },
  });
};

const containerOf = (label: string, parent: Element = document.body): HTMLDivElement => {
  const container = document.createElement('div');
  container.setAttribute('aria-label', label);
  parent.append(container);
  return container;
};

const tweakOf = (container: Element, onChange: () => void): InstanceType<typeof Tweak> => {
  const tweak = new Tweak({ container, onChange });
  tweaks.push(tweak);
  return tweak;
};

const settleMutations = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) await Promise.resolve();
};

beforeEach(() => {
  registrations.length = 0;
  updates.length = 0;
  disposed.length = 0;
  previewListener = null;
  resendListener = null;
  installBridge();
});

afterEach(() => {
  for (const tweak of tweaks.splice(0)) tweak.dispose();
  Reflect.deleteProperty(globalThis, 'pialo');
  document.body.innerHTML = '';
});

describe('Tweak', () => {
  test('chains its controls, reads the aria-label as the group title and registers them', () => {
    const container = containerOf('Pricing card');
    const state = { radius: 8, accent: '#3b82f6', shadow: true, density: 'cozy' };
    const tweak = tweakOf(container, () => {});

    expect(tweak.supported).toBe(true);
    expect(tweak
      .addSlider(state, 'radius', { min: 0, max: 24, step: 1, unit: 'px', label: 'Radius', reference: '--card-radius' })
      .addColorPicker(state, 'accent', { label: 'Accent', reference: '--card-accent' })
      .addToggle(state, 'shadow', { label: 'Shadow', reference: '--card-shadow' })
      .addSelect(state, 'density', { label: 'Density', options: ['compact', 'cozy'], reference: '--card-density' }))
      .toBe(tweak);

    const last = registrations.at(-1);
    expect(last?.activeVariant).toBeNull();
    expect(last?.targets[0]).toMatchObject({ title: 'Pricing card', visible: true });
    expect(last?.targets[0]?.controls.map((control) => [control.kind, control.label, control.value, control.reference])).toEqual([
      ['range', 'Radius', 8, '--card-radius'],
      ['color', 'Accent', '#3b82f6', '--card-accent'],
      ['toggle', 'Shadow', true, '--card-shadow'],
      ['select', 'Density', 'cozy', '--card-density'],
    ]);
    expect(last?.targets[0]?.controls[0]?.unit).toBe('px');
  });

  test('rejects too many controls, too many options and an invalid starting value', () => {
    const container = containerOf('Limits');
    const state = { value: 4, color: '#ffffff', flag: true, choice: 'a' };
    const tweak = tweakOf(container, () => {});

    for (let index = 0; index < 12; index += 1) tweak.addToggle(state, 'flag', { label: `Toggle ${index}` });
    expect(() => tweak.addToggle(state, 'flag', { label: 'One too many' })).toThrow(RangeError);

    const other = containerOf('Options');
    const optionsTweak = tweakOf(other, () => {});
    expect(() => optionsTweak.addSelect(state, 'choice', { options: Array.from({ length: 13 }, (_, index) => `option-${index}`) }))
      .toThrow(RangeError);
    expect(() => optionsTweak.addSlider(state, 'value', { min: 0, max: 2 })).toThrow(TypeError);
    expect(() => optionsTweak.addColorPicker({ color: 'red' }, 'color', {})).toThrow(TypeError);
    expect(() => optionsTweak.addSlider(state, 'value', { min: 0, max: 10, label: 'R'.repeat(121) })).toThrow(TypeError);
    expect(() => optionsTweak.addSlider(state, 'value', { min: 0, max: 10, reference: 'has space' })).toThrow(TypeError);
    const badColor = { color: 'red' };
    expect(() => optionsTweak.addColorPicker(badColor, 'color', {})).toThrow(TypeError);
  });

  test('falls back to a unique group id when two containers share an id', () => {
    const first = containerOf('Shared');
    first.id = 'shared';
    const second = containerOf('Shared');
    second.id = 'shared';
    const firstTweak = tweakOf(first, () => {});
    const secondTweak = tweakOf(second, () => {});
    firstTweak.addToggle({ on: true }, 'on', { label: 'On' });
    secondTweak.addToggle({ on: true }, 'on', { label: 'On' });

    const ids = registrations.slice(-2).map((entry) => entry.targets[0]?.groupId);
    expect(new Set(ids).size).toBe(2);
  });

  test('rejects a blank unit and blank select options', () => {
    const container = containerOf('Blank');
    const state = { value: 4, choice: 'a' };
    const tweak = tweakOf(container, () => {});

    expect(() => tweak.addSlider(state, 'value', { min: 0, max: 10, unit: '   ' })).toThrow(TypeError);
    expect(() => tweak.addSelect(state, 'choice', { options: ['   ', 'a'] })).toThrow(TypeError);
  });

  test('a preview updates the targets before calling onChange and an empty preview restores the start values', () => {
    const container = containerOf('Preview');
    const state = { radius: 8, shadow: true };
    let changes = 0;
    const tweak = tweakOf(container, () => { changes += 1; });
    tweak.addSlider(state, 'radius', { min: 0, max: 24 });
    tweak.addToggle(state, 'shadow', {});
    const ids = registrations.at(-1)?.targets[0]?.controls.map((control) => control.id) ?? [];
    const radiusId = ids[0];
    const shadowId = ids[1];
    if (radiusId === undefined || shadowId === undefined) throw new Error('the fixture lost its controls');

    previewListener?.({ [radiusId]: 14, [shadowId]: false });
    expect(state).toEqual({ radius: 14, shadow: false });
    expect(changes).toBe(1);

    previewListener?.({});
    expect(state).toEqual({ radius: 8, shadow: true });
    expect(changes).toBe(2);

    previewListener?.({ [radiusId]: 99, [shadowId]: 'yes' });
    expect(state).toEqual({ radius: 8, shadow: true });
    expect(changes).toBe(2);
  });

  test('the host can ask for the current registration again', () => {
    const container = containerOf('Resend');
    const state = { radius: 8 };
    const tweak = tweakOf(container, () => {});
    tweak.addSlider(state, 'radius', { min: 0, max: 24 });
    const before = registrations.length;
    resendListener?.();
    expect(registrations.length).toBe(before + 1);
    expect(registrations.at(-1)?.targets[0]?.controls[0]?.value).toBe(8);
  });

  test('a partial preview leaves controls it does not name alone', () => {
    const container = containerOf('Partial');
    const state = { a: 8, b: 4 };
    const tweak = tweakOf(container, () => {});
    tweak.addSlider(state, 'a', { min: 0, max: 100 });
    tweak.addSlider(state, 'b', { min: 0, max: 100 });
    const groupId = registrations.at(-1)?.targets[0]?.groupId ?? '';

    previewListener?.({ [`${groupId}:0`]: 42 });
    expect(state.a).toBe(42);
    previewListener?.({ [`${groupId}:1`]: 3 });
    expect(state.a).toBe(42);
    expect(state.b).toBe(3);
  });

  test('a throwing onChange rolls back a control touched by a preview', () => {
    const container = containerOf('Throw');
    const state = { first: 8, second: 4 };
    const tweak = tweakOf(container, () => { throw new Error('boom'); });
    tweak.addSlider(state, 'first', { min: 0, max: 24 });
    const groupId = registrations.at(-1)?.targets[0]?.groupId ?? '';
    previewListener?.({ [`${groupId}:1`]: 16 });

    expect(() => tweak.addSlider(state, 'second', { min: 0, max: 24 })).toThrow('boom');
    expect(registrations.at(-1)?.targets[0]?.controls.map((control) => control.id)).toEqual([`${groupId}:0`]);
  });

  test('an empty preview clears the cached draft for controls added later', () => {
    const container = containerOf('Reset');
    const state = { radius: 8 };
    const tweak = tweakOf(container, () => {});
    tweak.addSlider(state, 'radius', { min: 0, max: 24 });
    previewListener?.({ 'group-1:0': 16 });
    previewListener?.({});

    expect(state.radius).toBe(8);
  });

  test('a preview that arrived before its controls are added is replayed onto them', () => {
    const container = containerOf('Replay');
    container.id = 'replay-group';
    const state = { radius: 8 };
    const tweak = tweakOf(container, () => {});
    previewListener?.({ 'replay-group:0': 20 });
    tweak.addSlider(state, 'radius', { min: 0, max: 24 });
    expect(state.radius).toBe(20);
  });

  test('a carousel variant switch reports the visible flag and the active variant', async () => {
    const carousel = document.createElement('div');
    carousel.className = 'viz-carousel';
    const first = document.createElement('div');
    first.setAttribute('data-variant', 'Default');
    const second = document.createElement('div');
    second.setAttribute('data-variant', 'Empty');
    second.setAttribute('hidden', '');
    carousel.append(first, second);
    document.body.append(carousel);
    const container = containerOf('Card', first);
    const state = { shadow: true };
    const tweak = tweakOf(container, () => {});
    tweak.addToggle(state, 'shadow', { label: 'Shadow' });
    expect(updates.at(-1)?.activeVariant ?? registrations.at(-1)?.activeVariant).toBe('Default');

    first.setAttribute('hidden', '');
    second.removeAttribute('hidden');
    await settleMutations();

    expect(updates.at(-1)?.targets[0]?.visible).toBe(false);
    expect(updates.at(-1)?.activeVariant).toBe('Empty');
    expect(updates.at(-1)?.targets[0]?.controls).toHaveLength(1);
  });

  test('a direct variant child decides the active variant and visibility', () => {
    const carousel = document.createElement('div');
    carousel.className = 'viz-carousel';
    const first = document.createElement('div');
    first.setAttribute('data-variant', 'Default');
    first.setAttribute('hidden', '');
    const button = document.createElement('button');
    button.className = 'tr-button';
    button.setAttribute('data-variant', 'outline');
    first.append(button);
    const second = document.createElement('div');
    second.setAttribute('data-variant', 'Empty');
    carousel.append(first, second);
    document.body.append(carousel);
    const container = containerOf('Nested', button);
    const state = { shadow: true };
    const tweak = tweakOf(container, () => {});
    tweak.addToggle(state, 'shadow', { label: 'Shadow' });

    const registration = registrations.at(-1);
    expect(registration?.activeVariant).toBe('Empty');
    expect(registration?.targets[0]?.visible).toBe(false);
  });

  test('truncates a long container id and active variant to the contract limits', () => {
    const carousel = document.createElement('div');
    carousel.className = 'viz-carousel';
    const first = document.createElement('div');
    first.setAttribute('data-variant', 'v'.repeat(130));
    carousel.append(first);
    document.body.append(carousel);
    const container = containerOf('Long', first);
    container.id = 'x'.repeat(64);
    const state = { shadow: true };
    const tweak = tweakOf(container, () => {});
    tweak.addToggle(state, 'shadow', {});

    const registration = registrations.at(-1);
    expect(registration?.targets[0]?.groupId).toBe('x'.repeat(60));
    expect(registration?.activeVariant).toHaveLength(120);
  });

  test('rejects inherited and reserved target properties', () => {
    const container = containerOf('Own');
    const tweak = tweakOf(container, () => {});
    const inherited = Object.create({ inherited: true });
    const reserved = Object.create(null);
    reserved.constructor = true;

    expect(() => tweak.addToggle(inherited, 'inherited', {})).toThrow(TypeError);
    expect(() => tweak.addToggle(reserved, 'constructor', {})).toThrow(TypeError);
  });

  test('checks the registration size before touching the target or calling onChange', () => {
    const container = containerOf('Big');
    container.id = 'big-group';
    const options = Array.from({ length: 11 }, (_, index) => `${'中'.repeat(63)}${String.fromCharCode(0x4e00 + index)}`);
    const firstOption = options[0];
    const secondOption = options[1];
    if (!firstOption || !secondOption) throw new Error('the fixture lost its options');
    const targets = Array.from({ length: 6 }, () => ({ choice: firstOption }));
    let changes = 0;
    const tweak = tweakOf(container, () => { changes += 1; });
    for (let index = 0; index < 5; index += 1) {
      const target = targets[index];
      if (!target) throw new Error('the fixture lost a target');
      tweak.addSelect(target, 'choice', { options, label: '中'.repeat(120) });
    }
    expect(changes).toBe(0);

    previewListener?.({ 'big-group:5': secondOption });
    const last = targets[5];
    if (!last) throw new Error('the fixture lost its last target');
    expect(() => tweak.addSelect(last, 'choice', { options, label: '中'.repeat(120) })).toThrow(RangeError);
    expect(changes).toBe(0);
    expect(last.choice).toBe(firstOption);
  });

  test('restores a target value when the host registration throws', () => {
    installBridge({ registerFails: true });
    const container = containerOf('Throw bridge');
    container.id = 'throw-bridge';
    const state = { value: 4 };
    const tweak = tweakOf(container, () => {});
    previewListener?.({ 'throw-bridge:0': 10 });

    expect(() => tweak.addSlider(state, 'value', { min: 0, max: 20 })).toThrow('bridge down');
    expect(state.value).toBe(4);
  });

  test('ignores hidden changes that do not alter the group visibility', async () => {
    const carousel = document.createElement('div');
    carousel.className = 'viz-carousel';
    const first = document.createElement('div');
    first.setAttribute('data-variant', 'Default');
    const second = document.createElement('div');
    second.setAttribute('data-variant', 'Empty');
    second.setAttribute('hidden', '');
    carousel.append(first, second);
    document.body.append(carousel);
    const unrelated = document.createElement('div');
    document.body.append(unrelated);
    const container = containerOf('Card', first);
    const tweak = tweakOf(container, () => {});
    tweak.addToggle({ shadow: true }, 'shadow', {});
    const before = updates.length;

    unrelated.setAttribute('hidden', '');
    await settleMutations();
    expect(updates.length).toBe(before);

    first.setAttribute('hidden', '');
    second.removeAttribute('hidden');
    await settleMutations();
    expect(updates.length).toBe(before + 1);
    expect(updates.at(-1)?.activeVariant).toBe('Empty');
  });

  test('dispose disconnects the observer and clears the host registration', () => {
    const container = containerOf('Dispose');
    const state = { shadow: true };
    const tweak = tweakOf(container, () => {});
    tweak.addToggle(state, 'shadow', {});
    expect(previewListener).not.toBeNull();

    tweak.dispose();
    tweaks.splice(tweaks.indexOf(tweak), 1);
    expect(disposed).toHaveLength(1);
    expect(previewListener).toBeNull();
  });

  test('without a host bridge it stays unsupported and every call is a safe no-op', () => {
    Reflect.deleteProperty(globalThis, 'pialo');
    const container = containerOf('Standalone');
    const state = { radius: 8, color: 'not-a-color' };
    const tweak = new Tweak({ container, onChange: () => {} });

    expect(tweak.supported).toBe(false);
    expect(tweak.addSlider(state, 'radius', { min: 0, max: 4 })).toBe(tweak);
    expect(tweak.addColorPicker(state, 'color', {})).toBe(tweak);
    expect(registrations).toEqual([]);
    tweak.dispose();
  });
});
