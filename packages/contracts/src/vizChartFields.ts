import type { ChartAnnotation, ChartColors, ChartSort, NumberFormatFields, ReferenceBand, ReferenceLine, References, Uncertainty, ValueFormat } from "./vizCharts.js";
import type { JsonObject } from "./vizChartShared.js";
import {
  MAX_ANNOTATIONS, MAX_COLORS, MAX_ID_LENGTH, MAX_LABEL_LENGTH, MAX_REFERENCES,
  MAX_TOOLTIP_FIELDS, MAX_HEIGHT, MIN_HEIGHT, VALUE_STYLES,
  addError, isBooleanValue, isJsonArray, isJsonObject, isNumberValue, isStringValue, reportUnknownKeys,
} from "./vizChartShared.js";

export const readOptionalString = (
  record: JsonObject,
  key: string,
  path: string,
  errors: string[],
  maxLength: number,
): string | undefined => {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!isStringValue(value)) {
    addError(errors, `${path}.${key}`, "expected a string");
    return undefined;
  }
  const text = value.trim();
  if (text === "") {
    addError(errors, `${path}.${key}`, "expected a non-empty string");
    return undefined;
  }
  if (text.length > maxLength) {
    addError(errors, `${path}.${key}`, `expected at most ${maxLength} characters`);
    return undefined;
  }
  return text;
};

export const readOptionalBoolean = (record: JsonObject, key: string, path: string, errors: string[]): boolean | undefined => {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!isBooleanValue(value)) {
    addError(errors, `${path}.${key}`, "expected a boolean");
    return undefined;
  }
  return value;
};

export const readOptionalNumber = (
  record: JsonObject,
  key: string,
  path: string,
  errors: string[],
  minimum: number,
  maximum: number,
): number | undefined => {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!isNumberValue(value)) {
    addError(errors, `${path}.${key}`, "expected a finite number");
    return undefined;
  }
  if (value < minimum || value > maximum) {
    addError(errors, `${path}.${key}`, `expected a number between ${minimum} and ${maximum}`);
    return undefined;
  }
  return value;
};

export const readHeight = (record: JsonObject, path: string, errors: string[]): number | undefined => {
  const value = record.height;
  if (value === undefined) return undefined;
  if (!isNumberValue(value) || !Number.isInteger(value)) {
    addError(errors, `${path}.height`, `expected an integer between ${MIN_HEIGHT} and ${MAX_HEIGHT}`);
    return undefined;
  }
  if (value < MIN_HEIGHT || value > MAX_HEIGHT) {
    addError(errors, `${path}.height`, `expected an integer between ${MIN_HEIGHT} and ${MAX_HEIGHT}`);
    return undefined;
  }
  return value;
};

export const readId = (record: JsonObject, path: string, errors: string[]): string | undefined => {
  const id = readOptionalString(record, "id", path, errors, MAX_ID_LENGTH);
  if (id === undefined) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
    addError(errors, `${path}.id`, "expected letters, digits, dots, underscores or dashes");
    return undefined;
  }
  return id;
};

export const isValidColor = (value: string): boolean => (
  /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value)
  || /^var\(--[a-z0-9-]+\)$/.test(value)
);

export const readColors = (record: JsonObject, path: string, errors: string[]): ChartColors | undefined => {
  const value = record.colors;
  if (value === undefined) return undefined;
  if (!isJsonArray(value)) {
    addError(errors, `${path}.colors`, "expected an array of colors");
    return undefined;
  }
  if (value.length === 0 || value.length > MAX_COLORS) {
    addError(errors, `${path}.colors`, `expected between 1 and ${MAX_COLORS} colors`);
    return undefined;
  }
  const colors: string[] = [];
  let valid = true;
  for (const [index, entry] of value.entries()) {
    if (!isStringValue(entry) || !isValidColor(entry)) {
      addError(errors, `${path}.colors[${index}]`, "expected a hex color or var(--token)");
      valid = false;
      continue;
    }
    colors.push(entry);
  }
  return valid ? colors : undefined;
};

