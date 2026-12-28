import type { ChartRow, SingleChartConfig } from "@pialo/contracts";

import { formatValue } from "./formatValue.js";
import type { ResolvedChartPalette } from "./themeAdapter.js";

export interface ChartSeriesPoint {
  value: number | null;
  rawIndex: number;
}

export const barSeries = (
  name: string,
  data: readonly (number | null | ChartSeriesPoint)[],
  color: string,
  stack: string | undefined,
) => ({
  type: "bar",
  name,
  data,
  color,
  barMaxWidth: 42,
  itemStyle: { color, borderRadius: [3, 3, 0, 0] },
  stack,
});

const barValueLabelOf = (
  config: SingleChartConfig,
  palette: ResolvedChartPalette,
  position: "top" | "right",
) => ({
  show: true,
  position,
  color: palette.mutedForeground,
  fontSize: 10,
  formatter: (params: { value?: number | null }) => formatValue(params.value ?? null, config.valueFormat),
});

export const barValueLabelAt = (
  config: SingleChartConfig,
  palette: ResolvedChartPalette,
  index: number,
  count: number,
) => {
  if (config.type !== "bar" || config.valueLabels === false) return undefined;
  if (config.stacked === true && index < count - 1) return undefined;
  return barValueLabelOf(config, palette, config.horizontal === true ? "right" : "top");
};

export const withBarValueLabel = (
  series: ReturnType<typeof barSeries>,
  label: ReturnType<typeof barValueLabelOf> | undefined,
) => {
  if (label === undefined) return series;
  return { ...series, label, labelLayout: { hideOverlap: true } };
};

export interface WaterfallItem {
  value: number[];
  change: number;
  total: boolean;
  rawIndex: number;
  color: string;
}

export const appendWaterfallTotal = (
  config: SingleChartConfig,
  rows: readonly ChartRow[],
  items: WaterfallItem[],
  categories: string[],
  running: number,
  totalColor: string,
): void => {
  const kindName = config.kind;
  const hasTotal = kindName !== undefined && rows.some((row) => row[kindName] === "total");
  if (hasTotal || items.length === 0) return;
  const index = items.length;
  categories.push(config.totalLabel ?? "Total");
  items.push({
    value: [index, Math.min(0, running), Math.max(0, running), running, running],
    change: running,
    total: true,
    rawIndex: -1,
    color: totalColor,
  });
};
