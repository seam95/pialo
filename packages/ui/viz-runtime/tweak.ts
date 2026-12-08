const MAX_CONTROLS = 12;
const MAX_OPTIONS = 12;
const MAX_CONTAINERS = 64;
const MAX_BYTES = 16 * 1024;
const MAX_LABEL_LENGTH = 120;
const MAX_OPTION_LENGTH = 64;
const MAX_UNIT_LENGTH = 16;
const MAX_GROUP_ID_LENGTH = 60;
const MAX_VARIANT_LENGTH = 120;
const IDENTIFIER = /^[A-Za-z0-9_.-][A-Za-z0-9_.:-]{0,63}$/;
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RESERVED_PROPERTIES = new Set(['__proto__', 'constructor', 'prototype']);

type TweakValue = string | number | boolean;
type TweakKind = 'range' | 'color' | 'toggle' | 'select';
type TweakTarget = Record<string, TweakValue>;

interface TweakControlPayload {
  id: string;
  kind: TweakKind;
  label: string;
  value: TweakValue;
  reference?: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

interface TweakTargetPayload {
  groupId: string;
  title: string;
  visible: boolean;
  controls: TweakControlPayload[];
}

interface TweakRegistrationPayload {
  targets: TweakTargetPayload[];
  activeVariant: string | null;
}

interface TweakBridge {
  register: (payload: TweakRegistrationPayload) => void;
  update: (payload: TweakRegistrationPayload) => void;
  dispose: (groupId: string) => void;
  subscribe: (listener: (preview: Record<string, TweakValue>) => void) => () => void;
  resend: (listener: () => void) => () => void;
}

interface PialoGlobal {
  tweak?: Partial<TweakBridge>;
}

export interface TweakOptions {
  container: Element;
  onChange: () => void;
}

export interface TweakSliderOptions {
  min: number;
  max: number;
  step?: number;
  unit?: string;
  label?: string;
  reference?: string;
}

export interface TweakLabelOptions {
  label?: string;
  reference?: string;
}

export interface TweakSelectOptions extends TweakLabelOptions {
  options: string[];
}

interface ControlRecord {
  payload: TweakControlPayload;
  target: TweakTarget;
  prop: string;
  initial: TweakValue;
}

interface ControlDraft {
  kind: TweakKind;
  label: string;
  value: TweakValue;
  reference?: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

interface VisibilityState {
  visible: boolean;
  activeVariant: string | null;
}

const tagOf = (value: TweakValue | undefined): string => Object.prototype.toString.call(value);

const isNumber = (value: TweakValue | undefined): value is number => (
  tagOf(value) === '[object Number]' && Number.isFinite(value)
);

const isString = (value: TweakValue | undefined): value is string => tagOf(value) === '[object String]';

const isBoolean = (value: TweakValue | undefined): value is boolean => tagOf(value) === '[object Boolean]';

const isBridge = (value: Partial<TweakBridge> | undefined): value is TweakBridge => (
  value !== undefined
  && Object.prototype.toString.call(value.register) === '[object Function]'
  && Object.prototype.toString.call(value.update) === '[object Function]'
  && Object.prototype.toString.call(value.dispose) === '[object Function]'
  && Object.prototype.toString.call(value.subscribe) === '[object Function]'
  && Object.prototype.toString.call(value.resend) === '[object Function]'
);

// SAFETY: the sandbox bootstrap installs `pialo` on the window before any fragment module runs.
const globalScope = globalThis as typeof globalThis & { pialo?: PialoGlobal };

const bridgeOf = (): TweakBridge | null => {
  const tweak = globalScope.pialo?.tweak;
  return isBridge(tweak) ? tweak : null;
};

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

const labelOf = (value: string | undefined, fallback: string): string => {
  const label = value?.trim() ?? '';
  if (label.length > MAX_LABEL_LENGTH) throw new TypeError(`A tweak label is limited to ${MAX_LABEL_LENGTH} characters`);
  return label === '' ? fallback.slice(0, MAX_LABEL_LENGTH) : label;
};

const assertTarget = (target: TweakTarget, prop: string): void => {
  if (RESERVED_PROPERTIES.has(prop) || !Object.hasOwn(target, prop)) {
    throw new TypeError(`The tweak target ${prop} must be an own, non-reserved property`);
  }
};

const referenceOf = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  if (!IDENTIFIER.test(value)) throw new TypeError('A tweak reference must be a safe identifier');
  return value;
};

const unitOf = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  if (value.trim() === '' || value.length > MAX_UNIT_LENGTH) throw new TypeError(`A tweak unit is limited to ${MAX_UNIT_LENGTH} characters`);
  return value;
};

