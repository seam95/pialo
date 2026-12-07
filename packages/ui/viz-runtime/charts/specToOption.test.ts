import { describe, expect, test } from "bun:test";
import type { EChartsCoreOption } from "echarts/core";
import { expandChartRows } from "@pialo/contracts";
import type { ChartRow, SingleChartConfig, StandardChartType, ValueFormat, WireJson } from "@pialo/contracts";

import { buildEChartsOption, formatValue, tooltipRowFor, tooltipRowText, tooltipTextFor, tooltipTextForParams } from "./specToOption";
import type { ResolvedChartPalette } from "./themeAdapter";

const palette: ResolvedChartPalette = {
  series: ["#1d4ed8", "#0f766e", "#b45309", "#9333ea", "#be123c", "#4d7c0f"],
  foreground: "#111827",
  mutedForeground: "#6b7280",
  border: "#d1d5db",
  card: "#ffffff",
  fontFamily: "system-ui",
  reducedMotion: false,
};

type JsonObject = { [key: string]: WireJson };

const isJsonObject = (value: WireJson): value is JsonObject => Object.prototype.toString.call(value) === "[object Object]";

const jsonOf = (option: EChartsCoreOption): JsonObject => {
  const parsed: WireJson = JSON.parse(JSON.stringify(option));
  if (!isJsonObject(parsed)) throw new Error("expected an option object");
  return parsed;
};

const seriesOf = (option: EChartsCoreOption): JsonObject[] => {
  const series = jsonOf(option).series;
  if (!Array.isArray(series)) throw new Error("expected a series array");
  return series.map((entry) => {
    if (!isJsonObject(entry)) throw new Error("expected a series object");
    return entry;
  });
};

const dataOf = (series: JsonObject): WireJson[] => {
  const data = series.data;
  if (!Array.isArray(data)) throw new Error("expected series data");
  return data;
};

const line = (overrides: Partial<SingleChartConfig> = {}): SingleChartConfig => ({
  type: "line",
  x: "month",
  y: ["p50", "p99"],
  data: {
    columns: ["month", "p50", "p99", "requests"],
    rows: [["Jan", 100, 190, 12], ["Feb", null, 210, 18], ["Mar", 130, 220, 21]],
  },
  ...overrides,
});

const chartFor = (type: StandardChartType): SingleChartConfig => {
  const base: SingleChartConfig = { type, data: { columns: [], rows: [] } };
  switch (type) {
    case "line":
    case "area":
    case "bar":
    case "sparkline":
      return { ...base, x: "x", y: "y", data: { columns: ["x", "y"], rows: [["a", 1], ["b", null], ["c", 3]] } };
    case "pie":
    case "funnel":
    case "ranking":
      return { ...base, label: "name", value: "value", data: { rows: [{ name: "a", value: 3 }, { name: "b", value: 1 }] } };
    case "histogram":
      return { ...base, value: "value", bins: 4, data: { columns: ["value"], rows: [[1], [2], [2], [5], [9]] } };
    case "waterfall":
      return {
        ...base,
        x: "step",
        value: "delta",
        kind: "kind",
        data: { columns: ["step", "delta", "kind"], rows: [["start", 10, "total"], ["gain", 5, "delta"], ["loss", -2, "delta"]] },
      };
    case "heatmap":
      return {
        ...base,
        x: "hour",
        y: "day",
        value: "count",
        data: { columns: ["hour", "day", "count"], rows: [[0, "Mon", 1], [1, "Mon", 4], [0, "Tue", 2]] },
      };
    case "scatter":
      return { ...base, x: "size", y: "ms", series: "kind", data: { columns: ["size", "ms", "kind"], rows: [[1, 2, "api"], [3, 4, "api"], [2, 6, "sql"]] } };
    case "box-plot":
      return { ...base, x: "region", value: "ms", data: { columns: ["region", "ms"], rows: [["eu", 1], ["eu", 2], ["eu", 3], ["us", 4]] } };
    case "sankey":
      return { ...base, source: "from", target: "to", value: "n", data: { rows: [{ from: "a", to: "b", n: 2 }, { from: "b", to: "c", n: 1 }] } };
  }
};

