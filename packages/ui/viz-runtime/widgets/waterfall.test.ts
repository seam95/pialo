import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";

import { buildWaterfallModel, filterWaterfallSpans, type WaterfallSpan } from "./waterfall-model";

const spans: WaterfallSpan[] = [
  { id: "doc", name: "document", type: "document", startMs: 0, durationMs: 100, critical: true },
  {
    id: "api",
    name: "/api/v1/items",
    type: "fetch",
    startMs: 10,
    durationMs: 60,
    parentId: "doc",
    phases: { dnsMs: 2, tlsMs: 3, ttfbMs: 40, downloadMs: 5 },
  },
  { id: "nested", name: "cache lookup", type: "fetch", startMs: 20, durationMs: 5, parentId: "api" },
  { id: "img", name: "logo", type: "img", startMs: 100, durationMs: 20, parentId: "doc" },
];

const modelOf = (source: WaterfallSpan[]) => {
  const result = buildWaterfallModel(source);
  if (!result.ok) throw new Error(result.error);
  return result.model;
};

const win = new Window({ url: "http://localhost/" });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  customElements: win.customElements,
  getComputedStyle: win.getComputedStyle.bind(win),
});

const { WaterfallElement, registerWaterfall } = await import("./waterfall");
registerWaterfall(customElements);

afterAll(() => {
  win.happyDOM.close();
});

const nextTask = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const create = (): InstanceType<typeof WaterfallElement> => {
  const element = document.createElement("viz-waterfall");
  if (!(element instanceof WaterfallElement)) throw new Error("viz-waterfall is not registered");
  return element;
};

describe("buildWaterfallModel", () => {
  test("spans are ordered by start time and the ruler covers the request", () => {
    const model = modelOf(spans);
    expect(model.spans.map((span) => span.span.id)).toEqual(["doc", "api", "nested", "img"]);
    expect(model.startMs).toBe(0);
    expect(model.endMs).toBe(120);
    expect(model.ticks.map((tick) => tick.atMs)).toEqual([0, 30, 60, 90, 120]);
    expect(model.ticks[0]?.label).toBe("0 ms");
  });

  test("dns, tls, ttfb and download become segments inside the bar", () => {
    const model = modelOf(spans);
    const api = model.spans.find((span) => span.span.id === "api");
    expect(api?.segments).toEqual([
      { phase: "dns", startMs: 10, durationMs: 2 },
      { phase: "tls", startMs: 12, durationMs: 3 },
      { phase: "ttfb", startMs: 15, durationMs: 40 },
      { phase: "download", startMs: 55, durationMs: 5 },
    ]);
  });

  test("the critical path follows the longest child chain", () => {
    const model = modelOf(spans);
    expect(model.criticalIds).toEqual(["doc", "img"]);
    expect(model.spans.find((span) => span.span.id === "img")?.critical).toBe(true);
    expect(model.spans.find((span) => span.span.id === "api")?.critical).toBe(false);
  });

  test("type filtering keeps the model order", () => {
    const model = modelOf(spans);
    expect(model.types).toEqual(["document", "fetch", "img"]);
    expect(filterWaterfallSpans(model, "fetch").map((span) => span.span.id)).toEqual(["api", "nested"]);
    expect(filterWaterfallSpans(model, null).length).toBe(4);
  });

  test("a negative duration is refused with its span id", () => {
    const result = buildWaterfallModel([{ id: "bad", name: "bad", type: "fetch", startMs: 0, durationMs: -1 }]);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error).toContain("bad");
    expect(result.error).toContain("negative");
  });

  test("phase durations that add up to the span within floating point are accepted", () => {
    const result = buildWaterfallModel([
      { id: "sum", name: "sum", type: "fetch", startMs: 0, durationMs: 1, phases: { dnsMs: 0.01, tlsMs: 0.2, ttfbMs: 0.68, downloadMs: 0.11 } },
    ]);
    expect(result.ok).toBe(true);
  });

  test("an unknown parent and phases longer than the span are refused", () => {
    const orphan = buildWaterfallModel([{ id: "a", name: "a", type: "fetch", startMs: 0, durationMs: 5, parentId: "missing" }]);
    expect(orphan.ok).toBe(false);

    const phases = buildWaterfallModel([{
      id: "a",
      name: "a",
      type: "fetch",
      startMs: 0,
      durationMs: 5,
      phases: { dnsMs: 3, tlsMs: 3 },
    }]);
    expect(phases.ok).toBe(false);
  });
});