export const readValueFormat = (record: JsonObject, path: string, errors: string[]): ValueFormat | undefined => {
  const value = record.valueFormat;
  if (value === undefined) return undefined;
  if (!isJsonObject(value)) {
    addError(errors, `${path}.valueFormat`, "expected an object");
    return undefined;
  }
  reportUnknownKeys(value, ["style", "decimals", "min", "max", "compact", "currency", "unit"], `${path}.valueFormat`, errors);
  const style = value.style;
  if (!isStringValue(style) || !VALUE_STYLES.has(style)) {
    addError(errors, `${path}.valueFormat.style`, "expected number, percent, currency, bytes or duration");
    return undefined;
  }
  if (style !== "currency" && value.currency !== undefined) {
    addError(errors, `${path}.valueFormat.currency`, "only a currency format takes a currency code");
  }
  if (style !== "duration" && value.unit !== undefined) {
    addError(errors, `${path}.valueFormat.unit`, "only a duration format takes a unit");
  }

  const fields: NumberFormatFields = {};
  const decimals = value.decimals;
  if (decimals !== undefined) {
    if (!isNumberValue(decimals) || !Number.isInteger(decimals) || decimals < 0 || decimals > 6) {
      addError(errors, `${path}.valueFormat.decimals`, "expected an integer between 0 and 6");
    } else {
      fields.decimals = decimals;
    }
  }
  const minimum = value.min;
  if (minimum !== undefined) {
    if (!isNumberValue(minimum)) addError(errors, `${path}.valueFormat.min`, "expected a finite number");
    else fields.min = minimum;
  }
  const maximum = value.max;
  if (maximum !== undefined) {
    if (!isNumberValue(maximum)) addError(errors, `${path}.valueFormat.max`, "expected a finite number");
    else fields.max = maximum;
  }
  if (fields.min !== undefined && fields.max !== undefined && fields.min > fields.max) {
    addError(errors, `${path}.valueFormat.min`, "min must not exceed max");
  }
  const compact = value.compact;
  if (compact !== undefined) {
    if (!isBooleanValue(compact)) addError(errors, `${path}.valueFormat.compact`, "expected a boolean");
    else fields.compact = compact;
  }

  if (style === "currency") {
    const currency = value.currency;
    if (!isStringValue(currency) || !/^[A-Z]{3}$/.test(currency)) {
      addError(errors, `${path}.valueFormat.currency`, "expected a three-letter uppercase currency code");
      return undefined;
    }
    return { style: "currency", currency, ...fields };
  }
  if (style === "duration") {
    const unit = value.unit;
    if (unit !== undefined && unit !== "ms" && unit !== "s") {
      addError(errors, `${path}.valueFormat.unit`, "expected ms or s");
      return undefined;
    }
    return unit === undefined ? { style: "duration", ...fields } : { style: "duration", unit, ...fields };
  }
  if (style === "percent") return { style: "percent", ...fields };
  if (style === "bytes") return { style: "bytes", ...fields };
  return { style: "number", ...fields };
};