const optionListOf = (options: string[]): string[] => {
  if (!Array.isArray(options) || options.length === 0 || options.length > MAX_OPTIONS) {
    throw new RangeError(`A tweak select holds 1 to ${MAX_OPTIONS} options`);
  }
  const unique: string[] = [];
  for (const option of options) {
    if (!isString(option) || option.trim() === '' || option.length > MAX_OPTION_LENGTH) {
      throw new TypeError(`A tweak option is limited to ${MAX_OPTION_LENGTH} characters`);
    }
    if (unique.includes(option)) throw new TypeError('A tweak select cannot repeat an option');
    unique.push(option);
  }
  return unique;
};

const groupTitleOf = (container: Element, fallback: string): string => {
  const labelled = container.getAttribute('aria-label') ?? container.getAttribute('data-viz-tweak-title') ?? '';
  const title = labelled.trim().slice(0, MAX_LABEL_LENGTH);
  return title === '' ? fallback : title;
};

let groupSequence = 0;
const activeContainers = new Set<string>();

export class Tweak {
  private readonly bridge: TweakBridge | null;
  private readonly container: Element;
  private readonly groupId: string;
  private readonly title: string;
  private readonly onChange: () => void;
  private controls: ControlRecord[] = [];
  private observer: MutationObserver | null = null;
  private unsubscribe: (() => void) | null = null;
  private resendUnsubscribe: (() => void) | null = null;
  private lastPreview: Record<string, TweakValue> | null = null;
  private lastReported: VisibilityState | null = null;
  private disposed = false;

