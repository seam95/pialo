import type {
  ChartAnnotation,
  ChartRow,
  ChartSort,
  ReferenceBand,
  ReferenceLine,
  Scalar,
  SingleChartConfig,
  ValueFormat,
  WireJson,
} from "@pialo/contracts";
import { expandChartRows } from "@pialo/contracts";
import type { EChartsCoreOption } from "echarts/core";

import type { ResolvedChartPalette } from "./themeAdapter.js";

export interface ChartTooltipParam {
  dataIndex?: number;
  name?: string;
  seriesName?: string;
  value?: WireJson;
}

interface TooltipParams extends ChartTooltipParam {}

export const tooltipRowFor = (
  config: SingleChartConfig,
  rows: readonly ChartRow[],
  param: ChartTooltipParam,
): ChartRow | undefined => {
  if (config.type !== "scatter" || !Array.isArray(param.value)) return undefined;
  const xValue = param.value[0];
  const yValue = param.value[1];
  if (!isNumberValue(xValue) || !isNumberValue(yValue)) return undefined;
  const xName = config.x ?? "";
  const yName = config.y === undefined || Array.isArray(config.y) ? "" : config.y;
  const seriesName = config.series;
  return rows.find((row) => (
    numberOrNull(row[xName]) === xValue
    && numberOrNull(row[yName]) === yValue
    && (seriesName === undefined || labelOf(row[seriesName]) === param.seriesName)
  ));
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

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => HTML_ENTITIES.get(character) ?? character);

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
  return `${decimalText(scaled, unit === 0 ? 0 : decimals)} ${units[unit] ?? "B"}`;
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
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: format.currency,
        maximumFractionDigits: decimals,
      }).format(clamped);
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

export function tooltipRowText(row: ChartRow, config: SingleChartConfig, format?: ValueFormat): string {
  const labelName = config.label ?? config.x ?? config.source;
  const lines: string[] = [];
  if (labelName !== undefined) lines.push(`<b>${escapeHtml(labelOf(row[labelName]))}</b>`);
  for (const name of seriesValueNames(config)) {
    lines.push(`${escapeHtml(name)}: ${formatValue(numberOrNull(row[name]), format)}`);
  }
  for (const field of config.tooltipFields ?? []) {
    lines.push(`${escapeHtml(field)}: ${escapeHtml(labelOf(row[field]))}`);
  }
  return lines.join("<br/>");
}

