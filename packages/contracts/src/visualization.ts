import type { WireJson } from "./domain.js";

export const VISUALIZATION_FENCE_LANGUAGE = "pialo-visualize";
export const VISUALIZATION_MAX_BYTES = 1_000_000;
export const VISUALIZATION_MAX_TITLE_LENGTH = 120;
export const VIZ_ASSETS_VERSION = "1.1.0";

export const SUPPORTED_VIZ_MODULES = [
  "charts",
  "widgets/calendar",
  "widgets/flame-chart",
  "widgets/stack-trace",
  "widgets/waterfall",
  "tweak",
] as const;

export type SupportedVizModule = (typeof SUPPORTED_VIZ_MODULES)[number];

export const VIZ_MODULE_SPECIFIER = new RegExp(`^@pialo/viz/(?:${SUPPORTED_VIZ_MODULES.join("|")})$`);

export const VIZ_MODULE_ASSET = {
  charts: "charts",
  "widgets/calendar": "widgets-calendar",
  "widgets/flame-chart": "widgets-flame-chart",
  "widgets/stack-trace": "widgets-stack-trace",
  "widgets/waterfall": "widgets-waterfall",
  tweak: "tweak",
} satisfies Record<SupportedVizModule, string>;

export type VisualizationMode = "regular" | "wide";

export interface VisualizationRef {
  path: string;
  title?: string;
  mode?: VisualizationMode;
}

export interface ExtractedVisualizationRef extends VisualizationRef {
  refIndex: number;
  startOffset: number;
  endOffset: number;
  raw: string;
}

export type VisualizationResolveResponse =
  | {
      status: "ready";
      html: string;
      title: string;
      mode: VisualizationMode;
      sourcePath: string;
      snapshotId: string;
      offlineOnly: boolean;
      vizAssetsVersion: string;
      hiddenImages?: Array<{ src: string; reason: string }>;
    }
  | { status: "missing" | "invalid" | "disabled"; reason: string };

interface FenceOpen {
  marker: "`" | "~";
  length: number;
  info: string;
}

interface LineSpan {
  start: number;
  end: number;
}

const THEMATIC_BREAK = /^([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^([-*+]|\d{1,9}[.)])(\s*)/;

export function parseVisualizationRefBlock(raw: string): VisualizationRef | null {
  const text = raw.trim();
  if (!text) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;

  const record = parsed;
  if (typeof record.path !== "string") return null;
  const path = record.path.trim();
  if (!isAbsoluteFilePath(path)) return null;

  const ref: VisualizationRef = { path };

  if (record.title !== undefined) {
    if (typeof record.title !== "string") return null;
    const title = record.title.trim();
    if (title.length > VISUALIZATION_MAX_TITLE_LENGTH) return null;
    if (title) ref.title = title;
  }

  if (record.mode !== undefined) {
    if (record.mode !== "regular" && record.mode !== "wide") return null;
    ref.mode = record.mode;
  }

  return ref;
}

export function extractVisualizationRefs(markdown: string, startRefIndex = 0): ExtractedVisualizationRef[] {
  const refs: ExtractedVisualizationRef[] = [];
  const lines = splitLines(markdown);
  let refIndex = startRefIndex;
  let listContentIndent: number | null = null;
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line) break;
    const text = lineText(markdown, line);
    if (isBlank(text)) {
      index += 1;
      continue;
    }

    const indent = indentWidth(text);
    const content = text.slice(indent);
    if (content.startsWith(">")) {
      if (listContentIndent !== null && indent < listContentIndent) listContentIndent = null;
      index += 1;
      continue;
    }

    const fence = indent <= 3 ? readFenceOpen(content) : null;
    if (fence) {
      if (listContentIndent !== null && indent < listContentIndent) listContentIndent = null;
      const closeIndex = findFenceClose(lines, markdown, index + 1, fence);
      const closeLine = lines[closeIndex];
      const endOffset = closeLine ? closeLine.end : markdown.length;
      const nestedInList = listContentIndent !== null && indent >= listContentIndent;
      if (!nestedInList && isVisualizationFence(fence)) {
        const bodyEnd = closeLine ? Math.max(line.end, closeLine.start - 1) : markdown.length;
        const body = markdown.slice(line.end + 1, bodyEnd);
        const ref = parseVisualizationRefBlock(body);
        if (ref) {
          refs.push({
            ...ref,
            refIndex,
            startOffset: line.start,
            endOffset,
            raw: markdown.slice(line.start, endOffset),
          });
          refIndex += 1;
        }
      }
      if (closeIndex === lines.length) break;
      index = closeIndex + 1;
      continue;
    }

    const marker = indent <= 3 ? readListMarker(content) : null;
    if (marker !== null) {
      listContentIndent = indent + marker;
      index += 1;
      continue;
    }
    if (listContentIndent !== null && indent < listContentIndent) listContentIndent = null;
    index += 1;
  }

  return refs;
}

