import type { WireJson } from "./domain.js";
import type { JsonObject } from "./vizChartShared.js";
import { applyBindings, checkUncertainty } from "./vizChartBindings.js";
import { readData } from "./vizChartData.js";
import {
  readColors, readHeight, readId, readOptionalBoolean, readOptionalString, readReferences,
  readSort, readTooltipFields, readUncertainty, readValueFormat,
} from "./vizChartFields.js";
import {
  MAX_SUBTITLE_LENGTH, MAX_TITLE_LENGTH, addError, isJsonArray, isJsonObject, isStringValue, reportUnknownKeys,
} from "./vizChartShared.js";

export type Scalar = string | number | boolean | null;

export type ChartRow = Record<string, Scalar>;

export interface TupleChartData {
  columns: string[];
  rows: Scalar[][];
}

export interface RecordChartData {
  rows: ChartRow[];
}

export type ChartData = TupleChartData | RecordChartData;

export type StandardChartType =
  | "line"
  | "area"
  | "bar"
  | "pie"
  | "histogram"
  | "waterfall"
  | "heatmap"
  | "scatter"
  | "funnel"
  | "box-plot"
  | "sparkline"
  | "ranking"
  | "sankey";

export type ChartSort = "none" | "asc" | "desc";

export type ChartColors = string[];

export interface NumberFormatFields {
  decimals?: number;
  min?: number;
  max?: number;
  compact?: boolean;
}

export type ValueFormat =
  | (NumberFormatFields & { style: "number" })
  | (NumberFormatFields & { style: "percent" })
  | (NumberFormatFields & { style: "currency"; currency: string })
  | (NumberFormatFields & { style: "bytes" })
  | (NumberFormatFields & { style: "duration"; unit?: "ms" | "s" });

export interface ReferenceLine {
  axis: "x" | "y";
  value: Scalar;
  label?: string;
}

export interface ReferenceBand {
  axis: "x" | "y";
  from: number;
  to: number;
  label?: string;
}

export interface ChartAnnotation {
  x?: Scalar;
  y?: number;
  label: string;
}

export interface References {
  referenceLines?: ReferenceLine[];
  referenceBands?: ReferenceBand[];
  annotations?: ChartAnnotation[];
}

export interface Uncertainty {
  lower: string;
  upper: string;
}

export interface SingleChartConfig extends References {
  type: StandardChartType;
  id?: string;
  title?: string;
  subtitle?: string;
  height?: number;
  data: ChartData;
  x?: string;
  y?: string | string[];
  series?: string;
  label?: string;
  value?: string;
  source?: string;
  target?: string;
  size?: string;
  kind?: string;
  bins?: number;
  stacked?: boolean;
  horizontal?: boolean;
  donut?: boolean;
  valueLabels?: boolean;
  totalLabel?: string;
  sort?: ChartSort;
  colors?: ChartColors;
  valueFormat?: ValueFormat;
  tooltipFields?: string[];
  uncertainty?: Uncertainty;
}

export interface ComparisonChartConfig {
  type: "comparison";
  id?: string;
  title?: string;
  subtitle?: string;
  height?: number;
  charts: SingleChartConfig[];
}

export type ChartConfig = SingleChartConfig | ComparisonChartConfig;

export type ChartConfigValidation =
  | { ok: true; data: ChartConfig }
  | { ok: false; errors: string[] };

const STANDARD_TYPES: ReadonlySet<string> = new Set<StandardChartType>([
  "line",
  "area",
  "bar",
  "pie",
  "histogram",
  "waterfall",
  "heatmap",
  "scatter",
  "funnel",
  "box-plot",
  "sparkline",
  "ranking",
  "sankey",
]);

const COMMON_KEYS = [
  "type", "id", "title", "subtitle", "height", "data", "colors", "valueFormat",
  "tooltipFields", "referenceLines", "referenceBands", "annotations",
] as const;

