import type { ChartRow, Scalar, SingleChartConfig, Uncertainty } from "./vizCharts.js";
import type { ParsedData } from "./vizChartData.js";
import type { JsonObject } from "./vizChartShared.js";
import { MAX_BINS, addError, isJsonArray, isNumberValue, isStringValue } from "./vizChartShared.js";
import { readOptionalNumber } from "./vizChartFields.js";

const requireColumn = (
  record: JsonObject,
  key: string,
  path: string,
  errors: string[],
  columns: ReadonlySet<string>,
): string | undefined => {
  const value = record[key];
  if (value === undefined) {
    addError(errors, `${path}.${key}`, "required column name");
    return undefined;
  }
  if (!isStringValue(value)) {
    addError(errors, `${path}.${key}`, "expected a column name");
    return undefined;
  }
  if (!columns.has(value)) {
    addError(errors, `${path}.${key}`, `column "${value}" is not in data.columns`);
    return undefined;
  }
  return value;
};

const readSeriesColumns = (
  record: JsonObject,
  path: string,
  errors: string[],
  columns: ReadonlySet<string>,
): string | string[] | undefined => {
  const value = record.y;
  if (value === undefined) {
    addError(errors, `${path}.y`, "required column name or list of column names");
    return undefined;
  }
  if (isStringValue(value)) {
    if (!columns.has(value)) {
      addError(errors, `${path}.y`, `column "${value}" is not in data.columns`);
      return undefined;
    }
    return value;
  }
  if (!isJsonArray(value) || value.length === 0) {
    addError(errors, `${path}.y`, "expected a column name or a non-empty list of column names");
    return undefined;
  }
  const names: string[] = [];
  let valid = true;
  for (const [index, entry] of value.entries()) {
    if (!isStringValue(entry)) {
      addError(errors, `${path}.y[${index}]`, "expected a column name");
      valid = false;
      continue;
    }
    if (!columns.has(entry)) {
      addError(errors, `${path}.y[${index}]`, `column "${entry}" is not in data.columns`);
      valid = false;
      continue;
    }
    names.push(entry);
  }
  return valid ? names : undefined;
};

const isCategoryValue = (value: Scalar): boolean => value === null ? false : isStringValue(value) || isNumberValue(value);

const checkCategoryColumn = (
  name: string,
  records: readonly ChartRow[],
  path: string,
  errors: string[],
): boolean => {
  for (const [index, row] of records.entries()) {
    const value = row[name];
    if (value === null) {
      addError(errors, `${path}.${index}`, `column "${name}" must not be null`);
      return false;
    }
    if (value === undefined || !isCategoryValue(value)) {
      addError(errors, `${path}.${index}`, `column "${name}" must hold a string or number`);
      return false;
    }
  }
  return true;
};

const checkNumericColumn = (
  name: string,
  records: readonly ChartRow[],
  path: string,
  errors: string[],
  allowNull: boolean,
): boolean => {
  for (const [index, row] of records.entries()) {
    const value = row[name];
    if (value === null && allowNull) continue;
    if (value === undefined || !isNumberValue(value)) {
      addError(errors, `${path}.${index}`, `column "${name}" must hold ${allowNull ? "a number or null" : "a number"}`);
      return false;
    }
  }
  return true;
};

export const checkUncertainty = (
  uncertainty: Uncertainty,
  records: readonly ChartRow[],
  path: string,
  errors: string[],
): boolean => {
  for (const name of [uncertainty.lower, uncertainty.upper]) {
    if (!checkNumericColumn(name, records, path, errors, true)) return false;
  }
  for (const [index, row] of records.entries()) {
    const lower = row[uncertainty.lower];
    const upper = row[uncertainty.upper];
    if (isNumberValue(lower) && isNumberValue(upper) && lower > upper) {
      addError(errors, `${path}.${index}`, `uncertainty lower "${uncertainty.lower}" exceeds upper "${uncertainty.upper}"`);
      return false;
    }
  }
  return true;
};

const sankeyCycle = (records: readonly ChartRow[], source: string, target: string): string | null => {
  const outgoing = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const row of records) {
    const from = String(row[source]);
    const to = String(row[target]);
    indegree.set(from, indegree.get(from) ?? 0);
    indegree.set(to, (indegree.get(to) ?? 0) + 1);
    outgoing.set(from, [...(outgoing.get(from) ?? []), to]);
  }
  const queue = [...indegree].filter(([, degree]) => degree === 0).map(([node]) => node);
  let settled = 0;
  for (let node = queue.pop(); node !== undefined; node = queue.pop()) {
    settled += 1;
    for (const next of outgoing.get(node) ?? []) {
      const degree = (indegree.get(next) ?? 1) - 1;
      indegree.set(next, degree);
      if (degree === 0) queue.push(next);
    }
  }
  if (settled === indegree.size) return null;
  for (const [node, degree] of indegree) {
    if (degree > 0) return node;
  }
  return null;
};