export function extractVisualizationRefsFromBlocks(blocks: readonly string[]): ExtractedVisualizationRef[] {
  const refs: ExtractedVisualizationRef[] = [];
  for (const block of blocks) {
    for (const ref of extractVisualizationRefs(block, refs.length)) refs.push(ref);
  }
  return refs;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbsoluteFilePath(value: string): boolean {
  if (!value || value.includes("\u0000")) return false;
  if (value.startsWith("/")) return true;
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  return value.startsWith("\\\\");
}

function splitLines(source: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let start = 0;
  while (start <= source.length) {
    const newline = source.indexOf("\n", start);
    const end = newline === -1 ? source.length : newline;
    spans.push({ start, end });
    if (newline === -1) break;
    start = newline + 1;
  }
  return spans;
}

function lineText(source: string, span: LineSpan): string {
  const text = source.slice(span.start, span.end);
  return text.endsWith("\r") ? text.slice(0, -1) : text;
}

function isBlank(text: string): boolean {
  return text.trim() === "";
}

function indentWidth(text: string): number {
  let width = 0;
  while (text[width] === " ") width += 1;
  return width;
}

function readFenceOpen(content: string): FenceOpen | null {
  const marker = content[0];
  if (marker !== "`" && marker !== "~") return null;
  let length = 0;
  while (content[length] === marker) length += 1;
  if (length < 3) return null;
  const info = content.slice(length).trim();
  if (marker === "`" && info.includes("`")) return null;
  return { marker, length, info };
}

function readFenceClose(content: string, fence: FenceOpen): boolean {
  const indent = indentWidth(content);
  if (indent > 3) return false;
  const body = content.slice(indent);
  let length = 0;
  while (body[length] === fence.marker) length += 1;
  if (length < fence.length) return false;
  return body.slice(length).trim() === "";
}

function findFenceClose(lines: LineSpan[], markdown: string, from: number, fence: FenceOpen): number {
  for (let index = from; index < lines.length; index += 1) {
    const line = lines[index];
    if (line && readFenceClose(lineText(markdown, line), fence)) return index;
  }
  return lines.length;
}

function isVisualizationFence(fence: FenceOpen): boolean {
  if (!fence.info) return false;
  const [language = "", ...meta] = fence.info.split(/\s+/);
  if (language.toLowerCase() !== VISUALIZATION_FENCE_LANGUAGE) return false;
  return !meta.some((word) => word.toLowerCase() === "literal");
}

function readListMarker(content: string): number | null {
  if (THEMATIC_BREAK.test(content)) return null;
  const match = LIST_ITEM.exec(content);
  if (!match) return null;
  const [, marker = "", spacing = ""] = match;
  if (content.slice(marker.length + spacing.length) === "" && spacing.length === 0) return marker.length + 1;
  return marker.length + (spacing.length > 4 ? 1 : Math.max(spacing.length, 1));
}


export const VISUALIZATION_STATE_MAX_BYTES = 16 * 1024;
export const VISUALIZATION_TWEAK_MAX_TARGETS = 64;
export const VISUALIZATION_TWEAK_MAX_CONTROLS = 12;
export const VISUALIZATION_TWEAK_MAX_OPTIONS = 12;
export const VISUALIZATION_TWEAK_MAX_BYTES = 16 * 1024;
export const VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES = 16 * 1024;

const TWEAK_MAX_LABEL_LENGTH = 120;
const TWEAK_MAX_OPTION_LENGTH = 64;
const TWEAK_MAX_UNIT_LENGTH = 16;
const TWEAK_IDENTIFIER = /^[A-Za-z0-9_.-][A-Za-z0-9_.:-]{0,63}$/;
const TWEAK_HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export interface VisualizationWidgetStatePayload {
  modelContent: WireJson | null;
  privateContent: WireJson | null;
}

export interface VisualizationStateRecord {
  sessionId: string;
  entryId: string;
  refIndex: number;
  state: VisualizationWidgetStatePayload;
  revision: number;
  updatedAt: number;
}

export type TweakControlKind = "range" | "color" | "toggle" | "select";

export type TweakValue = string | number | boolean;

export interface TweakControlDefinition {
  id: string;
  kind: TweakControlKind;
  label: string;
  value: TweakValue;
  reference?: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

export interface TweakTargetSnapshot {
  groupId: string;
  title: string;
  visible: boolean;
  controls: TweakControlDefinition[];
}

export interface TweakRegistrationMessage {
  targets: TweakTargetSnapshot[];
  activeVariant: string | null;
}

export interface TweakDiffEntry {
  reference: string;
  group: string;
  kind: TweakControlKind;
  label: string;
  from: TweakValue;
  to: TweakValue;
}

export type VisualizationStateValidation =
  | { ok: true; data: VisualizationWidgetStatePayload }
  | { ok: false; errors: string[] };

export type TweakRegistrationValidation =
  | { ok: true; data: TweakRegistrationMessage }
  | { ok: false; errors: string[] };

const tagOf = (value: WireJson): string => Object.prototype.toString.call(value);

const isJsonRecord = (value: WireJson): value is Record<string, WireJson> => tagOf(value) === "[object Object]";

const isJsonString = (value: WireJson): value is string => tagOf(value) === "[object String]";

const isJsonNumber = (value: WireJson): value is number => tagOf(value) === "[object Number]" && Number.isFinite(value);

const isJsonBoolean = (value: WireJson): value is boolean => tagOf(value) === "[object Boolean]";

const isJsonArray = (value: WireJson): value is WireJson[] => Array.isArray(value);

const utf8Length = (text: string): number => {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
};

const stateBytes = (value: VisualizationWidgetStatePayload): number => utf8Length(JSON.stringify(value));

const registrationBytes = (value: TweakRegistrationMessage): number => utf8Length(JSON.stringify(value));

const readTweakText = (
  value: WireJson,
  path: string,
  limit: number,
  errors: string[],
): string | null => {
  if (!isJsonString(value) || value.trim() === "" || value.length > limit) {
    errors.push(`${path} must be a non-empty string of at most ${limit} characters`);
    return null;
  }
  return value;
};

const readFiniteNumber = (value: WireJson, path: string, errors: string[]): number | undefined => {
  if (value === null) return undefined;
  if (!isJsonNumber(value)) {
    errors.push(`${path} must be a finite number`);
    return undefined;
  }
  return value;
};

type WireJsonRead = { ok: true; value: WireJson } | { ok: false; error: string };

const RESERVED_WIRE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

const readWireJson = (value: WireJson, path: string, seen: Set<object>): WireJsonRead => {
  if (tagOf(value) === "[object Undefined]") return { ok: false, error: `${path} is undefined` };
  if (value === null) return { ok: true, value: null };
  if (isJsonString(value) || isJsonBoolean(value) || isJsonNumber(value)) return { ok: true, value };
  if (!isJsonArray(value) && !isJsonRecord(value)) {
    return { ok: false, error: `${path} is not JSON data` };
  }
  if (seen.has(value)) return { ok: false, error: `${path} is a circular reference` };
  seen.add(value);
  try {
    if (isJsonArray(value)) {
      const items: WireJson[] = [];
      for (const [index, item] of value.entries()) {
        const read = readWireJson(item, `${path}[${index}]`, seen);
        if (!read.ok) return read;
        items.push(read.value);
      }
      return { ok: true, value: items };
    }
    if (value.type === "image") return { ok: false, error: `${path} carries an image attachment` };
    const result: Record<string, WireJson> = {};
    for (const [key, item] of Object.entries(value)) {
      if (RESERVED_WIRE_KEYS.has(key)) return { ok: false, error: `${path}.${key} is a reserved key` };
      const read = readWireJson(item, `${path}.${key}`, seen);
      if (!read.ok) return read;
      Object.defineProperty(result, key, { value: read.value, enumerable: true, writable: true, configurable: true });
    }
    return { ok: true, value: result };
  } finally {
    seen.delete(value);
  }
};

export const validateVisualizationStatePayload = (input: WireJson): VisualizationStateValidation => {
  if (!isJsonRecord(input)) return { ok: false, errors: ["the widget state must be an object"] };
  const errors: string[] = [];
  const state: VisualizationWidgetStatePayload = { modelContent: null, privateContent: null };
  for (const key of ["modelContent", "privateContent"] as const) {
    if (!Object.hasOwn(input, key)) {
      errors.push(`${key} is required`);
      continue;
    }
    const value = input[key];
    if (value === null) continue;
    if (tagOf(value) === "[object Undefined]") {
      errors.push(`${key} is undefined`);
      continue;
    }
    const read = readWireJson(value, key, new Set());
    if (!read.ok) {
      errors.push(read.error);
      continue;
    }
    state[key] = read.value;
  }
  if (errors.length > 0) return { ok: false, errors };
  if (stateBytes(state) > VISUALIZATION_STATE_MAX_BYTES) {
    return { ok: false, errors: [`the widget state is limited to ${VISUALIZATION_STATE_MAX_BYTES} bytes`] };
  }
  return { ok: true, data: state };
};

const isTweakKind = (value: WireJson): value is TweakControlKind => (
  value === "range" || value === "color" || value === "toggle" || value === "select"
);

const readTweakControl = (input: WireJson, path: string, errors: string[]): TweakControlDefinition | null => {
  if (!isJsonRecord(input)) {
    errors.push(`${path} must be an object`);
    return null;
  }
  const before = errors.length;
  const id = input.id;
  if (!isJsonString(id) || !TWEAK_IDENTIFIER.test(id)) errors.push(`${path}.id must be a safe identifier`);
  const kind = input.kind;
  if (!isTweakKind(kind)) {
    errors.push(`${path}.kind must be range, color, toggle or select`);
    return null;
  }
  const label = readTweakText(input.label ?? null, `${path}.label`, TWEAK_MAX_LABEL_LENGTH, errors);
  const reference = input.reference ?? null;
  if (reference !== null && (!isJsonString(reference) || !TWEAK_IDENTIFIER.test(reference))) {
    errors.push(`${path}.reference must be a safe identifier`);
  }
  const value = input.value;
  const control: TweakControlDefinition = {
    id: isJsonString(id) ? id : "",
    kind,
    label: label ?? "",
    value: true,
  };
  if (kind === "range") {
    if (!isJsonNumber(value)) {
      errors.push(`${path}.value must be a finite number`);
    } else {
      const min = readFiniteNumber(input.min ?? null, `${path}.min`, errors);
      const max = readFiniteNumber(input.max ?? null, `${path}.max`, errors);
      const step = readFiniteNumber(input.step ?? null, `${path}.step`, errors);
      if (min !== undefined && max !== undefined && min > max) errors.push(`${path}.min must not exceed ${path}.max`);
      if (step !== undefined && step <= 0) errors.push(`${path}.step must be positive`);
      if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
        errors.push(`${path}.value is outside ${path}.min and ${path}.max`);
      }
      control.value = value;
      if (min !== undefined) control.min = min;
      if (max !== undefined) control.max = max;
      if (step !== undefined && step > 0) control.step = step;
    }
    if (Object.hasOwn(input, "unit")) {
      const unit = readTweakText(input.unit ?? null, `${path}.unit`, TWEAK_MAX_UNIT_LENGTH, errors);
      if (unit !== null) control.unit = unit;
    }
  } else if (kind === "color") {
    if (!isJsonString(value) || !TWEAK_HEX_COLOR.test(value)) {
      errors.push(`${path}.value must be a #RGB, #RRGGBB or #RRGGBBAA color`);
    } else {
      control.value = value;
    }
  } else if (kind === "toggle") {
    if (!isJsonBoolean(value)) {
      errors.push(`${path}.value must be a boolean`);
    } else {
      control.value = value;
    }
  } else {
    const options = input.options;
    const parsedOptions: string[] = [];
    if (!isJsonArray(options) || options.length === 0 || options.length > VISUALIZATION_TWEAK_MAX_OPTIONS) {
      errors.push(`${path}.options must hold 1 to ${VISUALIZATION_TWEAK_MAX_OPTIONS} options`);
    } else {
      for (const [index, option] of options.entries()) {
        const parsed = readTweakText(option, `${path}.options[${index}]`, TWEAK_MAX_OPTION_LENGTH, errors);
        if (parsed === null) continue;
        if (parsedOptions.includes(parsed)) errors.push(`${path}.options[${index}] is duplicated`);
        parsedOptions.push(parsed);
      }
      if (!isJsonString(value) || !parsedOptions.includes(value)) {
        errors.push(`${path}.value must be one of ${path}.options`);
      } else {
        control.value = value;
      }
    }
    control.options = parsedOptions;
  }
  if (isJsonString(reference) && TWEAK_IDENTIFIER.test(reference)) control.reference = reference;
  return errors.length === before ? control : null;
};

const readTweakTarget = (input: WireJson, path: string, errors: string[]): TweakTargetSnapshot | null => {
  if (!isJsonRecord(input)) {
    errors.push(`${path} must be an object`);
    return null;
  }
  const before = errors.length;
  const groupId = input.groupId;
  if (!isJsonString(groupId) || !TWEAK_IDENTIFIER.test(groupId)) errors.push(`${path}.groupId must be a safe identifier`);
  const title = readTweakText(input.title ?? null, `${path}.title`, TWEAK_MAX_LABEL_LENGTH, errors);
  const visible = input.visible;
  if (!isJsonBoolean(visible)) errors.push(`${path}.visible must be a boolean`);
  const controls: TweakControlDefinition[] = [];
  const rawControls = input.controls;
  if (!isJsonArray(rawControls) || rawControls.length > VISUALIZATION_TWEAK_MAX_CONTROLS) {
    errors.push(`${path}.controls must hold at most ${VISUALIZATION_TWEAK_MAX_CONTROLS} controls`);
  } else {
    for (const [index, control] of rawControls.entries()) {
      const parsed = readTweakControl(control, `${path}.controls[${index}]`, errors);
      if (parsed !== null) controls.push(parsed);
    }
  }
  if (errors.length !== before) return null;
  return {
    groupId: isJsonString(groupId) ? groupId : "",
    title: title ?? "",
    visible: visible === true,
    controls,
  };
};

export const validateTweakRegistration = (input: WireJson): TweakRegistrationValidation => {
  if (!isJsonRecord(input)) return { ok: false, errors: ["the tweak registration must be an object"] };
  const errors: string[] = [];
  const activeVariant = input.activeVariant ?? null;
  if (activeVariant !== null && (!isJsonString(activeVariant) || activeVariant.length > TWEAK_MAX_LABEL_LENGTH)) {
    errors.push(`activeVariant must be null or a string of at most ${TWEAK_MAX_LABEL_LENGTH} characters`);
  }
  const targets: TweakTargetSnapshot[] = [];
  const rawTargets = input.targets;
  if (!isJsonArray(rawTargets) || rawTargets.length > VISUALIZATION_TWEAK_MAX_TARGETS) {
    errors.push(`targets must hold at most ${VISUALIZATION_TWEAK_MAX_TARGETS} containers`);
  } else {
    const seenGroupIds = new Set<string>();
    for (const [index, target] of rawTargets.entries()) {
      const parsed = readTweakTarget(target, `targets[${index}]`, errors);
      if (parsed === null) continue;
      if (seenGroupIds.has(parsed.groupId)) errors.push(`targets[${index}].groupId repeats ${parsed.groupId}`);
      seenGroupIds.add(parsed.groupId);
      targets.push(parsed);
    }
  }
  const seenControlIds = new Set<string>();
  for (const [targetIndex, target] of targets.entries()) {
    for (const [controlIndex, control] of target.controls.entries()) {
      if (seenControlIds.has(control.id)) errors.push(`targets[${targetIndex}].controls[${controlIndex}].id repeats ${control.id}`);
      seenControlIds.add(control.id);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  const registration: TweakRegistrationMessage = {
    targets,
    activeVariant: isJsonString(activeVariant) ? activeVariant : null,
  };
  if (registrationBytes(registration) > VISUALIZATION_TWEAK_MAX_BYTES) {
    return { ok: false, errors: [`the tweak registration is limited to ${VISUALIZATION_TWEAK_MAX_BYTES} bytes`] };
  }
  return { ok: true, data: registration };
};
