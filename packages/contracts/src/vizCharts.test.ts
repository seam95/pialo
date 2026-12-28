import { describe, expect, test } from "bun:test";

import type { ChartConfig, ChartData, StandardChartType, WireJson } from "./index.js";
import { expandChartRows, validateChartConfig } from "./index.js";

const STANDARD_TYPES: StandardChartType[] = [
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
];

const valid = (input: WireJson): ChartConfig => {
  const result = validateChartConfig(input);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.data;
};

const errorsOf = (input: WireJson): string[] => {
  const result = validateChartConfig(input);
  if (result.ok) throw new Error("the config should have been rejected");
  return result.errors;
};

const expectError = (input: WireJson, fragment: string): void => {
  const errors = errorsOf(input);
  expect(errors.join("\n")).toContain(fragment);
};

const line = (overrides: Record<string, WireJson> = {}) => ({
  type: "line",
  title: "Latency",
  x: "month",
  y: ["p50", "p99"],
  data: {
    columns: ["month", "p50", "p99"],
    rows: [["Jan", 100, 190], ["Feb", 120, 230], ["Mar", null, 210]],
  },
  ...overrides,
});

describe("validateChartConfig valid families", () => {
  test("every standard chart type accepts its binding", () => {
    const configs = {
      line: line(),
      area: {
        type: "area",
        x: "month",
        y: "requests",
        stacked: true,
        data: { columns: ["month", "requests"], rows: [["Jan", 4], ["Feb", 8]] },
      },
      bar: {
        type: "bar",
        x: "team",
        y: ["open", "closed"],
        data: { columns: ["team", "open", "closed"], rows: [["core", 3, 9], ["web", 4, 7]] },
      },
      pie: {
        type: "pie",
        label: "browser",
        value: "share",
        data: { rows: [{ browser: "Chrome", share: 61 }, { browser: "Safari", share: 19 }] },
      },
      histogram: {
        type: "histogram",
        value: "latency",
        bins: 24,
        data: { columns: ["latency"], rows: [[12], [18], [22], [31]] },
      },
      waterfall: {
        type: "waterfall",
        x: "step",
        value: "delta",
        kind: "kind",
        data: {
          columns: ["step", "delta", "kind"],
          rows: [["start", 120, "total"], ["cache", -20, "delta"], ["db", 70, "delta"]],
        },
      },
      heatmap: {
        type: "heatmap",
        x: "hour",
        y: "day",
        value: "errors",
        data: { columns: ["hour", "day", "errors"], rows: [[0, "Mon", 2], [1, "Mon", null]] },
      },
      scatter: {
        type: "scatter",
        x: "size",
        y: "duration",
        series: "kind",
        data: { columns: ["size", "duration", "kind"], rows: [[12, 20, "api"], [40, 60, "sql"]] },
      },
      funnel: {
        type: "funnel",
        label: "stage",
        value: "visitors",
        data: { rows: [{ stage: "Visit", visitors: 1200 }, { stage: "Signup", visitors: 90 }] },
      },
      "box-plot": {
        type: "box-plot",
        x: "region",
        value: "latency",
        data: { columns: ["region", "latency"], rows: [["eu", 10], ["eu", 12], ["us", 20]] },
      },
      sparkline: {
        type: "sparkline",
        x: "minute",
        y: "rps",
        data: { columns: ["minute", "rps"], rows: [[0, 3], [1, 5], [2, 4]] },
      },
      ranking: {
        type: "ranking",
        label: "route",
        value: "p99",
        data: { rows: [{ route: "/a", p99: 120 }, { route: "/b", p99: 80 }] },
      },
      sankey: {
        type: "sankey",
        source: "from",
        target: "to",
        value: "requests",
        data: { rows: [{ from: "edge", to: "api", requests: 80 }, { from: "api", to: "db", requests: 40 }] },
      },
    };

    for (const type of STANDARD_TYPES) {
      const config = valid(configs[type]);
      expect(config.type).toBe(type);
    }
  });

  test("a comparison accepts two and three charts with distinct ids", () => {
    const two = valid({
      type: "comparison",
      title: "Before and after",
      charts: [
        { ...line(), id: "before" },
        { ...line(), id: "after" },
      ],
    });
    expect(two.type).toBe("comparison");

    const three = valid({
      type: "comparison",
      charts: [
        { ...line(), id: "a" },
        { ...line(), id: "b" },
        { ...line(), id: "c" },
      ],
    });
    expect(three.type).toBe("comparison");
  });

  test("height, colors, formats, references and uncertainty are accepted", () => {
    const config = valid(line({
      height: 420,
      colors: ["#f97316", "#0ea5e9", "var(--viz-series-3)"],
      valueFormat: { style: "duration", unit: "ms", decimals: 1, min: 0, max: 5000 },
      tooltipFields: ["month", "p50"],
      referenceLines: [{ axis: "y", value: 200, label: "SLO" }],
      referenceBands: [{ axis: "y", from: 100, to: 180, label: "target" }],
      annotations: [{ x: "Feb", y: 230, label: "deploy" }],
      uncertainty: { lower: "p50", upper: "p99" },
    }));
    expect(config.height).toBe(420);
    expect(config.tooltipFields).toEqual(["month", "p50"]);
  });

  test("bar value labels and the waterfall total label are accepted only where they apply", () => {
    const bar = valid({ type: "bar", x: "team", y: "open", valueLabels: false, data: { columns: ["team", "open"], rows: [["core", 12]] } });
    if (bar.type !== "bar") throw new Error("expected a bar chart");
    expect(bar.valueLabels).toBe(false);

    const waterfall = valid({ type: "waterfall", x: "step", value: "delta", totalLabel: "Summe", data: { columns: ["step", "delta"], rows: [["start", 10]] } });
    if (waterfall.type !== "waterfall") throw new Error("expected a waterfall chart");
    expect(waterfall.totalLabel).toBe("Summe");

    expectError({ type: "bar", x: "team", y: "open", valueLabels: "yes", data: { columns: ["team", "open"], rows: [["core", 12]] } }, "valueLabels");
    expectError({ type: "waterfall", x: "step", value: "delta", totalLabel: "x".repeat(61), data: { columns: ["step", "delta"], rows: [["start", 10]] } }, "totalLabel");
    expectError({ type: "line", ...line(), totalLabel: "Total" }, "totalLabel");
  });

  test("the gap marker stays null and zero stays zero", () => {
    const data: ChartData = {
      columns: ["x", "y"],
      rows: [["a", null], ["b", 0], ["c", 3]],
    };
    expect(expandChartRows(data)).toEqual([
      { x: "a", y: null },
      { x: "b", y: 0 },
      { x: "c", y: 3 },
    ]);
  });

  test("object rows expand without losing their own keys", () => {
    const data: ChartData = { rows: [{ x: "a", y: 1 }, { x: "b", y: 2 }] };
    expect(expandChartRows(data)).toEqual([{ x: "a", y: 1 }, { x: "b", y: 2 }]);
  });
});

