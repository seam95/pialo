import type {
  ChartAnnotation,
  ChartRow,
  ReferenceBand,
  ReferenceLine,
  Scalar,
  SingleChartConfig,
  ValueFormat,
  WireJson,
} from "@pialo/contracts";
import { expandChartRows } from "@pialo/contracts";
import type { EChartsCoreOption } from "echarts/core";
import type { CustomSeriesRenderItemAPI, CustomSeriesRenderItemParams } from "echarts";

import type { ResolvedChartPalette } from "./themeAdapter.js";

export interface ChartTooltipParam {
  dataIndex?: number;
  dataType?: string;
  name?: string;
  seriesName?: string;
  value?: WireJson;
  data?: WireJson;
}

export interface ChartSeriesPoint {
  value: number | null;
  rawIndex: number;
}

export const tooltipRowFor = (
  config: SingleChartConfig,
  rows: readonly ChartRow[],
  param: ChartTooltipParam,
): ChartRow | undefined => {
  const rawIndex = rawIndexOf(param);
  if (rawIndex !== undefined) return rows[rawIndex];
  if (config.series !== undefined) return undefined;
  if (param.dataIndex !== undefined) return rows[param.dataIndex];
  const labelName = config.label ?? config.x ?? "";
  return rows.find((row) => labelOf(row[labelName]) === param.name);
};

const HTML_ENTITIES = new Map<string, string>([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);

const isNumberValue = (value: WireJson | undefined): value is number => (
  Object.prototype.toString.call(value) === "[object Number]" && Number.isFinite(value)
);

const numberOrNull = (value: Scalar | undefined): number | null => isNumberValue(value) ? value : null;

const labelOf = (value: Scalar | undefined): string => (
  value === undefined || value === null ? "" : String(value)
);

const isJsonObject = (value: WireJson | undefined): value is { [key: string]: WireJson } => (
  Object.prototype.toString.call(value) === "[object Object]"
);

const wireLabel = (value: WireJson | undefined): string => (
  value === undefined || value === null || Array.isArray(value) || isJsonObject(value) ? "" : String(value)
);

const rawIndexOf = (param: ChartTooltipParam): number | undefined => {
  if (!isJsonObject(param.data)) return undefined;
  const raw = param.data.rawIndex;
  return isNumberValue(raw) ? raw : undefined;
};

const numericArrayOf = (param: ChartTooltipParam): (number | null)[] => {
  const value = param.value;
  if (Array.isArray(value)) return value.map((entry) => isNumberValue(entry) ? entry : null);
  if (isJsonObject(value) && Array.isArray(value.value)) {
    return value.value.map((entry) => isNumberValue(entry) ? entry : null);
  }
  return [];
};

const numericValueOf = (param: ChartTooltipParam): number | null => {
  const value = param.value;
  if (isNumberValue(value)) return value;
  if (isJsonObject(value) && isNumberValue(value.value)) return value.value;
  return null;
};

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => HTML_ENTITIES.get(character) ?? character);

const extraFieldLines = (config: SingleChartConfig, rows: readonly ChartRow[], param: ChartTooltipParam): string[] => {
  const row = tooltipRowFor(config, rows, param);
  return row === undefined ? [] : tooltipFieldLines(row, config);
};

const sankeyNodeTotal = (config: SingleChartConfig, rows: readonly ChartRow[], name: string): number => {
  const sourceName = config.source ?? "";
  const targetName = config.target ?? "";
  const valueName = config.value ?? "";
  let inbound = 0;
  let outbound = 0;
  for (const row of rows) {
    const value = numberOrNull(row[valueName]) ?? 0;
    if (labelOf(row[targetName]) === name) inbound += value;
    if (labelOf(row[sourceName]) === name) outbound += value;
  }
  return Math.max(inbound, outbound);
};

const uniqueLabels = (values: readonly string[]): string[] => [...new Set(values)];

const clamp = (value: number, minimum: number | undefined, maximum: number | undefined): number => {
  const aboveMinimum = minimum === undefined ? value : Math.max(minimum, value);
  return maximum === undefined ? aboveMinimum : Math.min(maximum, aboveMinimum);
};

const decimalText = (value: number, decimals: number): string => value.toFixed(decimals);

