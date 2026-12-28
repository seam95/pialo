import { describe, expect, test } from "bun:test";
import type { EChartsCoreOption } from "echarts/core";
import { expandChartRows } from "@pialo/contracts";
import type { ChartRow, SingleChartConfig, StandardChartType, ValueFormat, WireJson } from "@pialo/contracts";

import { buildEChartsOption, formatValue, tooltipRowFor, tooltipRowText, tooltipTextFor, tooltipTextForParams } from "./specToOption";
import type { ChartTooltipParam } from "./specToOption";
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

const valueOf = (entry: WireJson | undefined): WireJson => {
  if (!isJsonObject(entry)) throw new Error("expected a data entry");
  return entry.value ?? null;
};

const dataOf = (series: JsonObject): WireJson[] => {
  const data = series.data;
  if (!Array.isArray(data)) throw new Error("expected series data");
  return data;
};

interface RenderApi {
  value: (dimension: number) => number;
  coord: (point: [number, number]) => [number, number];
  size: () => [number, number];
}

interface RenderedGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  r: number[];
}

interface RenderedElement {
  type: string;
  "shape": RenderedGeometry | { points: number[][] };
  textContent?: { style: { text: string } };
}

interface RangeItem {
  value: (number | null)[];
  rawIndex: number;
}

interface RawSeries {
  type?: string;
  data?: RangeItem[];
  renderItem?: (params: { dataIndex: number }, api: RenderApi) => RenderedElement | null;
}

const rawSeriesOf = (option: EChartsCoreOption): RawSeries[] => {
  const series = option.series;
  if (!Array.isArray(series)) throw new Error("expected a series array");
  return series.map((entry) => {
    // SAFETY: buildEChartsOption emits one plain object per series, and each test reads only the fields it asserts on.
    return entry as RawSeries;
  });
};

const rangeItemsOf = (series: RawSeries | undefined): RangeItem[] => {
  const data = series?.data;
  if (!Array.isArray(data)) throw new Error("expected range data");
  return data;
};

const renderApi = (value: (number | null)[]): RenderApi => ({
  value: (dimension: number): number => value[dimension] ?? Number.NaN,
  coord: (point: [number, number]): [number, number] => [point[0] * 40 + 20, 100 - point[1] * 10],
  size: (): [number, number] => [40, 400],
});

const tryRenderItemOf = (series: RawSeries | undefined, dataIndex: number, value: (number | null)[]): RenderedElement | null => {
  const renderItem = series?.renderItem;
  if (renderItem === undefined || Object.prototype.toString.call(renderItem) !== "[object Function]") {
    throw new Error("expected a render item");
  }
  return renderItem({ dataIndex }, renderApi(value));
};

const renderItemOf = (series: RawSeries | undefined, dataIndex: number, value: (number | null)[]): RenderedElement => {
  const rendered = tryRenderItemOf(series, dataIndex, value);
  if (rendered === null) throw new Error("expected a rendered element");
  return rendered;
};

const textOf = (element: RenderedElement): string | undefined => element.textContent?.style.text;

interface LabelSeries {
  label?: { show?: boolean; position?: string; formatter?: (params: { value?: unknown }) => string };
  labelLayout?: { hideOverlap?: boolean };
}