describe("validateChartConfig data limits", () => {
  test("more than 2000 rows is refused", () => {
    const rows: WireJson[] = Array.from({ length: 2001 }, (_, index) => [index, index]);
    expectError({ ...line(), data: { columns: ["x", "y"], rows } }, "2000");
  });

  test("a tuple width that differs from columns is refused with the row index", () => {
    expectError({
      type: "line",
      x: "month",
      y: "p50",
      data: { columns: ["month", "p50"], rows: [["Jan", 1], ["Feb"]] },
    }, "data.rows[1]");
  });

  test("duplicate, empty and reserved column names are refused", () => {
    expectError({
      type: "line",
      x: "a",
      y: "b",
      data: { columns: ["a", "a"], rows: [[1, 2]] },
    }, "duplicate");
    expectError({
      type: "line",
      x: "a",
      y: "b",
      data: { columns: ["a", " "], rows: [[1, 2]] },
    }, "empty");

    for (const name of ["__proto__", "constructor", "prototype"]) {
      expectError({
        type: "line",
        x: "a",
        y: name,
        data: { columns: ["a", name], rows: [[1, 2]] },
      }, name);
    }
  });

  test("reserved object keys and mismatched object rows are refused", () => {
    expectError({
      type: "line",
      x: "__proto__",
      y: "y",
      data: { rows: [{ y: 1 }] },
    }, "__proto__");
    expectError({
      type: "line",
      x: "x",
      y: "y",
      data: { rows: [{ x: 1, y: 2 }, { x: 3 }] },
    }, "data.rows[1]");
    expectError({
      type: "line",
      x: "x",
      y: "y",
      data: { rows: [] },
    }, "data");
  });

  test("a tuple chart with zero rows is refused like an empty object list", () => {
    expectError({
      type: "line",
      x: "x",
      y: "y",
      data: { columns: ["x", "y"], rows: [] },
    }, "at least one row");
  });

  test("a non scalar cell is refused", () => {
    expectError({
      type: "line",
      x: "x",
      y: "y",
      data: { columns: ["x", "y"], rows: [["a", { nested: true }]] },
    }, "data.rows[0]");
  });
});