const TYPE_KEYS = {
  line: ["x", "y", "series", "uncertainty"],
  area: ["x", "y", "series", "stacked", "uncertainty"],
  bar: ["x", "y", "series", "stacked", "horizontal", "valueLabels"],
  pie: ["label", "value", "donut", "sort"],
  histogram: ["value", "bins"],
  waterfall: ["x", "value", "kind", "totalLabel"],
  heatmap: ["x", "y", "value"],
  scatter: ["x", "y", "series", "size"],
  funnel: ["label", "value", "sort"],
  "box-plot": ["x", "value"],
  sparkline: ["x", "y"],
  ranking: ["label", "value", "sort"],
  sankey: ["source", "target", "value"],
} satisfies Record<StandardChartType, readonly string[]>;

const COMPARISON_KEYS = ["type", "id", "title", "subtitle", "height", "charts"] as const;

const CARTESIAN_TYPES: ReadonlySet<StandardChartType> = new Set(["line", "area", "bar", "sparkline", "scatter"]);
const MAX_TOTAL_LABEL_LENGTH = 60;
const isStandardType = (value: string): value is StandardChartType => STANDARD_TYPES.has(value);


const validateSingle = (
  record: JsonObject,
  path: string,
  errors: string[],
): SingleChartConfig | null => {
  const typeValue = record.type;
  if (!isStringValue(typeValue)) {
    addError(errors, `${path}.type`, "expected a chart type");
    return null;
  }
  if (typeValue === "comparison") {
    addError(errors, `${path}.type`, "a nested comparison is not supported");
    return null;
  }
  if (!isStandardType(typeValue)) {
    addError(errors, `${path}.type`, `unknown chart type "${typeValue}"`);
    return null;
  }
  const type = typeValue;
  reportUnknownKeys(record, [...COMMON_KEYS, ...TYPE_KEYS[type]], path, errors);

  const parsed = readData(record, path, errors);
  if (parsed === null) return null;

  const config: SingleChartConfig = { type, data: parsed.data };
  const id = readId(record, path, errors);
  if (id !== undefined) config.id = id;
  const title = readOptionalString(record, "title", path, errors, MAX_TITLE_LENGTH);
  if (title !== undefined) config.title = title;
  const subtitle = readOptionalString(record, "subtitle", path, errors, MAX_SUBTITLE_LENGTH);
  if (subtitle !== undefined) config.subtitle = subtitle;
  const height = readHeight(record, path, errors);
  if (height !== undefined) config.height = height;
  const colors = readColors(record, path, errors);
  if (colors !== undefined) config.colors = colors;
  const valueFormat = readValueFormat(record, path, errors);
  if (valueFormat !== undefined) config.valueFormat = valueFormat;
  const tooltipFields = readTooltipFields(record, path, errors, new Set(parsed.columns));
  if (tooltipFields !== undefined) config.tooltipFields = tooltipFields;
  const references = readReferences(record, path, errors);
  if (references.referenceLines !== undefined) config.referenceLines = references.referenceLines;
  if (references.referenceBands !== undefined) config.referenceBands = references.referenceBands;
  if (references.annotations !== undefined) config.annotations = references.annotations;
  if (!CARTESIAN_TYPES.has(type)) {
    if (config.referenceLines !== undefined) addError(errors, `${path}.referenceLines`, "reference lines are only supported on cartesian charts");
    if (config.referenceBands !== undefined) addError(errors, `${path}.referenceBands`, "reference bands are only supported on cartesian charts");
    if (config.annotations !== undefined) addError(errors, `${path}.annotations`, "annotations are only supported on cartesian charts");
  }

  const stacked = readOptionalBoolean(record, "stacked", path, errors);
  if (stacked !== undefined) config.stacked = stacked;
  const horizontal = readOptionalBoolean(record, "horizontal", path, errors);
  if (horizontal !== undefined) config.horizontal = horizontal;
  const donut = readOptionalBoolean(record, "donut", path, errors);
  if (donut !== undefined) config.donut = donut;
  const valueLabels = readOptionalBoolean(record, "valueLabels", path, errors);
  if (valueLabels !== undefined) config.valueLabels = valueLabels;
  const totalLabel = readOptionalString(record, "totalLabel", path, errors, MAX_TOTAL_LABEL_LENGTH);
  if (totalLabel !== undefined) config.totalLabel = totalLabel;
  const sort = readSort(record, path, errors);
  if (sort !== undefined) config.sort = sort;

  const uncertainty = readUncertainty(record, path, errors);
  if (uncertainty !== undefined) {
    if (type !== "line" && type !== "area") {
      addError(errors, `${path}.uncertainty`, "only line and area charts take an uncertainty band");
    } else {
      const columns = new Set(parsed.columns);
      const known = columns.has(uncertainty.lower) && columns.has(uncertainty.upper);
      if (!known) {
        addError(errors, `${path}.uncertainty`, "lower and upper must be columns in data.columns");
      } else if (checkUncertainty(uncertainty, parsed.records, path, errors)) {
        config.uncertainty = uncertainty;
      }
    }
  }

  applyBindings(config, record, parsed, path, errors);
  return config;
};

