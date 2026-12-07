import type { WireJson } from "./domain.js";
import type { ChartData, ChartRow, Scalar } from "./vizCharts.js";
import type { JsonObject } from "./vizChartShared.js";
import { MAX_LABEL_LENGTH, MAX_ROWS, RESERVED_COLUMNS, isJsonArray, isJsonObject, isScalar, isStringValue, addError, reportUnknownKeys } from "./vizChartShared.js";

const readColumnNames = (value: WireJson, path: string, errors: string[]): string[] | null => {
  if (!isJsonArray(value)) {
    addError(errors, path, "expected an array of column names");
    return null;
  }
  if (value.length === 0) {
    addError(errors, path, "expected at least one column");
    return null;
  }
  const columns: string[] = [];
  const seen = new Set<string>();
  let valid = true;
  for (const [index, entry] of value.entries()) {
    if (!isStringValue(entry)) {
      addError(errors, `${path}[${index}]`, "expected a string");
      valid = false;
      continue;
    }
    if (entry === "" || entry.trim() === "") {
      addError(errors, `${path}[${index}]`, "column name must not be empty");
      valid = false;
      continue;
    }
    if (entry.trim() !== entry) {
      addError(errors, `${path}[${index}]`, "column name must not start or end with whitespace");
      valid = false;
      continue;
    }
    if (entry.length > MAX_LABEL_LENGTH) {
      addError(errors, `${path}[${index}]`, `column name must be at most ${MAX_LABEL_LENGTH} characters`);
      valid = false;
      continue;
    }
    if (RESERVED_COLUMNS.has(entry)) {
      addError(errors, `${path}[${index}]`, `column name "${entry}" is reserved`);
      valid = false;
      continue;
    }
    if (seen.has(entry)) {
      addError(errors, `${path}[${index}]`, `duplicate column name "${entry}"`);
      valid = false;
      continue;
    }
    seen.add(entry);
    columns.push(entry);
  }
  return valid ? columns : null;
};

const readCell = (value: WireJson, path: string, errors: string[]): Scalar | undefined => {
  if (!isScalar(value)) {
    addError(errors, path, "expected a string, number, boolean or null");
    return undefined;
  }
  return value;
};

const readTupleRows = (
  value: WireJson,
  columns: readonly string[],
  path: string,
  errors: string[],
): Scalar[][] | null => {
  if (!isJsonArray(value)) {
    addError(errors, path, "expected an array of rows");
    return null;
  }
  if (value.length > MAX_ROWS) {
    addError(errors, path, `expected at most ${MAX_ROWS} rows`);
    return null;
  }
  if (value.length === 0) {
    addError(errors, path, "expected at least one row");
    return null;
  }
  const rows: Scalar[][] = [];
  let valid = true;
  for (const [index, entry] of value.entries()) {
    if (!isJsonArray(entry)) {
      addError(errors, `${path}[${index}]`, "expected an array of values");
      valid = false;
      continue;
    }
    if (entry.length !== columns.length) {
      addError(errors, `${path}[${index}]`, `expected ${columns.length} values for ${columns.length} columns, received ${entry.length}`);
      valid = false;
      continue;
    }
    const cells: Scalar[] = [];
    let rowValid = true;
    for (const [cellIndex, cell] of entry.entries()) {
      const parsed = readCell(cell, `${path}[${index}][${cellIndex}]`, errors);
      if (parsed === undefined) rowValid = false;
      else cells.push(parsed);
    }
    if (rowValid) rows.push(cells);
    else valid = false;
  }
  return valid ? rows : null;
};

const readObjectRows = (
  value: WireJson,
  path: string,
  errors: string[],
): { columns: string[]; rows: ChartRow[] } | null => {
  if (!isJsonArray(value)) {
    addError(errors, path, "expected an array of objects");
    return null;
  }
  if (value.length === 0) {
    addError(errors, path, "expected at least one row so the columns are known");
    return null;
  }
  if (value.length > MAX_ROWS) {
    addError(errors, path, `expected at most ${MAX_ROWS} rows`);
    return null;
  }
  const first = value[0];
  if (!isJsonObject(first)) {
    addError(errors, `${path}[0]`, "expected an object");
    return null;
  }
  const columns = readColumnNames(Object.keys(first), `${path}[0]`, errors);
  if (columns === null) return null;

  const rows: ChartRow[] = [];
  let valid = true;
  for (const [index, entry] of value.entries()) {
    if (!isJsonObject(entry)) {
      addError(errors, `${path}[${index}]`, "expected an object");
      valid = false;
      continue;
    }
    const keys = Object.keys(entry);
    if (keys.length !== columns.length || columns.some((column) => !Object.hasOwn(entry, column))) {
      addError(errors, `${path}[${index}]`, `expected exactly the columns ${columns.join(", ")}`);
      valid = false;
      continue;
    }
    const row: ChartRow = Object.create(null);
    let rowValid = true;
    for (const column of columns) {
      const parsed = readCell(entry[column], `${path}[${index}].${column}`, errors);
      if (parsed === undefined) rowValid = false;
      else row[column] = parsed;
    }
    if (rowValid) rows.push(row);
    else valid = false;
  }
  return valid ? { columns, rows } : null;
};

export interface ParsedData {
  data: ChartData;
  columns: string[];
  records: ChartRow[];
}

export const readData = (record: JsonObject, path: string, errors: string[]): ParsedData | null => {
  const value = record.data;
  if (value === undefined) {
    addError(errors, `${path}.data`, "expected chart data");
    return null;
  }
  if (!isJsonObject(value)) {
    addError(errors, `${path}.data`, "expected an object with columns and rows, or rows");
    return null;
  }
  const hasColumns = Object.hasOwn(value, "columns");
  const hasRows = Object.hasOwn(value, "rows");
  if (!hasRows) {
    addError(errors, `${path}.data.rows`, "expected an array of rows");
    return null;
  }
  if (hasColumns) {
    reportUnknownKeys(value, ["columns", "rows"], `${path}.data`, errors);
    const columns = readColumnNames(value.columns, `${path}.data.columns`, errors);
    const rows = columns === null ? null : readTupleRows(value.rows, columns, `${path}.data.rows`, errors);
    if (columns === null || rows === null) return null;
    const records = rows.map((row) => {
      const recordRow: ChartRow = Object.create(null);
      for (const [index, column] of columns.entries()) recordRow[column] = row[index] ?? null;
      return recordRow;
    });
    return { data: { columns, rows }, columns, records };
  }
  reportUnknownKeys(value, ["rows"], `${path}.data`, errors);
  const parsed = readObjectRows(value.rows, `${path}.data.rows`, errors);
  if (parsed === null) return null;
  return { data: { rows: parsed.rows }, columns: parsed.columns, records: parsed.rows };
};

export function expandChartRows(data: ChartData): ChartRow[] {
  if ("columns" in data) {
    const { columns, rows } = data;
    return rows.map((row) => {
      const record: ChartRow = Object.create(null);
      for (const [index, column] of columns.entries()) record[column] = row[index] ?? null;
      return record;
    });
  }
  const { rows } = data;
  return rows.map((row) => {
    const record: ChartRow = Object.create(null);
    for (const key of Object.keys(row)) record[key] = row[key] ?? null;
    return record;
  });
}