describe("buildEChartsOption", () => {
  test("every standard chart type becomes an option with a typed series", () => {
    const expected: [StandardChartType, string][] = [
      ["line", "line"],
      ["area", "line"],
      ["bar", "bar"],
      ["pie", "pie"],
      ["histogram", "bar"],
      ["waterfall", "bar"],
      ["heatmap", "heatmap"],
      ["scatter", "scatter"],
      ["funnel", "funnel"],
      ["box-plot", "boxplot"],
      ["sparkline", "line"],
      ["ranking", "bar"],
      ["sankey", "sankey"],
    ];
    for (const [type, optionType] of expected) {
      const option = buildEChartsOption(chartFor(type), palette);
      const series = seriesOf(option);
      expect(series.length).toBeGreaterThan(0);
      expect(series[0]?.type).toBe(optionType);
    }
  });

  test("line and area keep null gaps without connecting them", () => {
    for (const type of ["line", "area"] as const) {
      const option = buildEChartsOption(line({ type, y: "p50" }), palette);
      for (const series of seriesOf(option)) {
        expect(series.connectNulls).toBe(false);
        expect(dataOf(series)).toContain(null);
      }
    }
  });

  test("percent, currency and decimals format their values", () => {
    expect(formatValue(0.256, { style: "percent", decimals: 1 })).toBe("25.6%");
    expect(formatValue(12.345, { style: "currency", currency: "USD", decimals: 2 })).toContain("12.35");
    expect(formatValue(12.345, { style: "number", decimals: 1 })).toBe("12.3");
    expect(formatValue(null, { style: "number" })).toBe("—");
    expect(formatValue(1500, { style: "bytes" })).toBe("1.5 KB");
    expect(formatValue(1234, { style: "duration", unit: "ms" })).toBe("1.2 s");
  });

  test("valueFormat min and max clamp the displayed value", () => {
    const format: ValueFormat = { style: "number", min: 0, max: 100 };
    expect(formatValue(-5, format)).toBe("0");
    expect(formatValue(150, format)).toBe("100");
  });

  test("tooltipFields expose raw values beside the formatted series value", () => {
    const config = line({ y: "p50", tooltipFields: ["requests"] });
    const row: ChartRow = { month: "Jan", p50: 100, p99: 190, requests: 12 };
    const text = tooltipRowText(row, config, { style: "number", decimals: 0 });
    expect(text).toContain("p50");
    expect(text).toContain("100");
    expect(text).toContain("requests");
    expect(text).toContain("12");

    const tooltip = jsonOf(buildEChartsOption(config, palette)).tooltip;
    if (!isJsonObject(tooltip)) throw new Error("expected a tooltip object");
    expect(tooltip.trigger).toBe("axis");
    expect(tooltip.formatter).toBeUndefined();
  });

  test("a grouped cartesian chart keeps one category per x value", () => {
    const config: SingleChartConfig = {
      type: "bar",
      x: "week",
      y: "count",
      series: "region",
      data: { columns: ["week", "region", "count"], rows: [["W1", "eu", 1], ["W1", "us", 2], ["W2", "eu", 3], ["W2", "us", 4]] },
    };
    const option = buildEChartsOption(config, palette);
    const xAxis = jsonOf(option).xAxis;
    if (!isJsonObject(xAxis)) throw new Error("expected an x axis");
    expect(xAxis.data).toEqual(["W1", "W2"]);
    const series = seriesOf(option);
    expect(series.length).toBe(2);
    for (const entry of series) expect(dataOf(entry).length).toBe(2);
    const rows = expandChartRows(config.data);
    expect(tooltipTextFor(config, rows, { data: { rawIndex: 2 }, value: 3 })).toContain("W2");
    expect(tooltipTextFor(config, rows, { data: { rawIndex: 2 }, value: 3 })).toContain("3");
  });

  test("a sparse grouped chart shows the hovered category's own row", () => {
    const config: SingleChartConfig = {
      type: "bar",
      x: "x",
      y: "n",
      series: "series",
      data: {
        rows: [
          { x: "A", series: "W1", n: 3 },
          { x: "A", series: "W2", n: 5 },
          { x: "B", series: "W2", n: 7 },
        ],
      },
    };
    const rows = expandChartRows(config.data);
    const text = tooltipTextForParams(config, rows, [
      { dataIndex: 1, name: "B", value: null, data: null },
      { dataIndex: 1, name: "B", value: 7, data: { value: 7, rawIndex: 2 } },
    ]);
    expect(text).toContain("B");
    expect(text).toContain("7");
    expect(text).not.toContain("A");
    expect(text).not.toContain("5");
    expect(tooltipTextFor(config, rows, { dataIndex: 1, name: "B", value: null })).not.toContain("A");
  });

  test("sorted pie and ranking tooltips use the raw row", () => {
    const pie: SingleChartConfig = {
      type: "pie",
      label: "name",
      value: "value",
      sort: "desc",
      data: { rows: [{ name: "a", value: 1 }, { name: "b", value: 9 }, { name: "c", value: 5 }] },
    };
    const pieRows = expandChartRows(pie.data);
    expect(tooltipTextFor(pie, pieRows, { dataIndex: 0, data: { rawIndex: 0 } })).toContain("a");
    expect(tooltipTextFor(pie, pieRows, { dataIndex: 0, name: "a", data: { rawIndex: 0 } })).toContain("a");

    const ranking: SingleChartConfig = {
      type: "ranking",
      label: "route",
      value: "p99",
      sort: "none",
      data: { rows: [{ route: "/b", p99: 1 }, { route: "/a", p99: 3 }] },
    };
    const option = buildEChartsOption(ranking, palette);
    const series = seriesOf(option)[0];
    if (!series) throw new Error("expected a series");
    const data = dataOf(series);
    expect(data.map((entry) => (isJsonObject(entry) ? entry.rawIndex : null))).toEqual([0, 1]);
  });

  test("histogram, box-plot, heatmap and sankey tooltips describe their own values", () => {
    const histogram: SingleChartConfig = chartFor("histogram");
    const histogramRows = expandChartRows(histogram.data);
    expect(tooltipTextFor(histogram, histogramRows, { name: "0–10", value: 3 })).toBe("0–10: 3");

    const boxPlot: SingleChartConfig = chartFor("box-plot");
    const boxRows = expandChartRows(boxPlot.data);
    const boxText = tooltipTextFor(boxPlot, boxRows, { name: "eu", value: [1, 2, 3, 4, 5] });
    expect(boxText).toContain("median");
    expect(boxText).toContain("5");

    const heatmap: SingleChartConfig = chartFor("heatmap");
    const heatRows = expandChartRows(heatmap.data);
    const heatText = tooltipTextFor(heatmap, heatRows, { value: [0, 0, 1] });
    expect(heatText).toContain("hour");
    expect(heatText).toContain("day");
    expect(heatText).toContain("Mon");

    const sankey: SingleChartConfig = chartFor("sankey");
    const sankeyRows = expandChartRows(sankey.data);
    const sankeyText = tooltipTextFor(sankey, sankeyRows, { data: { source: "a", target: "b", value: 2 } });
    expect(sankeyText).toContain("to");
    expect(sankeyText).toContain("b");

    const nodeText = tooltipTextFor(sankey, sankeyRows, { dataType: "node", name: "b", data: { name: "b" } });
    expect(nodeText).toContain("b");
    expect(nodeText).toContain("total");
    expect(nodeText).toContain("2");
  });

  test("the heatmap tooltip follows the hovered cell", () => {
    const tooltip = jsonOf(buildEChartsOption(chartFor("heatmap"), palette)).tooltip;
    if (!isJsonObject(tooltip)) throw new Error("expected a tooltip object");
    expect(tooltip.trigger).toBe("item");
  });

  test("scatter draws reference lines, bands and annotations", () => {
    const option = buildEChartsOption({
      ...chartFor("scatter"),
      referenceLines: [{ axis: "y", value: 4 }],
      referenceBands: [{ axis: "x", from: 1, to: 2 }],
      annotations: [{ x: 2, y: 6, label: "spike" }],
    }, palette);
    const first = seriesOf(option)[0];
    if (!first) throw new Error("expected a series");
    expect(first.markLine).toBeDefined();
    expect(first.markArea).toBeDefined();
    expect(first.markPoint).toBeDefined();
  });

  test("a var() color is resolved before ECharts sees it", () => {
    const resolved = { ...palette, resolveColor: (color: string) => color === "var(--viz-series-1)" ? "#123456" : color };
    const option = buildEChartsOption(line({ colors: ["var(--viz-series-1)"] }), resolved);
    expect(jsonOf(option).color).toEqual(["#123456"]);
    expect(seriesOf(option)[0]?.color).toBe("#123456");
  });

  test("funnel sort maps to the names ECharts expects", () => {
    const option = buildEChartsOption({ ...chartFor("funnel"), sort: "asc" }, palette);
    expect(seriesOf(option)[0]?.sort).toBe("ascending");
  });

  test("a horizontal bar swaps reference-line axes", () => {
    const option = buildEChartsOption({
      ...chartFor("bar"),
      horizontal: true,
      referenceLines: [{ axis: "y", value: 2 }],
    }, palette);
    const first = seriesOf(option)[0];
    if (!first) throw new Error("expected a series");
    const markLine = first.markLine;
    if (!isJsonObject(markLine)) throw new Error("expected a mark line");
    const data = markLine.data;
    if (!Array.isArray(data)) throw new Error("expected mark line data");
    const firstPoint = data[0];
    if (!isJsonObject(firstPoint)) throw new Error("expected a mark line point");
    expect(firstPoint.xAxis).toBe(2);
    expect(firstPoint.yAxis).toBeUndefined();
  });

  test("an unknown currency code falls back to a plain number instead of throwing", () => {
    const formatted = formatValue(1, { style: "currency", currency: "RMB" });
    expect(formatted).toContain("1");
  });

  test("a scatter tooltip uses the raw row index", () => {
    const config = chartFor("scatter");
    const rows = expandChartRows(config.data);
    expect(tooltipRowFor(config, rows, { dataIndex: 0, data: { rawIndex: 2 } })).toMatchObject({ kind: "sql", size: 2, ms: 6 });
  });

  test("reference lines, bands and annotations map to markLine, markArea and markPoint", () => {
    const option = buildEChartsOption(line({
      referenceLines: [{ axis: "y", value: 200, label: "SLO" }],
      referenceBands: [{ axis: "y", from: 100, to: 180, label: "target" }],
      annotations: [{ x: "Feb", y: 210, label: "deploy" }],
    }), palette);
    const first = seriesOf(option)[0];
    if (!first) throw new Error("expected a series");
    expect(first.markLine).toBeDefined();
    expect(first.markArea).toBeDefined();
    expect(first.markPoint).toBeDefined();
  });

  test("reduced motion turns every animation off", () => {
    const option = buildEChartsOption(line(), { ...palette, reducedMotion: true });
    expect(option.animation).toBe(false);
  });
});