describe("validateChartConfig bindings", () => {
  test("a bound column missing from the data is refused", () => {
    expectError(line({ y: ["p50", "p999"] }), "p999");
    expectError({
      type: "pie",
      label: "browser",
      value: "missing",
      data: { columns: ["browser"], rows: [["Chrome"]] },
    }, "missing");
  });

  test("a chart type requires its binding", () => {
    expectError({ type: "line", y: "p50", data: { columns: ["p50"], rows: [[1]] } }, "x");
    expectError({ type: "bar", x: "month", data: { columns: ["month"], rows: [["Jan"]] } }, "y");
    expectError({ type: "pie", label: "name", data: { rows: [{ name: "a" }] } }, "value");
    expectError({ type: "sankey", source: "a", value: "v", data: { rows: [{ a: 1, v: 2 }] } }, "target");
    expectError({ type: "comparison", charts: [] }, "charts");
  });

  test("a value column must hold numbers or gaps and a category must not be null", () => {
    expectError(line({ y: "p50", data: { columns: ["month", "p50"], rows: [["Jan", "fast"]] } }), "number");
    expectError({
      type: "line",
      x: "x",
      y: "y",
      data: { columns: ["x", "y"], rows: [[null, 1]] },
    }, "null");
  });

  test("references are refused outside the cartesian families", () => {
    expectError({
      type: "pie",
      label: "name",
      value: "value",
      referenceLines: [{ axis: "y", value: 1 }],
      data: { rows: [{ name: "a", value: 1 }] },
    }, "cartesian");
    expectError({
      type: "sankey",
      source: "from",
      target: "to",
      value: "n",
      annotations: [{ x: "a", label: "x" }],
      data: { rows: [{ from: "a", to: "b", n: 1 }] },
    }, "cartesian");
  });

  test("a sankey whose rows form a cycle is refused before the chart runtime sees it", () => {
    const sankey = (rows: WireJson[]): WireJson => ({
      type: "sankey",
      source: "from",
      target: "to",
      value: "requests",
      data: { rows },
    });

    expectError(sankey([{ from: "edge", to: "api", requests: 80 }, { from: "api", to: "edge", requests: 20 }]), "cycle");
    expectError(sankey([{ from: "api", to: "api", requests: 10 }]), "cycle");
    expect(valid(sankey([
      { from: "edge", to: "api", requests: 80 },
      { from: "api", to: "db", requests: 40 },
      { from: "api", to: "cache", requests: 20 },
    ])).type).toBe("sankey");
  });

  test("height outside the range and unknown fields are refused", () => {
    expectError(line({ height: 100 }), "height");
    expectError(line({ height: 900 }), "height");
    expectError(line({ height: 280.5 }), "height");
    expectError(line({ xAxis: "month" }), "xAxis");
  });

  test("comparison charts need ids, unique ids and a 2 to 3 count", () => {
    const child = (id?: string): WireJson => {
      const chart = line();
      if (id === undefined) return chart;
      return { ...chart, id };
    };

    expectError({ type: "comparison", charts: [child("a")] }, "2");
    expectError({ type: "comparison", charts: [child("a"), child("b"), child("c"), child("d")] }, "3");
    expectError({ type: "comparison", charts: [child("a"), child("b"), child("a")] }, "duplicate");
    expectError({ type: "comparison", charts: [child(), child("b")] }, "id");
    expectError({ type: "comparison", charts: [{ type: "comparison", charts: [] }, child("b")] }, "nested");
    expectError({
      type: "sankey",
      source: "from",
      target: "to",
      value: "n",
      data: { rows: [{ from: "a", to: "b", n: -1 }] },
    }, "negative");
    expectError({
      type: "comparison",
      charts: [{ ...line(), id: "a", height: 200 }, child("b")],
    }, "comparison");
  });
});

describe("validateChartConfig formatting and colors", () => {
  test("currency needs a code and the range must be ordered", () => {
    const currency = line({ valueFormat: { style: "currency" } });
    expectError(currency, "currency");
    expectError(line({ valueFormat: { style: "currency", currency: "usd" } }), "currency");
    expectError(line({ valueFormat: { style: "currency", currency: "USD", unit: "ms" } }), "unit");
    expectError(line({ valueFormat: { style: "duration", currency: "USD" } }), "currency");
    expectError(line({ valueFormat: { style: "number", min: 10, max: 1 } }), "min");
    expectError(line({ valueFormat: { style: "number", decimals: 7 } }), "decimals");
    expectError(line({ valueFormat: { style: "temperature" } }), "style");
  });

  test("colors reject invalid values and more than 40 entries", () => {
    expectError(line({ colors: ["red"] }), "colors[0]");
    expectError(line({ colors: ["#12"] }), "colors[0]");
    expectError(line({ colors: ["var(red)"] }), "colors[0]");
    expectError(line({ colors: Array.from({ length: 41 }, () => "#123456") }), "40");
  });
});