const paletteOf = (config: SingleChartConfig, palette: ResolvedChartPalette): string[] => {
  const colors = config.colors ?? palette.series;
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

const lineSeries = (
  name: string,
  data: readonly (number | null)[],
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

const barSeries = (name: string, data: readonly (number | null)[], color: string, stack: string | undefined) => ({
  type: "bar",
  name,
  data,
  color,
  barMaxWidth: 42,
  itemStyle: { color, borderRadius: [3, 3, 0, 0] },
  stack,
});

const buildMarks = (config: SingleChartConfig, palette: ResolvedChartPalette) => {
  const lineData = (config.referenceLines ?? []).map((line: ReferenceLine) => (
    line.axis === "y"
      ? { yAxis: line.value, name: line.label ?? "" }
      : { xAxis: line.value, name: line.label ?? "" }
  ));
  const bandData = (config.referenceBands ?? []).map((band: ReferenceBand) => [
    band.axis === "y"
      ? { yAxis: band.from, name: band.label ?? "" }
      : { xAxis: band.from, name: band.label ?? "" },
    band.axis === "y" ? { yAxis: band.to } : { xAxis: band.to },
  ]);
  const pointData = (config.annotations ?? []).map((annotation: ChartAnnotation) => ({
    coord: [annotation.x ?? "", annotation.y ?? 0],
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
  const categories = rows.map((row) => labelOf(row[xName]));
  const yColumns = config.y === undefined ? [] : Array.isArray(config.y) ? config.y : [config.y];
  const groupName = config.series;
  const groupValues = groupName === undefined ? [] : uniqueLabels(rows.map((row) => labelOf(row[groupName])));

  const seriesAt = (name: string, data: (number | null)[], color: string) => (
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
      const groupRows = rows.filter((row) => labelOf(row[groupName]) === group);
      const groupCategories = uniqueLabels(groupRows.map((row) => labelOf(row[xName])));
      const valueByCategory = new Map(groupCategories.map((category) => [
        category,
        numberOrNull(groupRows.find((row) => labelOf(row[xName]) === category)?.[column]),
      ]));
      const data = categories.map((category) => valueByCategory.get(category) ?? null);
      return seriesAt(`${group} · ${column}`, data, colorAt(colors, groupIndex * yColumns.length + columnIndex));
    }));

  const uncertainty = config.uncertainty;
  const bandSeries = uncertainty === undefined || yColumns.length === 0
    ? []
    : [
      {
        type: "line",
        name: `${uncertainty.lower}–${uncertainty.upper}`,
        data: rows.map((row) => numberOrNull(row[uncertainty.lower])),
        stack: "viz-uncertainty",
        symbol: "none",
        lineStyle: { opacity: 0 },
        areaStyle: { opacity: 0 },
        silent: true,
        connectNulls: false,
      },
      {
        type: "line",
        name: `${uncertainty.lower}–${uncertainty.upper} range`,
        data: rows.map((row) => {
          const lower = numberOrNull(row[uncertainty.lower]);
          const upper = numberOrNull(row[uncertainty.upper]);
          return lower === null || upper === null ? null : upper - lower;
        }),
        stack: "viz-uncertainty",
        symbol: "none",
        lineStyle: { opacity: 0 },
        areaStyle: { color: colorAt(colors, 0), opacity: 0.14 },
        silent: true,
        connectNulls: false,
      },
    ];

  const allSeries = [...series.map((entry) => ({ ...entry, stack: config.stacked === true ? "viz-series" : undefined })), ...bandSeries];
  const marks = buildMarks(config, palette);
  return {
    xAxis: categories.length === 0 ? hiddenAxis : categoryAxis(categories, palette),
    yAxis: valueAxis(palette, config.valueFormat),
    series: marks === null ? allSeries : allSeries.map((entry, index) => index === 0 ? { ...entry, ...marks } : entry),
  };
};

const pieSeries = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const labelName = config.label ?? "";
  const valueName = config.value ?? "";
  const items = rows.map((row) => ({ name: labelOf(row[labelName]), value: numberOrNull(row[valueName]) ?? 0 }));
  const sort = config.sort ?? "none";
  const sorted = sort === "none" ? items : [...items].sort((left, right) => sort === "asc" ? left.value - right.value : right.value - left.value);
  return {
    legend: { top: 0, right: 0, type: "scroll", textStyle: { color: palette.mutedForeground, fontSize: 11 } },
    series: [{
      type: "pie",
      name: config.title ?? "share",
      radius: config.donut === true ? ["42%", "68%"] : "68%",
      center: ["50%", "54%"],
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
  const items = rows.map((row) => ({ name: labelOf(row[labelName]), value: numberOrNull(row[valueName]) ?? 0 }));
  return {
    series: [{
      type: "funnel",
      left: "8%",
      right: "8%",
      top: 16,
      bottom: 8,
      sort: config.sort ?? "desc",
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
  const items = rows
    .map((row) => ({ name: labelOf(row[labelName]), value: numberOrNull(row[valueName]) ?? 0 }))
    .sort((left, right) => config.sort === "asc" ? left.value - right.value : right.value - left.value);
  return {
    grid: { left: 8, right: 24, top: 12, bottom: 8, containLabel: true },
    xAxis: valueAxis(palette, config.valueFormat),
    yAxis: { ...categoryAxis(items.map((item) => item.name), palette), inverse: true, boundaryGap: true },
    series: [{
      type: "bar",
      name: valueName,
      data: items.map((item) => item.value),
      color: colorAt(colors, 0),
      barMaxWidth: 22,
      itemStyle: { color: colorAt(colors, 0), borderRadius: [0, 3, 3, 0] },
      label: { show: true, position: "right", color: palette.mutedForeground, fontSize: 10, formatter: (params: TooltipParams & { value?: number }) => formatValue(params.value ?? null, config.valueFormat) },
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
    yAxis: valueAxis(palette),
    series: [barSeries("count", counts, colorAt(colors, 0), undefined)],
  };
};

const waterfallOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const colors = paletteOf(config, palette);
  const xName = config.x ?? "";
  const valueName = config.value ?? "";
  const kindName = config.kind;
  const bases: number[] = [];
  const deltas: number[] = [];
  const items: { value: number; itemStyle: { color: string } }[] = [];
  let running = 0;
  for (const row of rows) {
    const value = numberOrNull(row[valueName]) ?? 0;
    const kind = kindName === undefined ? "delta" : labelOf(row[kindName]);
    const total = kind === "total";
    const start = total ? 0 : running + Math.min(0, value);
    bases.push(start);
    deltas.push(Math.abs(value));
    items.push({ value: Math.abs(value), itemStyle: { color: colorAt(colors, total ? 0 : value >= 0 ? 1 : 4) } });
    running = total ? value : running + value;
  }
  return {
    xAxis: categoryAxis(rows.map((row) => labelOf(row[xName])), palette),
    yAxis: valueAxis(palette, config.valueFormat),
    series: [
      {
        type: "bar",
        name: "base",
        data: bases,
        stack: "viz-waterfall",
        silent: true,
        itemStyle: { color: "transparent" },
        tooltip: { show: false },
      },
      {
        type: "bar",
        name: valueName,
        data: items,
        stack: "viz-waterfall",
        barMaxWidth: 42,
        label: { show: true, position: "top", color: palette.mutedForeground, fontSize: 10 },
      },
    ],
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
    grid: { left: 8, right: 16, top: 16, bottom: 48, containLabel: true },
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
      data: rows.flatMap((row) => {
        const value = numberOrNull(row[valueName]);
        if (value === null) return [];
        return [[xs.indexOf(labelOf(row[xName])), ys.indexOf(labelOf(row[yName])), value]];
      }),
      label: { show: false },
      itemStyle: { borderColor: palette.card, borderWidth: 1 },
    }],
  };
};

const scatterOption = (config: SingleChartConfig, rows: readonly ChartRow[], palette: ResolvedChartPalette) => {
  const colors = paletteOf(config, palette);
  const xName = config.x ?? "";
  const yName = config.y === undefined || Array.isArray(config.y) ? "" : config.y;
  const groupName = config.series;
  const groups = groupName === undefined ? [undefined] : uniqueLabels(rows.map((row) => labelOf(row[groupName])));
  const sizeName = config.size;
  const series = groups.map((group, index) => {
    const groupRows = group === undefined || groupName === undefined
      ? rows
      : rows.filter((row) => labelOf(row[groupName]) === group);
    return {
      type: "scatter",
      name: group ?? yName,
      color: colorAt(colors, index),
      itemStyle: { color: colorAt(colors, index), opacity: 0.85 },
      symbolSize: (value: readonly number[]) => {
        const size = sizeName === undefined ? undefined : groupRows.find((row) => numberOrNull(row[xName]) === value[0] && numberOrNull(row[yName]) === value[1])?.[sizeName];
        return isNumberValue(size) ? Math.max(4, Math.min(28, 4 + Math.sqrt(size) * 2)) : 7;
      },
      data: groupRows.flatMap((row) => {
        const x = numberOrNull(row[xName]);
        const y = numberOrNull(row[yName]);
        return x === null || y === null ? [] : [[x, y]];
      }),
    };
  });
  return {
    xAxis: valueAxis(palette, config.valueFormat),
    yAxis: valueAxis(palette, config.valueFormat),
    series,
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
    return [
      values[0] ?? 0,
      quantile(values, 0.25),
      quantile(values, 0.5),
      quantile(values, 0.75),
      values[values.length - 1] ?? 0,
    ];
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
  const links = rows.map((row) => ({
    source: labelOf(row[sourceName]),
    target: labelOf(row[targetName]),
    value: numberOrNull(row[valueName]) ?? 0,
  }));
  return {
    series: [{
      type: "sankey",
      left: 12,
      right: 96,
      top: 16,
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
    trigger: config.type === "pie" || config.type === "funnel" || config.type === "sankey" ? "item" : "axis",
    confine: true,
    backgroundColor: palette.card,
    borderColor: palette.border,
    textStyle: { color: palette.foreground, fontSize: 11 },
    axisPointer: { type: "line", lineStyle: { color: palette.border } },
    formatter: (params: TooltipParams | TooltipParams[]): string => {
      const first = Array.isArray(params) ? params[0] : params;
      if (first === undefined) return "";
      const row = tooltipRowFor(config, rows, first)
        ?? (first.dataIndex === undefined
          ? rows.find((candidate) => labelOf(candidate[config.label ?? ""]) === first.name)
          : rows[first.dataIndex]);
      return row === undefined ? (first.name ?? "") : tooltipRowText(row, config, config.valueFormat);
    },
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
      option.grid = { left: 8, right: 16, top: config.title === undefined ? 24 : 48, bottom: 8, containLabel: true };
      option.legend = { top: 0, right: 0, type: "scroll", textStyle: { color: palette.mutedForeground, fontSize: 11 } };
      option.series = cartesian.series;
      return option;
    }
    case "bar": {
      const cartesian = cartesianOption(config, rows, palette);
      option.xAxis = config.horizontal === true ? valueAxis(palette, config.valueFormat) : cartesian.xAxis;
      option.yAxis = config.horizontal === true ? cartesian.xAxis : cartesian.yAxis;
      option.grid = { left: 8, right: 16, top: config.title === undefined ? 24 : 48, bottom: 8, containLabel: true };
      option.legend = { top: 0, right: 0, type: "scroll", textStyle: { color: palette.mutedForeground, fontSize: 11 } };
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
      option.grid = { left: 8, right: 16, top: config.title === undefined ? 16 : 44, bottom: 8, containLabel: true };
      option.series = histogram.series;
      return option;
    }
    case "waterfall": {
      const waterfall = waterfallOption(config, rows, palette);
      option.xAxis = waterfall.xAxis;
      option.yAxis = waterfall.yAxis;
      option.grid = { left: 8, right: 16, top: config.title === undefined ? 24 : 48, bottom: 8, containLabel: true };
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
      option.grid = { left: 8, right: 16, top: config.title === undefined ? 24 : 48, bottom: 8, containLabel: true };
      option.legend = { top: 0, right: 0, type: "scroll", textStyle: { color: palette.mutedForeground, fontSize: 11 } };
      option.series = scatter.series;
      return option;
    }
    case "box-plot": {
      const boxPlot = boxPlotOption(config, rows, palette);
      option.xAxis = boxPlot.xAxis;
      option.yAxis = boxPlot.yAxis;
      option.grid = { left: 8, right: 16, top: config.title === undefined ? 16 : 44, bottom: 8, containLabel: true };
      option.series = boxPlot.series;
      return option;
    }
    case "sankey": {
      option.series = sankeyOption(config, rows, palette).series;
      return option;
    }
  }
}
