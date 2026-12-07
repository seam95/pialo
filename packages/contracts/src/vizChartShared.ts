import type { WireJson } from "./domain.js";
import type { Scalar } from "./vizCharts.js";

export type JsonObject = { [key: string]: WireJson };

export const MAX_ROWS = 2_000;
export const MAX_COLORS = 40;
export const MAX_TOOLTIP_FIELDS = 8;
export const MAX_LABEL_LENGTH = 120;
export const MAX_TITLE_LENGTH = 200;
export const MAX_SUBTITLE_LENGTH = 300;
export const MIN_HEIGHT = 120;
export const MAX_HEIGHT = 800;
export const MAX_BINS = 100;
export const MAX_REFERENCES = 20;
export const MAX_ANNOTATIONS = 20;
export const MAX_ID_LENGTH = 64;

export const RESERVED_COLUMNS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
export const VALUE_STYLES: ReadonlySet<string> = new Set(["number", "percent", "currency", "bytes", "duration"]);

export const tagOf = (value: WireJson): string => Object.prototype.toString.call(value);

export const isJsonObject = (value: WireJson): value is JsonObject => tagOf(value) === "[object Object]";

export const isJsonArray = (value: WireJson): value is WireJson[] => Array.isArray(value);

export const isStringValue = (value: WireJson): value is string => tagOf(value) === "[object String]";

export const isNumberValue = (value: WireJson): value is number => (
  tagOf(value) === "[object Number]" && Number.isFinite(value)
);

export const isBooleanValue = (value: WireJson): value is boolean => tagOf(value) === "[object Boolean]";

export const isScalar = (value: WireJson): value is Scalar => (
  value === null || isStringValue(value) || isNumberValue(value) || isBooleanValue(value)
);


export const addError = (errors: string[], path: string, message: string): void => {
  errors.push(`${path}: ${message}`);
};

export const unknownKeys = (record: JsonObject, allowed: readonly string[]): string[] => {
  const known = new Set(allowed);
  return Object.keys(record).filter((key) => !known.has(key));
};

export const reportUnknownKeys = (record: JsonObject, allowed: readonly string[], path: string, errors: string[]): void => {
  for (const key of unknownKeys(record, allowed)) addError(errors, `${path}.${key}`, "unknown field");
};