const byteText = (value: number, decimals: number): string => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let scaled = Math.abs(value);
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${value < 0 ? "-" : ""}${decimalText(scaled, unit === 0 ? 0 : decimals)} ${units[unit] ?? "B"}`;
};

const durationText = (value: number, format: ValueFormat & { style: "duration" }): string => {
  const decimals = format.decimals ?? 1;
  if (format.unit === "s") return `${decimalText(value, decimals)} s`;
  if (Math.abs(value) < 1000) return `${decimalText(value, 0)} ms`;
  return `${decimalText(value / 1000, decimals)} s`;
};

export function formatValue(value: number | null, format?: ValueFormat): string {
  if (value === null) return "—";
  if (format === undefined) return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  const clamped = clamp(value, format.min, format.max);
  const decimals = format.decimals ?? 2;
  switch (format.style) {
    case "percent":
      return new Intl.NumberFormat(undefined, {
        style: "percent",
        maximumFractionDigits: decimals,
      }).format(clamped);
    case "currency":
      try {
        return new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: format.currency,
          maximumFractionDigits: decimals,
        }).format(clamped);
      } catch {
        return new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals }).format(clamped);
      }
    case "bytes":
      return byteText(clamped, format.decimals ?? 1);
    case "duration":
      return durationText(clamped, format);
    case "number":
      return new Intl.NumberFormat(undefined, {
        maximumFractionDigits: decimals,
        notation: format.compact === true ? "compact" : "standard",
      }).format(clamped);
  }
}

const seriesValueNames = (config: SingleChartConfig): string[] => {
  if (config.y !== undefined) return Array.isArray(config.y) ? config.y : [config.y];
  if (config.value !== undefined) return [config.value];
  return [];
};

const tooltipFieldLines = (row: ChartRow, config: SingleChartConfig): string[] => (
  (config.tooltipFields ?? []).map((field) => `${escapeHtml(field)}: ${escapeHtml(labelOf(row[field]))}`)
);

export function tooltipRowText(row: ChartRow, config: SingleChartConfig, format?: ValueFormat): string {
  const labelName = config.label ?? config.x ?? config.source;
  const lines: string[] = [];
  if (labelName !== undefined && labelName !== config.target) {
    lines.push(`<b>${escapeHtml(labelOf(row[labelName]))}</b>`);
  }
  for (const name of seriesValueNames(config)) {
    lines.push(`${escapeHtml(name)}: ${formatValue(numberOrNull(row[name]), format)}`);
  }
  if (config.type === "sankey" && config.target !== undefined) {
    lines.push(`${escapeHtml(config.target)}: ${escapeHtml(labelOf(row[config.target]))}`);
  }
  if (config.type === "heatmap" && config.y !== undefined && !Array.isArray(config.y)) {
    lines.push(`${escapeHtml(config.y)}: ${escapeHtml(labelOf(row[config.y]))}`);
  }
  lines.push(...tooltipFieldLines(row, config));
  return lines.join("<br/>");
}

const signedText = (value: number, format?: ValueFormat): string => (
  value > 0 ? `+${formatValue(value, format)}` : formatValue(value, format)
);

const changeText = (value: number, total: boolean, format?: ValueFormat): string => (
  total ? formatValue(value, format) : signedText(value, format)
);

export function tooltipTextFor(
  config: SingleChartConfig,
  rows: readonly ChartRow[],
  param: ChartTooltipParam,
): string {
  switch (config.type) {
    case "histogram":
      return `${escapeHtml(param.name ?? "")}: ${formatValue(numericValueOf(param))}`;
    case "waterfall": {
      const values = numericArrayOf(param);
      const change = values[3];
      const running = values[4];
      return [
        `<b>${escapeHtml(param.name ?? "")}</b>`,
        `${escapeHtml(config.value ?? "value")}: ${change === null ? "—" : changeText(change, isJsonObject(param.data) && param.data.total === true, config.valueFormat)}`,
        `running: ${formatValue(running ?? null, config.valueFormat)}`,
      ].join("<br/>");
    }
    case "box-plot": {
      const values = numericArrayOf(param);
      const stats = values.length >= 6 ? values.slice(-5) : values;
      if (stats.length < 5) return escapeHtml(param.name ?? "");
      const [minimum, first, median, third, maximum] = stats;
      return [
        `<b>${escapeHtml(param.name ?? "")}</b>`,
        `min ${formatValue(minimum ?? null, config.valueFormat)}`,
        `q1 ${formatValue(first ?? null, config.valueFormat)}`,
        `median ${formatValue(median ?? null, config.valueFormat)}`,
        `q3 ${formatValue(third ?? null, config.valueFormat)}`,
        `max ${formatValue(maximum ?? null, config.valueFormat)}`,
      ].join("<br/>");
    }
    case "heatmap": {
      const values = numericArrayOf(param);
      const xIndex = values[0] ?? -1;
      const yIndex = values[1] ?? -1;
      const xName = config.x ?? "";
      const yName = config.y === undefined || Array.isArray(config.y) ? "" : config.y;
      const xs = uniqueLabels(rows.map((row) => labelOf(row[xName])));
      const ys = uniqueLabels(rows.map((row) => labelOf(row[yName])));
      return [
        `${escapeHtml(xName)}: ${escapeHtml(xs[xIndex] ?? "")}`,
        `${escapeHtml(yName)}: ${escapeHtml(ys[yIndex] ?? "")}`,
        `${escapeHtml(config.value ?? "")}: ${formatValue(values[2] ?? null, config.valueFormat)}`,
        ...extraFieldLines(config, rows, param),
      ].join("<br/>");
    }
    case "sankey": {
      const data = isJsonObject(param.data) ? param.data : undefined;
      const nodeName = wireLabel(data?.name) || (param.name ?? "");
      if (param.dataType === "node") {
        return [
          `<b>${escapeHtml(nodeName)}</b>`,
          `total: ${formatValue(sankeyNodeTotal(config, rows, nodeName), config.valueFormat)}`,
        ].join("<br/>");
      }
      if (data === undefined) return escapeHtml(param.name ?? "");
      return [
        `<b>${escapeHtml(wireLabel(data.source))} → ${escapeHtml(wireLabel(data.target))}</b>`,
        `${escapeHtml(config.source ?? "source")}: ${escapeHtml(wireLabel(data.source))}`,
        `${escapeHtml(config.target ?? "target")}: ${escapeHtml(wireLabel(data.target))}`,
        `${escapeHtml(config.value ?? "value")}: ${formatValue(isNumberValue(data.value) ? data.value : null, config.valueFormat)}`,
        ...extraFieldLines(config, rows, param),
      ].join("<br/>");
    }
    default: {
      const row = tooltipRowFor(config, rows, param);
      return row === undefined ? escapeHtml(param.name ?? "") : tooltipRowText(row, config, config.valueFormat);
    }
  }
}

export function tooltipTextForParams(
  config: SingleChartConfig,
  rows: readonly ChartRow[],
  params: readonly ChartTooltipParam[],
): string {
  const hits = params.filter((param) => numericValueOf(param) !== null || rawIndexOf(param) !== undefined);
  const first = hits[0] ?? params[0];
  if (first === undefined) return "";
  if (hits.length <= 1) return tooltipTextFor(config, rows, first);
  return [
    `<b>${escapeHtml(first.name ?? "")}</b>`,
    ...hits.flatMap((param) => [
      `${escapeHtml(param.seriesName ?? param.name ?? "")}: ${formatValue(numericValueOf(param), config.valueFormat)}`,
      ...extraFieldLines(config, rows, param),
    ]),
  ].join("<br/>");
}

const paletteOf = (config: SingleChartConfig, palette: ResolvedChartPalette): string[] => {
  const resolve = palette.resolveColor ?? ((color: string) => color);
  const colors = (config.colors ?? palette.series).map(resolve);
  return colors.length === 0 ? palette.series : colors;
};

const colorAt = (colors: readonly string[], index: number): string => (
  colors[index % colors.length] ?? colors[0] ?? "#2563eb"
);

const categoryAxis = (data: readonly string[], palette: ResolvedChartPalette) => ({
  type: "category",
  data,
  boundaryGap: true,
  axisLine: { lineStyle: { color: palette.border } },
  axisTick: { show: false },
  axisLabel: { color: palette.mutedForeground, fontSize: 11, hideOverlap: true },
  splitLine: { show: false },
});

const valueAxis = (palette: ResolvedChartPalette, format?: ValueFormat) => ({
  type: "value",
  axisLine: { show: false },
  axisTick: { show: false },
  axisLabel: {
    color: palette.mutedForeground,
    fontSize: 11,
    formatter: (value: number) => formatValue(value, format),
  },
  splitLine: { lineStyle: { color: palette.border, opacity: 0.5 } },
});

const hiddenAxis = { type: "value", show: false };

const ITEM_TOOLTIP = new Set<SingleChartConfig["type"]>(["pie", "funnel", "sankey", "heatmap", "scatter"]);

const numericDimension = (api: CustomSeriesRenderItemAPI, dimension: number): number => {
  const value = api.value(dimension);
  return isNumberValue(value) ? value : Number.NaN;
};

interface RectGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  r: number[];
}

interface ZrenderText {
  style: { text: string; fill: string; font: string };
}

interface ZrenderElement {
  type: "rect" | "polygon";
  "shape": RectGeometry | { points: number[][] };
  style: { fill: string; opacity?: number };
  textContent?: ZrenderText;
  textConfig?: { position: "top" };
}

const zrenderElement = (
  type: "rect" | "polygon",
  geometry: RectGeometry | { points: number[][] },
  style: { fill: string; opacity?: number },
  text?: ZrenderText,
): ZrenderElement => (
  text === undefined
    ? { type, ["shape"]: geometry, style }
    : { type, ["shape"]: geometry, style, textContent: text, textConfig: { position: "top" } }
);

const categoryWidth = (api: CustomSeriesRenderItemAPI): number => {
  const size = api.size?.([1, 0]);
  return (Array.isArray(size) ? size[0] : size) ?? 0;
};

const TITLE_HEIGHT = 24;
const SUBTITLE_HEIGHT = 16;
const LEGEND_HEIGHT = 18;
const DEFAULT_CHART_HEIGHT = 280;

const gridOf = (hasTitle: boolean, top: number, edges: { left?: number; right?: number; bottom?: number } = {}) => ({
  left: 8,
  right: 16,
  top: hasTitle ? top + TITLE_HEIGHT : top,
  bottom: 8,
  ...edges,
  outerBoundsMode: "same",
  outerBoundsContain: "axisLabel",
});

const uncertaintyBands = (
  config: SingleChartConfig,
  rows: readonly ChartRow[],
  categories: readonly string[],
  xName: string,
  groupName: string | undefined,
  colors: readonly string[],
) => {
  const uncertainty = config.uncertainty;
  if (uncertainty === undefined) return [];
  const lowerOf = (row: ChartRow | undefined): number | null => row === undefined ? null : numberOrNull(row[uncertainty.lower]);
  const upperOf = (row: ChartRow | undefined): number | null => row === undefined ? null : numberOrNull(row[uncertainty.upper]);
  const groups: (string | undefined)[] = groupName === undefined
    ? [undefined]
    : uniqueLabels(rows.map((row) => labelOf(row[groupName])));
  return groups.map((group, groupIndex) => {
    const byCategory = new Map<string, ChartRow>();
    for (const row of rows) {
      if (group !== undefined && labelOf(row[groupName ?? ""]) !== group) continue;
      byCategory.set(labelOf(row[xName]), row);
    }
    return {
      type: "custom",
      name: group === undefined ? `${uncertainty.lower}–${uncertainty.upper}` : `${group} · ${uncertainty.lower}–${uncertainty.upper}`,
      coordinateSystem: "cartesian2d",
      silent: true,
      tooltip: { show: false },
      encode: { x: 0, y: [1, 2] },
      data: categories.map((category, index) => {
        const row = byCategory.get(category);
        const next = byCategory.get(categories[index + 1] ?? "");
        if (row === undefined || next === undefined) return { value: [index, lowerOf(row), upperOf(row), null, null] };
        return { value: [index, lowerOf(row), upperOf(row), lowerOf(next), upperOf(next)] };
      }),
      renderItem: (params: CustomSeriesRenderItemParams, api: CustomSeriesRenderItemAPI) => {
        const lower = numericDimension(api, 1);
        const upper = numericDimension(api, 2);
        const nextLower = numericDimension(api, 3);
        const nextUpper = numericDimension(api, 4);
        if ([lower, upper, nextLower, nextUpper].some((bound) => Number.isNaN(bound))) return null;
        const at = (offset: number, value: number): number[] => api.coord([params.dataIndex + offset, value]);
        return zrenderElement("polygon", { points: [at(0, upper), at(1, nextUpper), at(1, nextLower), at(0, lower)] }, { fill: colorAt(colors, groupIndex), opacity: 0.14 });
      },
    };
  });
};

const lineSeries = (
  name: string,
  data: readonly (number | null | ChartSeriesPoint)[],
  color: string,
  area: boolean,
  stack: string | undefined,
) => ({
  type: "line",
  name,
  data,
  color,
  connectNulls: false,
  smooth: false,
  showSymbol: false,
  symbolSize: 6,
  itemStyle: { color },
  lineStyle: { color, width: 2 },
  areaStyle: area ? { color, opacity: 0.18 } : undefined,
  stack,
});

const barSeries = (name: string, data: readonly (number | null | ChartSeriesPoint)[], color: string, stack: string | undefined) => ({
  type: "bar",
  name,
  data,
  color,
  barMaxWidth: 42,
  itemStyle: { color, borderRadius: [3, 3, 0, 0] },
  stack,
});

const buildMarks = (config: SingleChartConfig, palette: ResolvedChartPalette) => {
  const horizontal = config.type === "bar" && config.horizontal === true;
  const axisKey = (axis: "x" | "y"): "xAxis" | "yAxis" => {
    if (!horizontal) return axis === "y" ? "yAxis" : "xAxis";
    return axis === "y" ? "xAxis" : "yAxis";
  };
  const lineData = (config.referenceLines ?? []).map((line: ReferenceLine) => (
    { [axisKey(line.axis)]: line.value, name: line.label ?? "" }
  ));
  const bandData = (config.referenceBands ?? []).map((band: ReferenceBand) => [
    { [axisKey(band.axis)]: band.from, name: band.label ?? "" },
    { [axisKey(band.axis)]: band.to },
  ]);
  const pointData = (config.annotations ?? []).map((annotation: ChartAnnotation) => ({
    coord: horizontal ? [annotation.y ?? 0, annotation.x ?? ""] : [annotation.x ?? "", annotation.y ?? 0],
    name: annotation.label,
    value: annotation.label,
  }));
  if (lineData.length === 0 && bandData.length === 0 && pointData.length === 0) return null;
  return {
    markLine: lineData.length === 0 ? undefined : {
      silent: true,
      symbol: "none",
      lineStyle: { color: palette.mutedForeground, type: "dashed", width: 1 },
      label: { color: palette.mutedForeground, fontSize: 10 },
      data: lineData,
    },
    markArea: bandData.length === 0 ? undefined : {
      silent: true,
      itemStyle: { color: palette.border, opacity: 0.25 },
      label: { color: palette.mutedForeground, fontSize: 10 },
      data: bandData,
    },
    markPoint: pointData.length === 0 ? undefined : {
      symbolSize: 34,
      itemStyle: { color: palette.mutedForeground },
      label: { color: palette.card, fontSize: 9 },
      data: pointData,
    },
  };
};

const cartesianOption = (
  config: SingleChartConfig,
  rows: readonly ChartRow[],
  palette: ResolvedChartPalette,
) => {
  const colors = paletteOf(config, palette);
  const xName = config.x ?? "";
  const groupName = config.series;
  const baseCategories = rows.map((row) => labelOf(row[xName]));
  const categories = groupName === undefined ? baseCategories : uniqueLabels(baseCategories);
  const yColumns = config.y === undefined ? [] : Array.isArray(config.y) ? config.y : [config.y];
  const groupValues = groupName === undefined ? [] : uniqueLabels(rows.map((row) => labelOf(row[groupName])));
  const rowIndex = new Map(rows.map((row, index) => [row, index]));

  const seriesAt = (name: string, data: readonly (number | null | ChartSeriesPoint)[], color: string) => (
    config.type === "bar"
      ? barSeries(name, data, color, undefined)
      : lineSeries(name, data, color, config.type === "area", undefined)
  );

  const series = groupName === undefined
    ? yColumns.map((column, index) => seriesAt(
      column,
      rows.map((row) => numberOrNull(row[column])),
      colorAt(colors, index),
    ))
    : groupValues.flatMap((group, groupIndex) => yColumns.map((column, columnIndex) => {
      const byCategory = new Map<string, ChartSeriesPoint>();
      for (const row of rows) {
        if (labelOf(row[groupName]) !== group) continue;
        byCategory.set(labelOf(row[xName]), { value: numberOrNull(row[column]), rawIndex: rowIndex.get(row) ?? -1 });
      }
      const data = categories.map((category) => byCategory.get(category) ?? null);
      return seriesAt(`${group} · ${column}`, data, colorAt(colors, groupIndex * yColumns.length + columnIndex));
    }));

  const band = yColumns.length === 0
    ? []
    : uncertaintyBands(config, rows, categories, xName, groupName, colors);

  const allSeries = [...band, ...series.map((entry) => ({ ...entry, stack: config.stacked === true ? "viz-series" : undefined }))];
  const marks = buildMarks(config, palette);
  return {
    xAxis: categories.length === 0 ? hiddenAxis : categoryAxis(categories, palette),
    yAxis: valueAxis(palette, config.valueFormat),
    series: marks === null ? allSeries : allSeries.map((entry, index) => index === band.length ? { ...entry, ...marks } : entry),
    names: series.map((entry) => entry.name),
  };
};

const headingHeight = (config: SingleChartConfig): number => {
  if (config.title === undefined) return 0;
  return config.subtitle === undefined || config.subtitle === "" ? TITLE_HEIGHT : TITLE_HEIGHT + SUBTITLE_HEIGHT;
};

const pieSeries = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const labelName = config.label ?? "";
  const valueName = config.value ?? "";
  const items = rows.map((row, rawIndex) => ({ name: labelOf(row[labelName]), value: numberOrNull(row[valueName]) ?? 0, rawIndex }));
  const sort = config.sort ?? "none";
  const sorted = sort === "none" ? items : [...items].sort((left, right) => sort === "asc" ? left.value - right.value : right.value - left.value);
  const header = headingHeight(config);
  const legendTop = header;
  const height = config.height ?? DEFAULT_CHART_HEIGHT;
  const plotTop = legendTop + LEGEND_HEIGHT;
  const available = Math.max(40, height - plotTop);
  const radius = Math.max(20, Math.min(68, Math.round((available / height) * 68)));
  return {
    legend: { top: legendTop, right: 0, type: "scroll", textStyle: { color: palette.mutedForeground, fontSize: 11 } },
    series: [{
      type: "pie",
      name: config.title ?? "share",
      radius: config.donut === true ? [`${Math.round(radius * 0.62)}%`, `${radius}%`] : `${radius}%`,
      center: ["50%", `${Math.round(((plotTop + available / 2) / height) * 100)}%`],
      data: sorted,
      itemStyle: { borderColor: palette.card, borderWidth: 1 },
      label: { color: palette.foreground, fontSize: 11 },
      labelLine: { lineStyle: { color: palette.border } },
    }],
  };
};

const funnelSeries = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const labelName = config.label ?? "";
  const valueName = config.value ?? "";
  const items = rows.map((row, rawIndex) => ({ name: labelOf(row[labelName]), value: numberOrNull(row[valueName]) ?? 0, rawIndex }));
  const funnelSort = { asc: "ascending", desc: "descending", none: "none" } as const;
  return {
    series: [{
      type: "funnel",
      left: "8%",
      right: "8%",
      top: config.title === undefined ? 16 : 16 + TITLE_HEIGHT,
      bottom: 8,
      sort: funnelSort[config.sort ?? "desc"],
      gap: 2,
      data: items,
      itemStyle: { borderColor: palette.card, borderWidth: 1 },
      label: { color: palette.foreground, fontSize: 11, position: "inside" },
    }],
  };
};

const rankingOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const colors = paletteOf(config, palette);
  const labelName = config.label ?? "";
  const valueName = config.value ?? "";
  const items = rows.map((row, rawIndex) => ({ name: labelOf(row[labelName]), value: numberOrNull(row[valueName]) ?? 0, rawIndex }));
  const sorted = config.sort === "none"
    ? items
    : [...items].sort((left, right) => config.sort === "asc" ? left.value - right.value : right.value - left.value);
  return {
    grid: gridOf(config.title !== undefined, 12, { right: 24 }),
    xAxis: valueAxis(palette, config.valueFormat),
    yAxis: { ...categoryAxis(sorted.map((item) => item.name), palette), inverse: true, boundaryGap: true },
    series: [{
      type: "bar",
      name: valueName,
      data: sorted.map((item) => ({ value: item.value, rawIndex: item.rawIndex })),
      color: colorAt(colors, 0),
      barMaxWidth: 22,
      itemStyle: { color: colorAt(colors, 0), borderRadius: [0, 3, 3, 0] },
      label: { show: true, position: "right", color: palette.mutedForeground, fontSize: 10, formatter: (params: ChartTooltipParam & { value?: number }) => formatValue(params.value ?? null, config.valueFormat) },
    }],
  };
};

const histogramOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const colors = paletteOf(config, palette);
  const values = rows.map((row) => numberOrNull(row[config.value ?? ""])).filter((value): value is number => value !== null);
  const binCount = config.bins ?? 20;
  const minimum = values.length === 0 ? 0 : Math.min(...values);
  const maximum = values.length === 0 ? 1 : Math.max(...values);
  const span = maximum - minimum || 1;
  const counts = Array.from({ length: binCount }, () => 0);
  for (const value of values) {
    const index = Math.min(binCount - 1, Math.max(0, Math.floor(((value - minimum) / span) * binCount)));
    counts[index] = (counts[index] ?? 0) + 1;
  }
  const labels = counts.map((_, index) => {
    const from = minimum + (span / binCount) * index;
    const to = from + span / binCount;
    return `${formatValue(from, config.valueFormat)}–${formatValue(to, config.valueFormat)}`;
  });
  return {
    xAxis: categoryAxis(labels, palette),
    yAxis: { ...valueAxis(palette), minInterval: 1 },
    series: [barSeries("count", counts, colorAt(colors, 0), undefined)],
  };
};

const waterfallOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const colors = paletteOf(config, palette);
  const xName = config.x ?? "";
  const valueName = config.value ?? "";
  const kindName = config.kind;
  let running = 0;
  const items = rows.map((row, index) => {
    const value = numberOrNull(row[valueName]) ?? 0;
    const total = kindName !== undefined && labelOf(row[kindName]) === "total";
    const before = total ? 0 : running;
    running = total ? value : before + value;
    return {
      value: [index, Math.min(before, running), Math.max(before, running), value, running],
      change: value,
      total,
      rawIndex: index,
      color: colorAt(colors, total ? 0 : value >= 0 ? 1 : 4),
    };
  });
  return {
    xAxis: categoryAxis(rows.map((row) => labelOf(row[xName])), palette),
    yAxis: valueAxis(palette, config.valueFormat),
    series: [{
      type: "custom",
      name: valueName,
      coordinateSystem: "cartesian2d",
      encode: { x: 0, y: [1, 2] },
      data: items,
      renderItem: (params: CustomSeriesRenderItemParams, api: CustomSeriesRenderItemAPI) => {
        const item = items[params.dataIndex];
        if (item === undefined) return null;
        const low = api.coord([params.dataIndex, numericDimension(api, 1)]);
        const high = api.coord([params.dataIndex, numericDimension(api, 2)]);
        const width = Math.min(categoryWidth(api) * 0.6, 42);
        return zrenderElement(
          "rect",
          { x: low[0] - width / 2, y: Math.min(low[1], high[1]), width, height: Math.abs(high[1] - low[1]), r: [3, 3, 0, 0] },
          { fill: item.color },
          {
            style: {
              text: item.total ? formatValue(item.change, config.valueFormat) : signedText(item.change, config.valueFormat),
              fill: palette.mutedForeground,
              font: `10px ${palette.fontFamily}`,
            },
          },
        );
      },
    }],
  };
};

const heatmapOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const colors = paletteOf(config, palette);
  const xName = config.x ?? "";
  const yName = config.y === undefined || Array.isArray(config.y) ? "" : config.y;
  const valueName = config.value ?? "";
  const xs = uniqueLabels(rows.map((row) => labelOf(row[xName])));
  const ys = uniqueLabels(rows.map((row) => labelOf(row[yName])));
  const values = rows.map((row) => numberOrNull(row[valueName])).filter((value): value is number => value !== null);
  const minimum = values.length === 0 ? 0 : Math.min(...values);
  const maximum = values.length === 0 ? 1 : Math.max(...values);
  return {
    grid: gridOf(config.title !== undefined, 16, { bottom: 48 }),
    xAxis: { ...categoryAxis(xs, palette), splitArea: { show: true } },
    yAxis: { ...categoryAxis(ys, palette), splitArea: { show: true } },
    visualMap: {
      min: minimum,
      max: maximum,
      calculable: false,
      orient: "horizontal",
      left: "center",
      bottom: 0,
      textStyle: { color: palette.mutedForeground, fontSize: 10 },
      inRange: { color: [colorAt(colors, 0), colorAt(colors, 5)] },
    },
    series: [{
      type: "heatmap",
      name: valueName,
      data: rows.flatMap((row, rawIndex) => {
        const value = numberOrNull(row[valueName]);
        if (value === null) return [];
        return [{ value: [xs.indexOf(labelOf(row[xName])), ys.indexOf(labelOf(row[yName])), value], rawIndex }];
      }),
      label: { show: false },
      itemStyle: { borderColor: palette.card, borderWidth: 1 },
    }],
  };
};

const scatterOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const colors = paletteOf(config, palette);
  const marks = buildMarks(config, palette);
  const xName = config.x ?? "";
  const yName = config.y === undefined || Array.isArray(config.y) ? "" : config.y;
  const groupName = config.series;
  const groups = groupName === undefined ? [undefined] : uniqueLabels(rows.map((row) => labelOf(row[groupName])));
  const sizeName = config.size;
  const names = groups.map((group) => group ?? yName);
  const series = groups.map((group, index) => ({
    type: "scatter",
    name: group ?? yName,
    color: colorAt(colors, index),
    itemStyle: { color: colorAt(colors, index), opacity: 0.85 },
    data: rows.flatMap((row, rawIndex) => {
      if (group !== undefined && groupName !== undefined && labelOf(row[groupName]) !== group) return [];
      const x = numberOrNull(row[xName]);
      const y = numberOrNull(row[yName]);
      if (x === null || y === null) return [];
      const size = sizeName === undefined ? undefined : row[sizeName];
      return [{
        value: [x, y],
        rawIndex,
        symbolSize: isNumberValue(size) ? Math.max(4, Math.min(28, 4 + Math.sqrt(size) * 2)) : 7,
      }];
    }),
  }));
  return {
    xAxis: valueAxis(palette, config.valueFormat),
    yAxis: valueAxis(palette, config.valueFormat),
    names,
    series: marks === null ? series : series.map((entry, index) => index === 0 ? { ...entry, ...marks } : entry),
  };
};

const boxPlotOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const colors = paletteOf(config, palette);
  const xName = config.x ?? "";
  const valueName = config.value ?? "";
  const groups = uniqueLabels(rows.map((row) => labelOf(row[xName])));
  const quantile = (sorted: readonly number[], ratio: number): number => {
    if (sorted.length === 0) return 0;
    const position = (sorted.length - 1) * ratio;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    const weight = position - lower;
    const start = sorted[lower] ?? 0;
    const end = sorted[upper] ?? start;
    return start + (end - start) * weight;
  };
  const data = groups.map((group) => {
    const values = rows
      .filter((row) => labelOf(row[xName]) === group)
      .map((row) => numberOrNull(row[valueName]))
      .filter((value): value is number => value !== null)
      .sort((left, right) => left - right);
    return {
      value: [
        values[0] ?? 0,
        quantile(values, 0.25),
        quantile(values, 0.5),
        quantile(values, 0.75),
        values[values.length - 1] ?? 0,
      ],
      name: group,
    };
  });
  return {
    xAxis: categoryAxis(groups, palette),
    yAxis: valueAxis(palette, config.valueFormat),
    series: [{
      type: "boxplot",
      name: valueName,
      data,
      itemStyle: { color: colorAt(colors, 0), borderColor: colorAt(colors, 0) },
    }],
  };
};

const sankeyOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const sourceName = config.source ?? "";
  const targetName = config.target ?? "";
  const valueName = config.value ?? "";
  const nodes = uniqueLabels(rows.flatMap((row) => [labelOf(row[sourceName]), labelOf(row[targetName])]));
  const links = rows.map((row, rawIndex) => ({
    source: labelOf(row[sourceName]),
    target: labelOf(row[targetName]),
    value: numberOrNull(row[valueName]) ?? 0,
    rawIndex,
  }));
  return {
    series: [{
      type: "sankey",
      left: 12,
      right: 96,
      top: config.title === undefined ? 16 : 16 + TITLE_HEIGHT,
      bottom: 16,
      data: nodes.map((name) => ({ name })),
      links,
      nodeGap: 8,
      nodeWidth: 12,
      lineStyle: { color: "gradient", opacity: 0.28, curveness: 0.5 },
      label: { color: palette.foreground, fontSize: 11 },
      emphasis: { focus: "adjacency" },
    }],
  };
};

export function buildEChartsOption(config: SingleChartConfig, palette: ResolvedChartPalette): EChartsCoreOption {
  const rows = expandChartRows(config.data);
  const legendOf = (names: readonly string[]) => ({
    top: 0,
    right: 0,
    type: "scroll",
    data: [...names],
    textStyle: { color: palette.mutedForeground, fontSize: 11 },
  });
  const colors = paletteOf(config, palette);
  const title = config.title === undefined ? {} : {
    title: {
      text: config.title,
      subtext: config.subtitle ?? "",
      left: 0,
      top: 0,
      textStyle: { color: palette.foreground, fontSize: 13, fontWeight: 600 },
      subtextStyle: { color: palette.mutedForeground, fontSize: 11 },
    },
  };
  const tooltip = {
    trigger: ITEM_TOOLTIP.has(config.type) ? "item" : "axis",
    confine: true,
    backgroundColor: palette.card,
    borderColor: palette.border,
    textStyle: { color: palette.foreground, fontSize: 11 },
    axisPointer: { type: "line", lineStyle: { color: palette.border } },
    formatter: (params: ChartTooltipParam | ChartTooltipParam[]): string => (
      tooltipTextForParams(config, rows, Array.isArray(params) ? params : [params])
    ),
  };
  const option: EChartsCoreOption = {
    animation: !palette.reducedMotion,
    animationDuration: 240,
    animationDurationUpdate: 160,
    color: colors,
    textStyle: { color: palette.foreground, fontFamily: palette.fontFamily },
    tooltip,
    ...title,
  };

  switch (config.type) {
    case "line":
    case "area": {
      const cartesian = cartesianOption(config, rows, palette);
      option.xAxis = cartesian.xAxis;
      option.yAxis = cartesian.yAxis;
      option.grid = gridOf(config.title !== undefined, 24);
      option.legend = legendOf(cartesian.names);
      option.series = cartesian.series;
      return option;
    }
    case "bar": {
      const cartesian = cartesianOption(config, rows, palette);
      option.xAxis = config.horizontal === true ? valueAxis(palette, config.valueFormat) : cartesian.xAxis;
      option.yAxis = config.horizontal === true ? cartesian.xAxis : cartesian.yAxis;
      option.grid = gridOf(config.title !== undefined, 24);
      option.legend = legendOf(cartesian.names);
      option.series = cartesian.series;
      return option;
    }
    case "sparkline": {
      const cartesian = cartesianOption({ ...config, stacked: false }, rows, palette);
      option.grid = { left: 0, right: 0, top: 4, bottom: 4 };
      option.xAxis = { ...hiddenAxis, type: "category", data: rows.map((row) => labelOf(row[config.x ?? ""])) };
      option.yAxis = hiddenAxis;
      option.series = cartesian.series;
      return option;
    }
    case "pie": {
      const pie = pieSeries(config, rows, palette);
      option.legend = pie.legend;
      option.series = pie.series;
      return option;
    }
    case "funnel": {
      option.series = funnelSeries(config, rows, palette).series;
      return option;
    }
    case "ranking": {
      const ranking = rankingOption(config, rows, palette);
      option.grid = ranking.grid;
      option.xAxis = ranking.xAxis;
      option.yAxis = ranking.yAxis;
      option.series = ranking.series;
      return option;
    }
    case "histogram": {
      const histogram = histogramOption(config, rows, palette);
      option.xAxis = histogram.xAxis;
      option.yAxis = histogram.yAxis;
      option.grid = gridOf(config.title !== undefined, 16);
      option.series = histogram.series;
      return option;
    }
    case "waterfall": {
      const waterfall = waterfallOption(config, rows, palette);
      option.xAxis = waterfall.xAxis;
      option.yAxis = waterfall.yAxis;
      option.grid = gridOf(config.title !== undefined, 24);
      option.series = waterfall.series;
      return option;
    }
    case "heatmap": {
      const heatmap = heatmapOption(config, rows, palette);
      option.grid = heatmap.grid;
      option.xAxis = heatmap.xAxis;
      option.yAxis = heatmap.yAxis;
      option.visualMap = heatmap.visualMap;
      option.series = heatmap.series;
      return option;
    }
    case "scatter": {
      const scatter = scatterOption(config, rows, palette);
      option.xAxis = scatter.xAxis;
      option.yAxis = scatter.yAxis;
      option.grid = gridOf(config.title !== undefined, 24);
      option.legend = legendOf(scatter.names);
      option.series = scatter.series;
      return option;
    }
    case "box-plot": {
      const boxPlot = boxPlotOption(config, rows, palette);
      option.xAxis = boxPlot.xAxis;
      option.yAxis = boxPlot.yAxis;
      option.grid = gridOf(config.title !== undefined, 16);
      option.series = boxPlot.series;
      return option;
    }
    case "sankey": {
      option.series = sankeyOption(config, rows, palette).series;
      return option;
    }
  }
}