const validateComparison = (
  record: JsonObject,
  path: string,
  errors: string[],
): ComparisonChartConfig | null => {
  reportUnknownKeys(record, COMPARISON_KEYS, path, errors);
  const charts = record.charts;
  if (!isJsonArray(charts)) {
    addError(errors, `${path}.charts`, "expected 2 to 3 charts");
    return null;
  }
  if (charts.length < 2 || charts.length > 3) {
    addError(errors, `${path}.charts`, "expected 2 to 3 charts");
    return null;
  }
  const parsed: SingleChartConfig[] = [];
  const ids = new Set<string>();
  let valid = true;
  for (const [index, entry] of charts.entries()) {
    const chartPath = `${path}.charts[${index}]`;
    if (!isJsonObject(entry)) {
      addError(errors, chartPath, "expected an object");
      valid = false;
      continue;
    }
    if (entry.height !== undefined) {
      addError(errors, `${chartPath}.height`, "not supported inside a comparison");
      valid = false;
    }
    const chart = validateSingle(entry, chartPath, errors);
    if (chart === null) {
      valid = false;
      continue;
    }
    if (chart.id === undefined) {
      addError(errors, `${chartPath}.id`, "a comparison chart needs an id");
      valid = false;
      continue;
    }
    if (ids.has(chart.id)) {
      addError(errors, `${chartPath}.id`, `duplicate id "${chart.id}"`);
      valid = false;
      continue;
    }
    ids.add(chart.id);
    parsed.push(chart);
  }
  if (!valid) return null;

  const config: ComparisonChartConfig = { type: "comparison", charts: parsed };
  const id = readId(record, path, errors);
  if (id !== undefined) config.id = id;
  const title = readOptionalString(record, "title", path, errors, MAX_TITLE_LENGTH);
  if (title !== undefined) config.title = title;
  const subtitle = readOptionalString(record, "subtitle", path, errors, MAX_SUBTITLE_LENGTH);
  if (subtitle !== undefined) config.subtitle = subtitle;
  const height = readHeight(record, path, errors);
  if (height !== undefined) config.height = height;
  return config;
};

export function validateChartConfig(input: WireJson): ChartConfigValidation {
  const errors: string[] = [];
  if (!isJsonObject(input)) return { ok: false, errors: ["expected a chart configuration object"] };
  const type = input.type;
  if (!isStringValue(type)) return { ok: false, errors: ["type: expected a chart type"] };
  const config = type === "comparison"
    ? validateComparison(input, "config", errors)
    : validateSingle(input, "config", errors);
  if (config === null || errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data: config };
}


export { expandChartRows } from "./vizChartData.js";