export const readReferences = (
  record: JsonObject,
  path: string,
  errors: string[],
): Pick<References, "referenceLines" | "referenceBands" | "annotations"> => {
  const references: Pick<References, "referenceLines" | "referenceBands" | "annotations"> = {};

  const lines = record.referenceLines;
  if (lines !== undefined) {
    if (!isJsonArray(lines) || lines.length > MAX_REFERENCES) {
      addError(errors, `${path}.referenceLines`, `expected at most ${MAX_REFERENCES} reference lines`);
    } else {
      const parsed: ReferenceLine[] = [];
      let valid = true;
      for (const [index, entry] of lines.entries()) {
        const linePath = `${path}.referenceLines[${index}]`;
        if (!isJsonObject(entry)) {
          addError(errors, linePath, "expected an object");
          valid = false;
          continue;
        }
        reportUnknownKeys(entry, ["axis", "value", "label"], linePath, errors);
        if (entry.axis !== "x" && entry.axis !== "y") {
          addError(errors, `${linePath}.axis`, "expected x or y");
          valid = false;
          continue;
        }
        const axis = entry.axis;
        const lineValue = entry.value;
        if (axis === "y") {
          if (!isNumberValue(lineValue)) {
            addError(errors, `${linePath}.value`, "expected a finite number");
            valid = false;
            continue;
          }
          const label = readOptionalString(entry, "label", linePath, errors, MAX_LABEL_LENGTH);
          parsed.push(label === undefined ? { axis, value: lineValue } : { axis, value: lineValue, label });
          continue;
        }
        if (!isStringValue(lineValue) && !isNumberValue(lineValue)) {
          addError(errors, `${linePath}.value`, "expected a category");
          valid = false;
          continue;
        }
        const label = readOptionalString(entry, "label", linePath, errors, MAX_LABEL_LENGTH);
        parsed.push(label === undefined ? { axis, value: lineValue } : { axis, value: lineValue, label });
      }
      if (valid) references.referenceLines = parsed;
    }
  }

  const bands = record.referenceBands;
  if (bands !== undefined) {
    if (!isJsonArray(bands) || bands.length > MAX_REFERENCES) {
      addError(errors, `${path}.referenceBands`, `expected at most ${MAX_REFERENCES} reference bands`);
    } else {
      const parsed: ReferenceBand[] = [];
      let valid = true;
      for (const [index, entry] of bands.entries()) {
        const bandPath = `${path}.referenceBands[${index}]`;
        if (!isJsonObject(entry)) {
          addError(errors, bandPath, "expected an object");
          valid = false;
          continue;
        }
        reportUnknownKeys(entry, ["axis", "from", "to", "label"], bandPath, errors);
        if (entry.axis !== "x" && entry.axis !== "y") {
          addError(errors, `${bandPath}.axis`, "expected x or y");
          valid = false;
          continue;
        }
        const from = entry.from;
        const to = entry.to;
        if (!isNumberValue(from) || !isNumberValue(to)) {
          addError(errors, `${bandPath}.from`, "expected finite numbers for from and to");
          valid = false;
          continue;
        }
        if (from > to) {
          addError(errors, `${bandPath}.from`, "from must not exceed to");
          valid = false;
          continue;
        }
        const label = readOptionalString(entry, "label", bandPath, errors, MAX_LABEL_LENGTH);
        parsed.push(label === undefined
          ? { axis: entry.axis, from, to }
          : { axis: entry.axis, from, to, label });
      }
      if (valid) references.referenceBands = parsed;
    }
  }

  const annotations = record.annotations;
  if (annotations !== undefined) {
    if (!isJsonArray(annotations) || annotations.length > MAX_ANNOTATIONS) {
      addError(errors, `${path}.annotations`, `expected at most ${MAX_ANNOTATIONS} annotations`);
    } else {
      const parsed: ChartAnnotation[] = [];
      let valid = true;
      for (const [index, entry] of annotations.entries()) {
        const annotationPath = `${path}.annotations[${index}]`;
        if (!isJsonObject(entry)) {
          addError(errors, annotationPath, "expected an object");
          valid = false;
          continue;
        }
        reportUnknownKeys(entry, ["x", "y", "label"], annotationPath, errors);
        const label = readOptionalString(entry, "label", annotationPath, errors, MAX_LABEL_LENGTH);
        if (label === undefined) {
          valid = false;
          continue;
        }
        const x = entry.x;
        if (x !== undefined && !isStringValue(x) && !isNumberValue(x)) {
          addError(errors, `${annotationPath}.x`, "expected a category");
          valid = false;
          continue;
        }
        const y = entry.y;
        if (y !== undefined && !isNumberValue(y)) {
          addError(errors, `${annotationPath}.y`, "expected a finite number");
          valid = false;
          continue;
        }
        if (x === undefined && y === undefined) {
          addError(errors, annotationPath, "expected x or y");
          valid = false;
          continue;
        }
        const annotation: ChartAnnotation = { label };
        if (x !== undefined) annotation.x = x;
        if (y !== undefined) annotation.y = y;
        parsed.push(annotation);
      }
      if (valid) references.annotations = parsed;
    }
  }

  return references;
};

export const readUncertainty = (record: JsonObject, path: string, errors: string[]): Uncertainty | undefined => {
  const value = record.uncertainty;
  if (value === undefined) return undefined;
  if (!isJsonObject(value)) {
    addError(errors, `${path}.uncertainty`, "expected an object with lower and upper columns");
    return undefined;
  }
  reportUnknownKeys(value, ["lower", "upper"], `${path}.uncertainty`, errors);
  const lower = readOptionalString(value, "lower", `${path}.uncertainty`, errors, MAX_LABEL_LENGTH);
  const upper = readOptionalString(value, "upper", `${path}.uncertainty`, errors, MAX_LABEL_LENGTH);
  if (lower === undefined || upper === undefined) return undefined;
  return { lower, upper };
};


export const readTooltipFields = (
  record: JsonObject,
  path: string,
  errors: string[],
  columns: ReadonlySet<string>,
): string[] | undefined => {
  const value = record.tooltipFields;
  if (value === undefined) return undefined;
  if (!isJsonArray(value) || value.length === 0 || value.length > MAX_TOOLTIP_FIELDS) {
    addError(errors, `${path}.tooltipFields`, `expected between 1 and ${MAX_TOOLTIP_FIELDS} column names`);
    return undefined;
  }
  const fields: string[] = [];
  let valid = true;
  for (const [index, entry] of value.entries()) {
    if (!isStringValue(entry) || !columns.has(entry)) {
      addError(errors, `${path}.tooltipFields[${index}]`, "expected a column in data.columns");
      valid = false;
      continue;
    }
    fields.push(entry);
  }
  return valid ? fields : undefined;
};

export const readSort = (record: JsonObject, path: string, errors: string[]): ChartSort | undefined => {
  const value = record.sort;
  if (value === undefined) return undefined;
  if (value === "none" || value === "asc" || value === "desc") return value;
  addError(errors, `${path}.sort`, "expected none, asc or desc");
  return undefined;
};