  constructor({ container, onChange }: TweakOptions) {
    this.bridge = bridgeOf();
    this.container = container;
    this.onChange = onChange;
    groupSequence += 1;
    let candidate = container.id === '' ? `group-${groupSequence}` : container.id.slice(0, MAX_GROUP_ID_LENGTH);
    while (!IDENTIFIER.test(candidate) || activeContainers.has(candidate)) {
      groupSequence += 1;
      candidate = `group-${groupSequence}`;
    }
    this.groupId = candidate;
    this.title = groupTitleOf(container, this.groupId);
    if (this.bridge === null) return;
    if (activeContainers.size >= MAX_CONTAINERS) {
      throw new RangeError(`A page holds at most ${MAX_CONTAINERS} tweak containers`);
    }
    activeContainers.add(this.groupId);
    this.unsubscribe = this.bridge.subscribe((preview) => {
      this.lastPreview = preview;
      this.applyPreview(preview);
    });
    this.resendUnsubscribe = this.bridge.resend(() => this.publishQuiet('register'));
    this.observer = new MutationObserver(() => {
      if (this.controls.length === 0) return;
      const next = this.readVisibility();
      const previous = this.lastReported;
      if (previous !== null && previous.visible === next.visible && previous.activeVariant === next.activeVariant) return;
      this.publish('update');
    });
    this.observer.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden'],
    });
  }

  get supported(): boolean {
    return this.bridge !== null;
  }

  addSlider(target: TweakTarget, prop: string, options: TweakSliderOptions): this {
    if (this.bridge === null || this.disposed) return this;
    assertTarget(target, prop);
    if (!isNumber(target[prop])) throw new TypeError(`The slider target ${prop} must be a finite number`);
    if (!isNumber(options.min) || !isNumber(options.max) || options.min > options.max) {
      throw new TypeError('A slider needs a finite min and max with min <= max');
    }
    if (options.step !== undefined && (!isNumber(options.step) || options.step <= 0)) {
      throw new TypeError('A slider step must be a positive number');
    }
    const value = target[prop];
    if (value < options.min || value > options.max) {
      throw new TypeError(`The slider target ${prop} starts outside its range`);
    }
    const draft: ControlDraft = {
      kind: 'range',
      label: labelOf(options.label, prop),
      value,
      min: options.min,
      max: options.max,
    };
    if (options.step !== undefined) draft.step = options.step;
    if (options.unit !== undefined) {
      const unit = unitOf(options.unit);
      if (unit !== undefined) draft.unit = unit;
    }
    if (options.reference !== undefined) {
      const reference = referenceOf(options.reference);
      if (reference !== undefined) draft.reference = reference;
    }
    return this.addControl(target, prop, draft);
  }

  addColorPicker(target: TweakTarget, prop: string, options: TweakLabelOptions = {}): this {
    if (this.bridge === null || this.disposed) return this;
    assertTarget(target, prop);
    const value = target[prop];
    if (!isString(value) || !HEX_COLOR.test(value)) {
      throw new TypeError(`The color target ${prop} must start as a #RGB, #RRGGBB or #RRGGBBAA color`);
    }
    const draft: ControlDraft = { kind: 'color', label: labelOf(options.label, prop), value };
    if (options.reference !== undefined) {
      const reference = referenceOf(options.reference);
      if (reference !== undefined) draft.reference = reference;
    }
    return this.addControl(target, prop, draft);
  }

  addToggle(target: TweakTarget, prop: string, options: TweakLabelOptions = {}): this {
    if (this.bridge === null || this.disposed) return this;
    assertTarget(target, prop);
    const value = target[prop];
    if (!isBoolean(value)) throw new TypeError(`The toggle target ${prop} must start as a boolean`);
    const draft: ControlDraft = { kind: 'toggle', label: labelOf(options.label, prop), value };
    if (options.reference !== undefined) {
      const reference = referenceOf(options.reference);
      if (reference !== undefined) draft.reference = reference;
    }
    return this.addControl(target, prop, draft);
  }

  addSelect(target: TweakTarget, prop: string, options: TweakSelectOptions): this {
    if (this.bridge === null || this.disposed) return this;
    assertTarget(target, prop);
    const list = optionListOf(options.options);
    const value = target[prop];
    if (!isString(value) || !list.includes(value)) {
      throw new TypeError(`The select target ${prop} must start as one of its options`);
    }
    const draft: ControlDraft = { kind: 'select', label: labelOf(options.label, prop), value, options: list };
    if (options.reference !== undefined) {
      const reference = referenceOf(options.reference);
      if (reference !== undefined) draft.reference = reference;
    }
    return this.addControl(target, prop, draft);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.observer?.disconnect();
    this.observer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.resendUnsubscribe?.();
    this.resendUnsubscribe = null;
    if (this.bridge !== null) {
      activeContainers.delete(this.groupId);
      this.bridge.dispose(this.groupId);
    }
    this.controls = [];
  }

  private addControl(target: TweakTarget, prop: string, draft: ControlDraft): this {
    if (this.bridge === null || this.disposed) return this;
    if (this.controls.length >= MAX_CONTROLS) throw new RangeError(`A tweak container holds at most ${MAX_CONTROLS} controls`);
    const payload: TweakControlPayload = {
      id: `${this.groupId}:${this.controls.length}`,
      kind: draft.kind,
      label: draft.label,
      value: draft.value,
    };
    if (draft.reference !== undefined) payload.reference = draft.reference;
    if (draft.options !== undefined) payload.options = draft.options;
    if (draft.min !== undefined) payload.min = draft.min;
    if (draft.max !== undefined) payload.max = draft.max;
    if (draft.step !== undefined) payload.step = draft.step;
    if (draft.unit !== undefined) payload.unit = draft.unit;
    const record: ControlRecord = { payload, target, prop, initial: draft.value };
    const visibility = this.readVisibility();
    const nextPayload = this.buildPayload([...this.controls, record], visibility);
    if (byteLength(JSON.stringify(nextPayload)) > MAX_BYTES) {
      throw new RangeError(`A tweak registration is limited to ${MAX_BYTES} bytes`);
    }
    this.controls.push(record);
    try {
      if (this.lastPreview !== null) this.applyPreview(this.lastPreview);
      this.publish('register');
    } catch (error) {
      this.controls.pop();
      target[prop] = record.initial;
      this.publishQuiet('register');
      throw error;
    }
    return this;
  }

  private publish(kind: 'register' | 'update'): void {
    const visibility = this.readVisibility();
    const payload = this.buildPayload(this.controls, visibility);
    if (byteLength(JSON.stringify(payload)) > MAX_BYTES) {
      throw new RangeError(`A tweak registration is limited to ${MAX_BYTES} bytes`);
    }
    this.send(kind, payload);
    this.lastReported = visibility;
  }

  private publishQuiet(kind: 'register' | 'update'): void {
    try {
      const visibility = this.readVisibility();
      this.send(kind, this.buildPayload(this.controls, visibility));
      this.lastReported = visibility;
    } catch {
      return;
    }
  }

  private send(kind: 'register' | 'update', payload: TweakRegistrationPayload): void {
    if (this.bridge === null) return;
    if (kind === 'register') this.bridge.register(payload);
    else this.bridge.update(payload);
  }

  private buildPayload(
    controls: readonly ControlRecord[],
    visibility: VisibilityState,
  ): TweakRegistrationPayload {
    return {
      targets: [{
        groupId: this.groupId,
        title: this.title,
        visible: visibility.visible,
        controls: controls.map((record) => ({ ...record.payload })),
      }],
      activeVariant: visibility.activeVariant,
    };
  }

  private readVisibility(): VisibilityState {
    return { visible: this.visible(), activeVariant: this.activeVariant() };
  }

  private isHidden(element: Element | null): boolean {
    let node = element;
    while (node !== null) {
      if (node.hasAttribute('hidden')) return true;
      node = node.parentElement;
    }
    return false;
  }

  private variantOf(carousel: Element): Element | null {
    let element: Element | null = this.container;
    while (element !== null && element !== carousel) {
      if (element.parentElement === carousel && element.hasAttribute('data-variant')) return element;
      element = element.parentElement;
    }
    return null;
  }

  private visible(): boolean {
    const carousel = this.container.closest('.viz-carousel');
    if (carousel === null) return true;
    const variant = this.variantOf(carousel);
    return variant === null || !this.isHidden(variant);
  }

  private activeVariant(): string | null {
    const carousel = this.container.closest('.viz-carousel');
    if (carousel === null || this.isHidden(carousel)) return null;
    for (const child of carousel.children) {
      if (!child.hasAttribute('data-variant') || this.isHidden(child)) continue;
      const value = child.getAttribute('data-variant') ?? '';
      if (value !== '') return value.slice(0, MAX_VARIANT_LENGTH);
    }
    return null;
  }

  private applyPreview(preview: Record<string, TweakValue>): void {
    if (this.disposed) return;
    const empty = Object.keys(preview).length === 0;
    let changed = false;
    for (const record of this.controls) {
      const next = preview[record.payload.id];
      if (next === undefined && !empty) continue;
      const value = next === undefined ? record.initial : this.previewValue(record.payload, next);
      if (value === undefined || record.target[record.prop] === value) continue;
      record.target[record.prop] = value;
      changed = true;
    }
    if (changed) this.onChange();
  }

  private previewValue(payload: TweakControlPayload, value: TweakValue): TweakValue | undefined {
    if (payload.kind === 'range') {
      if (!isNumber(value)) return undefined;
      if ((payload.min !== undefined && value < payload.min) || (payload.max !== undefined && value > payload.max)) return undefined;
      return value;
    }
    if (payload.kind === 'color') return isString(value) && HEX_COLOR.test(value) ? value : undefined;
    if (payload.kind === 'toggle') return isBoolean(value) ? value : undefined;
    return isString(value) && (payload.options ?? []).includes(value) ? value : undefined;
  }
}