const labelSeriesOf = (option: EChartsCoreOption): LabelSeries[] => {
  const series = option.series;
  if (!Array.isArray(series)) throw new Error("expected a series array");
  return series.map((entry) => {
    // SAFETY: buildEChartsOption emits one plain object per series, and each test reads only the label fields it asserts on.
    return entry as LabelSeries;
  });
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
      ["waterfall", "custom"],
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

  test("grids keep their axis labels inside the layout the ECharts 6 way", () => {
    for (const type of ["line", "bar", "histogram", "waterfall", "heatmap", "scatter", "box-plot", "ranking"] as const) {
      const grid = jsonOf(buildEChartsOption(chartFor(type), palette)).grid;
      if (!isJsonObject(grid)) throw new Error(`expected a grid for ${type}`);
      expect(grid.containLabel).toBeUndefined();
      expect(grid.outerBoundsMode).toBe("same");
      expect(grid.outerBoundsContain).toBe("axisLabel");
    }
  });

  test("charts without their own grid move their content below a title", () => {
    const without = (type: StandardChartType): JsonObject => jsonOf(buildEChartsOption(chartFor(type), palette));
    const titled = (type: StandardChartType): JsonObject => jsonOf(buildEChartsOption({ ...chartFor(type), title: "Latency" }, palette));
    const gridTop = (option: JsonObject): WireJson | undefined => {
      const grid = option.grid;
      if (!isJsonObject(grid)) throw new Error("expected a grid");
      return grid.top;
    };
    const firstTop = (option: JsonObject): WireJson | undefined => {
      const series = option.series;
      if (!Array.isArray(series) || !isJsonObject(series[0])) throw new Error("expected a series");
      return series[0].top;
    };
    const legendTop = (option: JsonObject): WireJson | undefined => {
      const legend = option.legend;
      if (!isJsonObject(legend)) throw new Error("expected a legend");
      return legend.top;
    };

    expect(gridTop(without("ranking"))).toBe(12);
    expect(gridTop(titled("ranking"))).toBe(36);
    expect(gridTop(without("heatmap"))).toBe(16);
    expect(gridTop(titled("heatmap"))).toBe(40);
    expect(firstTop(without("sankey"))).toBe(16);
    expect(firstTop(titled("sankey"))).toBe(40);
    expect(firstTop(without("funnel"))).toBe(16);
    expect(firstTop(titled("funnel"))).toBe(40);
    expect(legendTop(without("pie"))).toBe(0);
    expect(legendTop(titled("pie"))).toBe(24);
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

  test("a grouped tooltip lists every group hit on the axis", () => {
    const config: SingleChartConfig = {
      type: "bar",
      x: "week",
      y: "count",
      series: "region",
      valueFormat: { style: "percent" },
      data: { columns: ["week", "region", "count"], rows: [["W1", "eu", 0.1], ["W1", "us", 0.2], ["W1", "ap", 0.3]] },
    };
    const rows = expandChartRows(config.data);
    const text = tooltipTextForParams(config, rows, [
      { seriesName: "eu · count", dataIndex: 0, name: "W1", value: 0.1, data: { value: 0.1, rawIndex: 0 } },
      { seriesName: "us · count", dataIndex: 0, name: "W1", value: 0.2, data: { value: 0.2, rawIndex: 1 } },
      { seriesName: "ap · count", dataIndex: 0, name: "W1", value: 0.3, data: { value: 0.3, rawIndex: 2 } },
    ]);
    expect(text).toBe("<b>W1</b><br/>eu · count: 10%<br/>us · count: 20%<br/>ap · count: 30%");
  });

  test("a waterfall draws each step as a range that may cross zero", () => {
    const config: SingleChartConfig = {
      type: "waterfall",
      x: "step",
      value: "delta",
      kind: "kind",
      data: { columns: ["step", "delta", "kind"], rows: [["start", 5, "total"], ["drop", -12, "delta"], ["gain", 3, "delta"]] },
    };
    const option = buildEChartsOption(config, palette);
    const series = rawSeriesOf(option);
    expect(series.map((entry) => entry.type)).toEqual(["custom"]);

    const items = rangeItemsOf(series[0]);
    expect(items.map((item) => item.value)).toEqual([[0, 0, 5, 5, 5], [1, -7, 5, -12, -7], [2, -7, -4, 3, -4]]);
    expect(items.map((item) => item.rawIndex)).toEqual([0, 1, 2]);

    const crossing = renderItemOf(series[0], 1, [1, -7, 5, -12, -7]);
    expect(crossing.type).toBe("rect");
    expect(crossing["shape"]).toEqual({ x: 48, y: 50, width: 24, height: 120, r: [3, 3, 0, 0] });
    const texts = [0, 1, 2].map((index) => {
      const rendered = renderItemOf(series[0], index, items[index]?.value ?? []);
      return textOf(rendered);
    });
    expect(texts).toEqual(["5", "-12", "+3"]);

    const formatted = buildEChartsOption({ ...config, valueFormat: { style: "duration", unit: "ms" } }, palette);
    const formattedSeries = rawSeriesOf(formatted);
    const formattedTexts = [0, 1, 2].map((index) => {
      const rendered = renderItemOf(formattedSeries[0], index, rangeItemsOf(formattedSeries[0])[index]?.value ?? []);
      return textOf(rendered);
    });
    expect(formattedTexts).toEqual(["5 ms", "-12 ms", "+3 ms"]);

    const rows = expandChartRows(config.data);
    expect(tooltipTextFor(config, rows, { name: "drop", data: { rawIndex: 1 }, value: [1, -7, 5, -12, -7] })).toBe("<b>drop</b><br/>delta: -12<br/>running: -7");
    expect(tooltipTextFor(config, rows, { name: "start", data: { rawIndex: 0, total: true }, value: [0, 0, 5, 5, 5] })).toBe("<b>start</b><br/>delta: 5<br/>running: 5");
  });

  test("a single series needs no legend and takes back the legend strip", () => {
    const single: SingleChartConfig = { type: "bar", x: "team", y: "open", data: { columns: ["team", "open"], rows: [["core", 12], ["web", 18]] } };
    const singleOption = jsonOf(buildEChartsOption(single, palette));
    expect(singleOption.legend).toBeUndefined();
    expect(isJsonObject(singleOption.grid) ? singleOption.grid.top : undefined).toBe(8);
    const titled = jsonOf(buildEChartsOption({ ...single, title: "Open" }, palette));
    expect(isJsonObject(titled.grid) ? titled.grid.top : undefined).toBe(32);

    const two: SingleChartConfig = { ...single, y: ["open", "blocked"], data: { columns: ["team", "open", "blocked"], rows: [["core", 12, 3], ["web", 18, 2]] } };
    const twoOption = jsonOf(buildEChartsOption(two, palette));
    expect(isJsonObject(twoOption.legend) ? twoOption.legend.data : undefined).toEqual(["open", "blocked"]);
    expect(isJsonObject(twoOption.grid) ? twoOption.grid.top : undefined).toBe(24);

    const lineSingle = jsonOf(buildEChartsOption(line({ y: "p50" }), palette));
    expect(lineSingle.legend).toBeUndefined();
    const linePair = jsonOf(buildEChartsOption(line(), palette));
    expect(isJsonObject(linePair.legend) ? linePair.legend.data : undefined).toEqual(["p50", "p99"]);
  });

  test("bars show value labels formatted by valueFormat and hide them on demand", () => {
    const config: SingleChartConfig = {
      type: "bar",
      x: "route",
      y: "p99",
      valueFormat: { style: "duration", unit: "ms" },
      data: { columns: ["route", "p99"], rows: [["/a", 1200], ["/b", 800]] },
    };
    const series = labelSeriesOf(buildEChartsOption(config, palette));
    expect(series[0]?.label?.show).toBe(true);
    expect(series[0]?.label?.position).toBe("top");
    expect(series[0]?.labelLayout?.hideOverlap).toBe(true);
    expect(series[0]?.label?.formatter?.({ value: 1200 })).toBe("1.2 s");
    expect(series[0]?.label?.formatter?.({ value: 800 })).toBe("800 ms");
    expect(series[0]?.label?.formatter?.({ value: null })).toBe("—");

    const horizontal = labelSeriesOf(buildEChartsOption({ ...config, horizontal: true }, palette));
    expect(horizontal[0]?.label?.position).toBe("right");

    const silent = labelSeriesOf(buildEChartsOption({ ...config, valueLabels: false }, palette));
    expect(silent[0]?.label).toBeUndefined();

    const stacked: SingleChartConfig = {
      type: "bar",
      x: "team",
      y: ["open", "blocked"],
      stacked: true,
      data: { columns: ["team", "open", "blocked"], rows: [["core", 12, 3], ["web", 18, 2]] },
    };
    const stackedSeries = labelSeriesOf(buildEChartsOption(stacked, palette));
    expect(stackedSeries[0]?.label).toBeUndefined();
    expect(stackedSeries[1]?.label?.show).toBe(true);
  });

  test("a waterfall without a total row ends with a synthetic total bar", () => {
    const config: SingleChartConfig = {
      type: "waterfall",
      x: "step",
      value: "delta",
      data: { columns: ["step", "delta"], rows: [["start", 10], ["gain", 5], ["loss", -2]] },
    };
    const option = buildEChartsOption(config, palette);
    const xAxis = jsonOf(option).xAxis;
    expect(isJsonObject(xAxis) ? xAxis.data : undefined).toEqual(["start", "gain", "loss", "Total"]);
    const items = rangeItemsOf(rawSeriesOf(option)[0]);
    expect(items.length).toBe(4);
    expect(items[3]?.value).toEqual([3, 0, 13, 13, 13]);
    expect(items[3]?.rawIndex).toBe(-1);

    const rows = expandChartRows(config.data);
    expect(tooltipTextFor(config, rows, { name: "Total", data: { total: true, rawIndex: -1 }, value: [3, 0, 13, 13, 13] }))
      .toBe("<b>Total</b><br/>delta: 13<br/>running: 13");

    const labeled = jsonOf(buildEChartsOption({ ...config, totalLabel: "Summe" }, palette)).xAxis;
    expect(isJsonObject(labeled) ? labeled.data : undefined).toEqual(["start", "gain", "loss", "Summe"]);

    const withTotal: SingleChartConfig = { ...config, kind: "kind", data: { columns: ["step", "delta", "kind"], rows: [["start", 10, "total"], ["gain", 5, "delta"]] } };
    expect(rangeItemsOf(rawSeriesOf(buildEChartsOption(withTotal, palette))[0]).length).toBe(2);
  });

  test("an uncertainty band is drawn behind the lines and stays out of the legend", () => {
    const config = line({
      y: "p50",
      uncertainty: { lower: "lo", upper: "hi" },
      data: { columns: ["month", "p50", "lo", "hi"], rows: [["Jan", 2, -2, 3], ["Feb", 3, 1, 4], ["Mar", 1, null, null]] },
    });
    const option = buildEChartsOption(config, palette);
    const series = rawSeriesOf(option);
    expect(series.map((entry) => entry.type)).toEqual(["custom", "line"]);
    expect(jsonOf(option).legend).toBeUndefined();

    const twoSeries = line({
      uncertainty: { lower: "lo", upper: "hi" },
      data: {
        columns: ["month", "p50", "p99", "lo", "hi"],
        rows: [["Jan", 100, 190, 90, 200], ["Feb", 110, 210, 100, 220]],
      },
    });
    const twoLegend = jsonOf(buildEChartsOption(twoSeries, palette)).legend;
    expect(isJsonObject(twoLegend) ? twoLegend.data : undefined).toEqual(["p50", "p99"]);

    const band = rangeItemsOf(series[0]);
    expect(band.map((item) => item.value)).toEqual([[0, -2, 3, 1, 4], [1, 1, 4, null, null], [2, null, null, null, null]]);
    const polygon = renderItemOf(series[0], 0, [0, -2, 3, 1, 4]);
    expect(polygon.type).toBe("polygon");
    expect(polygon["shape"]).toEqual({ points: [[20, 70], [60, 60], [60, 90], [20, 120]] });
    expect(tryRenderItemOf(series[0], 1, [1, 1, 4, null, null])).toBeNull();
  });

  test("a histogram tooltip counts samples without the value's unit", () => {
    const config: SingleChartConfig = { ...chartFor("histogram"), valueFormat: { style: "duration", unit: "ms" } };
    expect(tooltipTextFor(config, expandChartRows(config.data), { name: "1–3", value: 2 })).toBe("1–3: 2");
    const yAxis = jsonOf(buildEChartsOption(config, palette)).yAxis;
    expect(isJsonObject(yAxis) ? yAxis.minInterval : undefined).toBe(1);
  });

  test("a negative byte value keeps its sign", () => {
    expect(formatValue(-2048, { style: "bytes" })).toBe("-2.0 KB");
  });

  test("a scatter tooltip follows the hovered point", () => {
    const tooltip = jsonOf(buildEChartsOption(chartFor("scatter"), palette)).tooltip;
    if (!isJsonObject(tooltip)) throw new Error("expected a tooltip object");
    expect(tooltip.trigger).toBe("item");
  });

  test("a heatmap or sankey tooltip lists the extra fields of its row", () => {
    const heatmap: SingleChartConfig = {
      ...chartFor("heatmap"),
      tooltipFields: ["service"],
      data: { columns: ["hour", "day", "count", "service"], rows: [[0, "Mon", 1, "api"]] },
    };
    expect(tooltipTextFor(heatmap, expandChartRows(heatmap.data), { value: [0, 0, 1], data: { rawIndex: 0 } })).toBe("hour: 0<br/>day: Mon<br/>count: 1<br/>service: api");

    const sankey: SingleChartConfig = {
      ...chartFor("sankey"),
      tooltipFields: ["region"],
      data: { rows: [{ from: "a", to: "b", n: 2, region: "eu" }] },
    };
    expect(tooltipTextFor(sankey, expandChartRows(sankey.data), { data: { source: "a", target: "b", value: 2, rawIndex: 0 } })).toBe("<b>a → b</b><br/>from: a<br/>to: b<br/>n: 2<br/>region: eu");
  });

  test("the chart entry point formats every group hit, not just the first", () => {
    const config: SingleChartConfig = {
      type: "bar",
      x: "week",
      y: "count",
      series: "region",
      data: { columns: ["week", "region", "count"], rows: [["W1", "eu", 12], ["W1", "us", 7]] },
    };
    const option = buildEChartsOption(config, palette);
    // SAFETY: buildEChartsOption always sets a formatter function on the tooltip.
    const formatter = (option.tooltip as { formatter?: (params: ChartTooltipParam[]) => string }).formatter;
    if (formatter === undefined) throw new Error("expected a tooltip formatter");
    const text = formatter([
      { seriesName: "eu", dataIndex: 0, name: "W1", value: 12, data: { value: 12, rawIndex: 0 } },
      { seriesName: "us", dataIndex: 1, name: "W1", value: 7, data: { value: 7, rawIndex: 1 } },
    ]);
    expect(text).toContain("eu: 12");
    expect(text).toContain("us: 7");
  });

  test("a grouped tooltip keeps the extra fields of every hit", () => {
    const config: SingleChartConfig = {
      type: "bar",
      x: "week",
      y: "count",
      series: "region",
      tooltipFields: ["samples"],
      data: { columns: ["week", "region", "count", "samples"], rows: [["W1", "eu", 12, 120], ["W1", "us", 7, 70]] },
    };
    const rows = expandChartRows(config.data);
    const text = tooltipTextForParams(config, rows, [
      { name: "W1", seriesName: "eu", value: 12, dataIndex: 0, data: { rawIndex: 0 } },
      { name: "W1", seriesName: "us", value: 7, dataIndex: 1, data: { rawIndex: 1 } },
    ]);
    expect(text).toContain("eu: 12");
    expect(text).toContain("samples: 120");
    expect(text).toContain("us: 7");
    expect(text).toContain("samples: 70");
  });

  test("a compact pie keeps its legend and title outside the sectors", () => {
    const config: SingleChartConfig = {
      type: "pie",
      label: "name",
      value: "value",
      height: 120,
      title: "Share",
      subtitle: "by team",
      data: { rows: [{ name: "a", value: 1 }, { name: "b", value: 2 }] },
    };
    const option = buildEChartsOption(config, palette);
    const json = jsonOf(option);
    const legend = json.legend;
    const legendTop = Number.parseFloat(String(isJsonObject(legend) ? legend.top : 0));
    const pie = seriesOf(option)[0];
    const center = pie?.center;
    if (!Array.isArray(center)) throw new Error("expected a center array");
    const centerY = Number.parseFloat(String(center[1])) / 100 * 120;
    const radius = Number.parseFloat(String(pie?.radius)) / 100 * 60;
    expect(legendTop).toBeGreaterThanOrEqual(40);
    expect(centerY - radius).toBeGreaterThanOrEqual(legendTop + 14);
    expect(pie?.label).toMatchObject({ edgeDistance: 6, overflow: "break", width: 96, lineHeight: 14 });
    expect(pie?.labelLine).toMatchObject({ length: 10, length2: 8 });
  });

  test("a grouped uncertainty band follows its own series and breaks on a missing category", () => {
    const config: SingleChartConfig = {
      type: "line",
      x: "month",
      y: "p50",
      series: "region",
      uncertainty: { lower: "lo", upper: "hi" },
      data: {
        columns: ["month", "region", "p50", "lo", "hi"],
        rows: [["Jan", "eu", 2, 1, 3], ["Jan", "us", 5, 4, 6], ["Feb", "eu", 3, 2, 4]],
      },
    };
    const bands = seriesOf(buildEChartsOption(config, palette)).filter((entry) => entry.type === "custom");
    expect(bands.length).toBe(2);
    const eu = dataOf(bands[0] ?? {});
    expect(eu.length).toBe(2);
    expect(valueOf(eu[0])).toEqual([0, 1, 3, 2, 4]);
    expect(valueOf(eu[1])).toEqual([1, 2, 4, null, null]);
    const us = dataOf(bands[1] ?? {});
    expect(valueOf(us[0])).toEqual([0, 4, 6, null, null]);
    expect(valueOf(us[1])).toEqual([1, null, null, null, null]);
  });

  test("a sankey node tooltip does not borrow fields from an unrelated link", () => {
    const config: SingleChartConfig = {
      ...chartFor("sankey"),
      tooltipFields: ["region"],
      data: { rows: [{ from: "a", to: "b", n: 2, region: "eu" }, { from: "c", to: "d", n: 3, region: "us" }] },
    };
    const rows = expandChartRows(config.data);
    const text = tooltipTextFor(config, rows, { name: "b", dataType: "node", dataIndex: 1, data: { name: "b" } });
    expect(text).toContain("b");
    expect(text).not.toContain("region");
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
    const boxText = tooltipTextFor(boxPlot, boxRows, { name: "eu", value: [0, 1, 2, 3, 4, 5] });
    expect(boxText).toBe("<b>eu</b><br/>min 1<br/>q1 2<br/>median 3<br/>q3 4<br/>max 5");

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