export const applyBindings = (
  config: SingleChartConfig,
  record: JsonObject,
  parsed: ParsedData,
  path: string,
  errors: string[],
): void => {
  const columns = new Set(parsed.columns);
  const type = config.type;
  const readCategory = (key: string, optional: boolean): string | undefined => {
    const raw = record[key];
    const name = optional
      ? (isStringValue(raw) && columns.has(raw) ? raw : undefined)
      : requireColumn(record, key, path, errors, columns);
    if (name !== undefined && checkCategoryColumn(name, parsed.records, path, errors)) return name;
    return undefined;
  };
  const readNumeric = (key: string, allowNull: boolean): string | undefined => {
    const name = requireColumn(record, key, path, errors, columns);
    if (name !== undefined && checkNumericColumn(name, parsed.records, path, errors, allowNull)) return name;
    return undefined;
  };

  if (type === "line" || type === "area" || type === "bar" || type === "sparkline") {
    const x = readCategory("x", false);
    if (x !== undefined) config.x = x;
    const y = type === "sparkline" ? readNumeric("y", true) : readSeriesColumns(record, path, errors, columns);
    if (y !== undefined) {
      const names = isStringValue(y) ? [y] : y;
      const valid = type === "sparkline"
        ? checkNumericColumn(names[0] ?? "", parsed.records, path, errors, true)
        : names.every((name) => checkNumericColumn(name, parsed.records, path, errors, true));
      if (valid) config.y = y;
    }
    const series = isStringValue(record.series) && columns.has(record.series) ? record.series : undefined;
    if (record.series !== undefined && series === undefined) addError(errors, `${path}.series`, "expected a category column in data.columns");
    if (series !== undefined && checkCategoryColumn(series, parsed.records, path, errors)) config.series = series;
    return;
  }

  if (type === "pie" || type === "funnel" || type === "ranking") {
    const label = readCategory("label", false);
    if (label !== undefined) config.label = label;
    const value = readNumeric("value", false);
    if (value !== undefined) config.value = value;
    return;
  }

  if (type === "histogram") {
    const value = readNumeric("value", true);
    if (value !== undefined) config.value = value;
    const bins = readOptionalNumber(record, "bins", path, errors, 1, MAX_BINS);
    if (bins !== undefined) {
      if (!Number.isInteger(bins)) addError(errors, `${path}.bins`, "expected an integer");
      else config.bins = bins;
    }
    return;
  }

  if (type === "waterfall") {
    const x = readCategory("x", false);
    if (x !== undefined) config.x = x;
    const value = readNumeric("value", false);
    if (value !== undefined) config.value = value;
    if (record.kind !== undefined) {
      const kind = requireColumn(record, "kind", path, errors, columns);
      if (kind !== undefined) {
        let valid = true;
        for (const [index, row] of parsed.records.entries()) {
          const entry = row[kind];
          if (entry !== null && entry !== "delta" && entry !== "total") {
            addError(errors, `${path}.${index}`, 'column "kind" must hold delta, total or null');
            valid = false;
            break;
          }
        }
        if (valid) config.kind = kind;
      }
    }
    return;
  }

  if (type === "heatmap") {
    const x = readCategory("x", false);
    if (x !== undefined) config.x = x;
    const y = readCategory("y", false);
    if (y !== undefined) config.y = y;
    const value = readNumeric("value", true);
    if (value !== undefined) config.value = value;
    return;
  }

  if (type === "scatter") {
    const x = readNumeric("x", true);
    if (x !== undefined) config.x = x;
    const y = readNumeric("y", true);
    if (y !== undefined) config.y = y;
    const series = isStringValue(record.series) && columns.has(record.series) ? record.series : undefined;
    if (record.series !== undefined && series === undefined) addError(errors, `${path}.series`, "expected a category column in data.columns");
    if (series !== undefined && checkCategoryColumn(series, parsed.records, path, errors)) config.series = series;
    if (record.size !== undefined) {
      const size = readNumeric("size", true);
      if (size !== undefined) {
        let valid = true;
        for (const [index, row] of parsed.records.entries()) {
          const entry = row[size];
          if (isNumberValue(entry) && entry < 0) {
            addError(errors, `${path}.${index}`, `column "${size}" must not be negative`);
            valid = false;
            break;
          }
        }
        if (valid) config.size = size;
      }
    }
    return;
  }

  if (type === "box-plot") {
    const x = readCategory("x", false);
    if (x !== undefined) config.x = x;
    const value = readNumeric("value", true);
    if (value !== undefined) config.value = value;
    if (x !== undefined && value !== undefined) {
      const groups = new Set(parsed.records.map((row) => String(row[x])));
      for (const group of groups) {
        if (!parsed.records.some((row) => String(row[x]) === group && isNumberValue(row[value]))) {
          addError(errors, `${path}.value`, `group "${group}" needs at least one numeric value`);
        }
      }
    }
    return;
  }

  if (type === "sankey") {
    const source = readCategory("source", false);
    if (source !== undefined) config.source = source;
    const target = readCategory("target", false);
    if (target !== undefined) config.target = target;
    const value = readNumeric("value", false);
    if (value !== undefined) {
      let valid = true;
      for (const [index, row] of parsed.records.entries()) {
        const entry = row[value];
        if (isNumberValue(entry) && entry < 0) {
          addError(errors, `${path}.${index}`, `sankey value "${value}" must not be negative`);
          valid = false;
          break;
        }
      }
      if (valid) config.value = value;
    }
    if (source !== undefined && target !== undefined) {
      const cycle = sankeyCycle(parsed.records, source, target);
      if (cycle !== null) addError(errors, path, `sankey rows form a cycle through "${cycle}"`);
    }
  }
};