describe("<viz-waterfall>", () => {
  test("renders spans, filters by type and restores view state", async () => {
    const element = create();
    document.body.append(element);
    element.spans = spans;
    await nextTask();

    expect(element.ready).toBe(true);
    expect(element.shadowRoot?.querySelectorAll("[data-span-id]").length).toBe(4);
    expect(element.shadowRoot?.querySelector('[data-span-id="img"]')?.getAttribute("data-critical")).toBe("true");

    const events: string[] = [];
    element.addEventListener("viz-state-change", (event) => { events.push(event.type); });
    element.shadowRoot?.querySelector<HTMLButtonElement>('[data-viz-type="fetch"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();

    expect(events).toEqual(["viz-state-change"]);
    expect(element.getAttribute("data-viz-filter")).toBe("fetch");
    expect(element.shadowRoot?.querySelectorAll("[data-span-id]:not([hidden])").length).toBe(2);

    element.viewState = { typeFilter: "img", selectedId: "img" };
    await nextTask();
    expect(element.getAttribute("data-viz-filter")).toBe("img");
    expect(element.getAttribute("data-viz-selected")).toBe("img");
    expect(element.shadowRoot?.querySelectorAll("[data-span-id]:not([hidden])").length).toBe(1);
  });

  test("restoring the view state does not rebuild the model", async () => {
    let reads = 0;
    const element = create();
    document.body.append(element);
    element.spans = [{ id: "a", name: "a", type: "fetch", startMs: 0, get durationMs(): number { reads += 1; return 10; } }];
    await nextTask();
    expect(element.ready).toBe(true);
    const afterRender = reads;
    expect(afterRender).toBeGreaterThan(0);

    element.viewState = { typeFilter: "fetch", selectedId: null };
    await nextTask();
    expect(element.getAttribute("data-viz-filter")).toBe("fetch");
    expect(reads).toBe(afterRender);
  });

  test("the ruler shares the scrolling rows container", async () => {
    const element = create();
    document.body.append(element);
    element.spans = spans;
    await nextTask();

    expect(element.shadowRoot?.querySelector("[data-viz-rows] [data-viz-ruler]")).not.toBeNull();
  });

  test("malformed spans report viz-error instead of throwing", async () => {
    const element = create();
    document.body.append(element);
    const events: string[] = [];
    element.addEventListener("viz-error", (event) => { events.push(event.type); });
    element.spans = null;
    await nextTask();
    expect(events).toEqual(["viz-error"]);
    // SAFETY: the widget must reject a span object that lacks id and name at runtime.
    element.spans = [{} as WaterfallSpan];
    await nextTask();
    expect(events).toEqual(["viz-error", "viz-error"]);
    expect(element.ready).toBe(false);
  });

  test("a negative duration renders an error and dispatches viz-error", async () => {
    const element = create();
    document.body.append(element);
    const events: string[] = [];
    element.addEventListener("viz-error", (event) => { events.push(event.type); });
    element.spans = [{ id: "bad", name: "bad", type: "fetch", startMs: 0, durationMs: -5 }];
    await nextTask();

    expect(element.ready).toBe(false);
    expect(events).toEqual(["viz-error"]);
    expect(element.shadowRoot?.querySelector("[role='alert']")?.textContent ?? "").toContain("bad");
  });
});
