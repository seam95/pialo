import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { EChartsCoreOption } from "echarts/core";
import type { ChartConfig, SingleChartConfig, WireJson } from "@pialo/contracts";

import type { ChartView, ChartViewFactory } from "./view";

const win = new Window({ url: "http://localhost/" });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  customElements: win.customElements,
  ResizeObserver: win.ResizeObserver,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
});

const { VisualizeChartElement, mountChart, registerVisualizeChart } = await import("./element");
registerVisualizeChart(customElements);

const line = (): SingleChartConfig => ({
  type: "line",
  x: "month",
  y: "p50",
  data: { columns: ["month", "p50"], rows: [["Jan", 100], ["Feb", null], ["Mar", 130]] },
});

class FakeView implements ChartView {
  options: EChartsCoreOption[] = [];
  resizes = 0;
  disposed = false;

  setOption(option: EChartsCoreOption): void {
    this.options.push(option);
  }

  resize(): void {
    this.resizes += 1;
  }

  dispose(): void {
    this.disposed = true;
  }
}

let views: FakeView[];
let factory: ChartViewFactory;

const nextTask = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

const jsonOf = (option: EChartsCoreOption): WireJson => JSON.parse(JSON.stringify(option));

const isJsonObject = (value: WireJson): value is { [key: string]: WireJson } => Object.prototype.toString.call(value) === "[object Object]";

beforeEach(() => {
  document.body.innerHTML = "";
  views = [];
  factory = () => {
    const view = new FakeView();
    views.push(view);
    return view;
  };
});

afterAll(() => {
  win.happyDOM.close();
});

describe("mountChart", () => {
  test("returns the element synchronously and renders in a microtask", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    const element = mountChart(host, line(), factory);
    expect(element).toBeInstanceOf(VisualizeChartElement);
    expect(host.querySelector("viz-chart")).toBe(element);
    expect(views.length).toBe(0);

    await nextTask();
    expect(views.length).toBe(1);
    expect(views[0]?.options.length).toBe(1);
  });

  test("assigning a new config repaints the existing view", async () => {
    const element = mountChart(document.body, line(), factory);
    await nextTask();

    element.config = line();
    await nextTask();
    expect(views[0]?.options.length).toBe(2);
    expect(views[0]?.disposed).toBe(false);
  });

  test("an invalid config renders an alert and dispatches viz-error", async () => {
    const element = mountChart(document.body, { type: "line" }, factory);
    const events: string[] = [];
    element.addEventListener("viz-error", (event) => { events.push(event.type); });
    element.config = { type: "line" };
    await nextTask();

    expect(events).toEqual(["viz-error"]);
    const alert = element.shadowRoot?.querySelector("[role='alert']");
    expect(alert?.textContent ?? "").toContain("data");
    expect(views.length).toBe(0);
  });

  test("an error is reported again after the config is cleared", async () => {
    const element = mountChart(document.body, { type: "line" }, factory);
    await nextTask();
    const events: string[] = [];
    element.addEventListener("viz-error", (event) => { events.push(event.type); });

    element.config = null;
    await nextTask();
    element.config = { type: "line" };
    await nextTask();

    expect(events).toEqual(["viz-error"]);
  });

  test("a var() color resolves against the host element", async () => {
    const colored: SingleChartConfig = { ...line(), colors: ["var(--viz-series-1)"] };
    const element = mountChart(document.body, colored, factory);
    element.style.setProperty("--viz-series-1", "#123456");
    element.config = colored;
    await nextTask();
    const option = jsonOf(views[0]?.options.at(-1) ?? {});
    if (!isJsonObject(option)) throw new Error("expected an option object");
    expect(option.color).toEqual(["#123456"]);
  });

  test("clearing the config removes the rendered chart", async () => {
    const element = mountChart(document.body, line(), factory);
    await nextTask();
    element.config = null;
    await nextTask();
    expect(element.shadowRoot?.querySelector("[data-viz-plot]")).toBeNull();
    expect(views[0]?.disposed).toBe(true);
    window.dispatchEvent(new Event("pialo:set_globals"));
    await nextTask();
    expect(views.length).toBe(1);
  });

  test("pialo:set_globals re-resolves the palette and repaints", async () => {
    const element = mountChart(document.body, line(), factory);
    element.style.setProperty("--viz-series-1", "#ff0000");
    await nextTask();
    expect(views[0]?.options.length).toBe(1);

    window.dispatchEvent(new Event("pialo:set_globals"));
    await nextTask();
    expect(views[0]?.options.length).toBe(2);
    const repainted = jsonOf(views[0]?.options[1] ?? {});
    expect(JSON.stringify(repainted)).toContain("#ff0000");
  });

  test("a comparison lays its charts out in an adaptive grid", async () => {
    const config: ChartConfig = {
      type: "comparison",
      charts: [
        { ...line(), id: "a", title: "Before" },
        { ...line(), id: "b", title: "After" },
        { ...line(), id: "c", title: "Delta" },
      ],
    };
    const element = mountChart(document.body, config, factory);
    await nextTask();

    const grid = element.shadowRoot?.querySelector("[data-viz-comparison]");
    expect(grid?.getAttribute("data-columns")).toBe("3");
    expect(grid?.querySelectorAll("viz-chart").length).toBe(3);
    expect(views.length).toBe(3);
  });

  test("a window resize resizes the chart view", async () => {
    mountChart(document.body, line(), factory);
    await nextTask();

    window.dispatchEvent(new Event("resize"));
    expect(views[0]?.resizes).toBe(1);
  });

  test("disconnecting the element disposes its view", async () => {
    const element = mountChart(document.body, line(), factory);
    await nextTask();

    element.remove();
    expect(views[0]?.disposed).toBe(true);
  });
});
