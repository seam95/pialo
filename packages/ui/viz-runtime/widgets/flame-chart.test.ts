import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";

import { buildFlameChartModel, type FlameFrame, type FlameSample } from "./flame-chart-model";

const frames: FlameFrame[] = [
  { id: "root", name: "main" },
  { id: "a", name: "parse" },
  { id: "b", name: "render" },
];

const samples: FlameSample[] = [
  { stack: ["root", "a"], durationMs: 10 },
  { stack: ["root", "a"], durationMs: 10 },
  { stack: ["root", "b"], durationMs: 5 },
  { stack: [], durationMs: 30 },
  { stack: ["root", "b"], durationMs: 5 },
];

const modelOf = (sourceFrames: FlameFrame[], sourceSamples: FlameSample[]) => {
  const result = buildFlameChartModel(sourceFrames, sourceSamples);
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

const { FlameChartElement, registerFlameChart, textColorFor } = await import("./flame-chart");
registerFlameChart(customElements);

const create = (): InstanceType<typeof FlameChartElement> => {
  const element = document.createElement("viz-flame-chart");
  if (!(element instanceof FlameChartElement)) throw new Error("viz-flame-chart is not registered");
  return element;
};

afterEach(() => {
  document.body.replaceChildren();
});

afterAll(() => {
  win.happyDOM.close();
});

const nextTask = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

// SAFETY: the painter reads only the box of this rect, and happy-dom cannot construct a DOMRect.
const sizeRect = (width: number, height: number): DOMRect => ({
  top: 0, left: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}),
} as DOMRect);

interface PaintCall {
  canvas: string;
  op: string;
  args: number[];
}

interface PaintLog {
  calls: PaintCall[];
  restore: () => void;
}

const recordPaint = (): PaintLog => {
  const calls: PaintCall[] = [];
  const prototype = win.HTMLCanvasElement.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, "getContext")?.value;
  const stub = function (this: HTMLCanvasElement, kind: string): CanvasRenderingContext2D | null {
    if (kind !== "2d") return null;
    const canvas = this.hasAttribute("data-viz-overview") ? "overview" : this.hasAttribute("data-viz-canvas") ? "main" : "color";
    const record = (op: string) => (...args: number[]): void => { calls.push({ canvas, op, args }); };
    // SAFETY: the widget only uses these members of a 2D context; the stand-in records them instead of drawing.
    const recorder = {
      fillStyle: "#000000",
      strokeStyle: "",
      lineWidth: 1,
      globalAlpha: 1,
      font: "",
      fillRect: record("fillRect"),
      clearRect: record("clearRect"),
      strokeRect: record("strokeRect"),
      fillText: (text: string, x: number, y: number): void => { calls.push({ canvas, op: "fillText", args: [x, y] }); },
      rect: record("rect"),
      setTransform: record("setTransform"),
      scale: record("scale"),
      save: (): void => {},
      restore: (): void => {},
      beginPath: (): void => {},
      clip: (): void => { calls.push({ canvas, op: "clip", args: [] }); },
    };
    // SAFETY: every member the widget touches is listed above, so the recorder satisfies what the painter reads.
    return recorder as CanvasRenderingContext2D;
  };
  Object.defineProperty(prototype, "getContext", { value: stub, writable: true, configurable: true });
  return {
    calls,
    restore: () => {
      if (original === undefined) Reflect.deleteProperty(prototype, "getContext");
      else Object.defineProperty(prototype, "getContext", { value: original, writable: true, configurable: true });
    },
  };
};

describe("buildFlameChartModel", () => {
  test("adjacent samples with the same stack merge into continuous blocks", () => {
    const model = modelOf(frames, samples);
    const rootBlocks = model.blocks.filter((block) => block.frameId === "root");
    expect(rootBlocks.length).toBe(3);
    expect(rootBlocks[0]).toMatchObject({ startMs: 0, endMs: 20, depth: 0, sampleStart: 0, sampleEnd: 1 });
    expect(rootBlocks[1]).toMatchObject({ startMs: 20, endMs: 25, depth: 0 });
  });

  test("inclusive and self time are exact per frame", () => {
    const model = modelOf(frames, samples);
    expect(model.totals.get("root")).toMatchObject({ inclusiveMs: 30, selfMs: 0, samples: 4 });
    expect(model.totals.get("a")).toMatchObject({ inclusiveMs: 20, selfMs: 20, samples: 2 });
    expect(model.totals.get("b")).toMatchObject({ inclusiveMs: 10, selfMs: 10, samples: 2 });
    expect(model.totalMs).toBe(60);
    expect(model.idleMs).toBe(30);
    expect(model.maxDepth).toBe(2);
  });

  test("sample order is preserved and blocks stay sorted by start", () => {
    const model = modelOf(frames, samples);
    const starts = model.blocks.map((block) => block.startMs);
    expect(starts).toEqual([...starts].sort((left, right) => left - right));
    expect(model.blocks.map((block) => block.sampleStart)).toEqual([...model.blocks.map((block) => block.sampleStart)].sort((left, right) => left - right));
  });

  test("an unknown frame id is refused with the frame id", () => {
    const result = buildFlameChartModel(frames, [{ stack: ["root", "missing"], durationMs: 1 }]);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error).toContain("missing");
  });

  test("the frame, sample, depth and stack-entry limits are enforced", () => {
    const deep = Array.from({ length: 129 }, (_, index) => `f${index}`);
    const deepFrames = deep.map((id) => ({ id, name: id }));
    expect(buildFlameChartModel(deepFrames, [{ stack: deep, durationMs: 1 }]).ok).toBe(false);

    const tooManySamples = Array.from({ length: 20_001 }, (_, index) => ({ stack: [], durationMs: index }));
    expect(buildFlameChartModel(frames, tooManySamples).ok).toBe(false);

    const tooManyFrames = Array.from({ length: 20_001 }, (_, index) => ({ id: `f${index}`, name: `f${index}` }));
    expect(buildFlameChartModel(tooManyFrames, []).ok).toBe(false);

    const entries = Array.from({ length: 100_001 }, (_, index) => (index % 2 === 0 ? "root" : "a"));
    expect(buildFlameChartModel(frames, [{ stack: entries, durationMs: 1 }]).ok).toBe(false);
  });
});

describe("<viz-flame-chart>", () => {
  test("renders, restores view state and dispatches selection", async () => {
    const element = create();
    document.body.append(element);
    element.frames = frames;
    element.samples = samples;
    await nextTask();

    expect(element.ready).toBe(true);
    expect(element.shadowRoot?.querySelectorAll("canvas").length).toBeGreaterThan(0);

    element.viewState = { startMs: 5, endMs: 25, query: "render", selectedFrameId: "b" };
    await nextTask();

    expect(element.getAttribute("data-viz-start")).toBe("5");
    expect(element.getAttribute("data-viz-end")).toBe("25");
    expect(element.getAttribute("data-viz-query")).toBe("render");
    const input = element.shadowRoot?.querySelector<HTMLInputElement>("[data-viz-query]");
    expect(input?.value).toBe("render");

    const events: string[] = [];
    element.addEventListener("viz-state-change", (event) => { events.push(event.type); });
    element.shadowRoot?.querySelector<HTMLButtonElement>('[data-frame-id="a"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();

    expect(events).toEqual(["viz-state-change"]);
    expect(element.getAttribute("data-viz-selected")).toBe("a");
  });

  test("a dataset swap mid-drag stops the pan", async () => {
    const element = create();
    document.body.append(element);
    element.frames = frames;
    element.samples = samples;
    await nextTask();
    const rect = { top: 0, left: 0, width: 600, height: 80, right: 600, bottom: 80, x: 0, y: 0, toJSON: () => ({}) };
    const first = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-canvas]");
    if (!first) throw new Error("missing first canvas");
    Object.defineProperty(first, "getBoundingClientRect", { value: () => rect });
    first.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 300 }));
    const deepFrames: FlameFrame[] = Array.from({ length: 10 }, (_, index) => ({ id: `f${index}`, name: `frame-${index}` }));
    element.frames = deepFrames;
    element.samples = [{ stack: deepFrames.map((frame) => frame.id), durationMs: 600 }];
    await nextTask();
    const second = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-canvas]");
    if (!second) throw new Error("missing second canvas");
    Object.defineProperty(second, "getBoundingClientRect", { value: () => rect });
    const before = element.viewState;
    second.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 100 }));
    expect(element.viewState).toEqual(before);
  });

  test("a drag does not select a frame but a click does", async () => {
    const element = create();
    document.body.append(element);
    element.frames = frames;
    element.samples = samples;
    await nextTask();
    const canvas = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-canvas]");
    if (!canvas) throw new Error("missing canvas");
    expect(canvas.style.height).toBe(`${canvas.height}px`);
    Object.defineProperty(canvas, "getBoundingClientRect", {
      value: () => ({ top: 0, left: 0, width: 600, height: canvas.height, right: 600, bottom: canvas.height, x: 0, y: 0, toJSON: () => ({}) }),
    });
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10 }));
    canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 200, clientY: 17 }));
    await nextTask();
    expect(element.getAttribute("data-viz-selected")).toBe("");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10 }));
    canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 17 }));
    await nextTask();
    expect(element.getAttribute("data-viz-selected")).toBe("a");
  });

  test("malformed frames report viz-error instead of throwing", async () => {
    const element = create();
    document.body.append(element);
    const events: string[] = [];
    element.addEventListener("viz-error", (event) => { events.push(event.type); });
    element.frames = null;
    await nextTask();
    expect(events).toEqual(["viz-error"]);
    // SAFETY: the widget must reject a frame object that lacks id and name at runtime.
    element.frames = [{} as FlameFrame];
    await nextTask();
    expect(events).toEqual(["viz-error", "viz-error"]);
    expect(element.ready).toBe(false);
  });

  test("dark series colors pick the higher-contrast text color", () => {
    for (const color of ["#2dd4bf", "#60a5fa", "#a78bfa", "#f472b6", "#a3e635", "#38bdf8"]) {
      expect(textColorFor(color)).toBe("#111827");
    }
    expect(textColorFor("#1e293b")).toBe("#ffffff");
    expect(textColorFor("#fc6")).toBe("#111827");
    expect(textColorFor("rgb(45, 212, 191)")).toBe("#111827");
    expect(["#111827", "#ffffff"]).toContain(textColorFor("color(display-p3 1 0 0)"));
  });

  test("a later legal samples assignment keeps the frames error", async () => {
    const element = create();
    document.body.append(element);
    element.frames = null;
    element.samples = samples;
    await nextTask();

    expect(element.ready).toBe(false);
    expect(element.shadowRoot?.querySelector("[role='alert']")?.textContent ?? "").toContain("frames");
  });

  test("a deeper second dataset rebuilds the canvas and the totals", async () => {
    const element = create();
    document.body.append(element);
    element.frames = frames;
    element.samples = samples;
    await nextTask();
    const firstHeight = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-canvas]")?.style.height;

    const deepFrames: FlameFrame[] = Array.from({ length: 10 }, (_, index) => ({ id: `f${index}`, name: `frame-${index}` }));
    element.viewState = { query: "frame" };
    await nextTask();
    element.shadowRoot?.querySelector<HTMLInputElement>("[data-viz-query]")?.focus();
    element.frames = deepFrames;
    element.samples = [{ stack: deepFrames.map((frame) => frame.id), durationMs: 5 }];
    await nextTask();

    const canvas = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-canvas]");
    expect(canvas?.style.height).not.toBe(firstHeight);
    expect(Number.parseInt(canvas?.style.height ?? "0", 10)).toBeGreaterThan(80);
    expect(element.shadowRoot?.querySelector('[data-frame-id="f9"]')).not.toBeNull();
    const query = element.shadowRoot?.querySelector<HTMLInputElement>("[data-viz-query]");
    expect(query?.value).toBe("frame");
    expect(element.shadowRoot?.activeElement).toBe(query);
  });

  test("an illegal stack renders an error and dispatches viz-error", async () => {
    const element = create();
    document.body.append(element);
    const events: string[] = [];
    element.addEventListener("viz-error", (event) => { events.push(event.type); });
    element.frames = frames;
    element.samples = [{ stack: ["missing"], durationMs: 1 }];
    await nextTask();

    expect(element.ready).toBe(false);
    expect(events).toEqual(["viz-error"]);
    expect(element.shadowRoot?.querySelector("[role='alert']")?.textContent ?? "").toContain("missing");
  });

  test("a viewport set before the data in the same batch survives the first render", async () => {
    const element = create();
    document.body.append(element);
    element.viewState = { startMs: 20, endMs: 25 };
    element.frames = frames;
    element.samples = samples;
    await nextTask();

    expect(element.getAttribute("data-viz-start")).toBe("20");
    expect(element.getAttribute("data-viz-end")).toBe("25");
  });

  test("the overview keeps every depth inside its height", async () => {
    const paint = recordPaint();
    try {
      const element = create();
      document.body.append(element);
      const deepFrames = Array.from({ length: 126 }, (_, index) => ({ id: `f${index}`, name: `f${index}` }));
      element.frames = deepFrames;
      element.samples = [{ stack: deepFrames.map((frame) => frame.id), durationMs: 10 }];
      await nextTask();

      const rects = paint.calls.filter((call) => call.canvas === "overview" && call.op === "fillRect").slice(0, 126);
      expect(rects.length).toBe(126);
      for (const rect of rects) {
        const y = rect.args[1] ?? 0;
        const height = rect.args[3] ?? 0;
        expect(y).toBeLessThan(26);
        expect(y + height).toBeLessThanOrEqual(26.5);
      }
    } finally {
      paint.restore();
    }
  });

  test("samples that are not an array are refused instead of throwing", () => {
    // SAFETY: the model is called with a non-array on purpose; only the element setter guards against it.
    const result = buildFlameChartModel(frames, null as never);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error).toContain("samples: expected an array");
  });

  test("a new dataset shows its whole range", async () => {
    const element = create();
    document.body.append(element);
    element.frames = frames;
    element.samples = samples;
    await nextTask();
    expect(element.getAttribute("data-viz-end")).toBe("60");

    element.viewState = { startMs: 0, endMs: 10 };
    await nextTask();
    element.samples = [{ stack: ["root"], durationMs: 600 }];
    await nextTask();

    expect(element.getAttribute("data-viz-start")).toBe("0");
    expect(element.getAttribute("data-viz-end")).toBe("600");
  });

  test("a viewport restored in the same batch as the data survives the first render", async () => {
    const element = create();
    document.body.append(element);
    element.frames = frames;
    element.samples = samples;
    element.viewState = { startMs: 20, endMs: 25 };
    await nextTask();

    expect(element.getAttribute("data-viz-start")).toBe("20");
    expect(element.getAttribute("data-viz-end")).toBe("25");
  });

  test("the overview shows the whole trace and the viewport box in the same coordinates", async () => {
    const paint = recordPaint();
    try {
      const element = create();
      document.body.append(element);
      element.frames = frames;
      element.samples = samples;
      await nextTask();
      const overview = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-overview]");
      if (!overview) throw new Error("missing overview");
      Object.defineProperty(overview, "getBoundingClientRect", { value: () => ({ ...sizeRect(600, 26), height: 26, bottom: 26, y: 0 }) });
      element.viewState = { startMs: 20, endMs: 25 };
      await nextTask();

      const boxes = paint.calls.filter((call) => call.canvas === "overview" && call.op === "fillRect");
      expect(boxes.some((box) => Math.abs((box.args[0] ?? 0) - 200) < 1 && Math.abs((box.args[2] ?? 0) - 50) < 1)).toBe(true);
      expect(boxes.some((box) => Math.abs((box.args[1] ?? 0) - 13) < 0.5)).toBe(true);
      expect(paint.calls.some((call) => call.canvas === "overview" && call.op === "fillText")).toBe(false);
    } finally {
      paint.restore();
    }
  });

  test("the overview draws at the device pixel ratio too", async () => {
    Object.defineProperty(win, "devicePixelRatio", { value: 2, configurable: true, writable: true });
    const paint = recordPaint();
    try {
      const element = create();
      document.body.append(element);
      element.frames = frames;
      element.samples = samples;
      await nextTask();
      const overview = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-overview]");
      if (!overview) throw new Error("missing overview");
      Object.defineProperty(overview, "getBoundingClientRect", { value: () => sizeRect(600, 26) });
      element.viewState = {};
      await nextTask();

      expect(overview.style.height).toBe("26px");
      expect(overview.width).toBe(1200);
      expect(overview.height).toBe(52);
      expect(paint.calls.some((call) => call.canvas === "overview" && call.op === "setTransform" && call.args[0] === 2)).toBe(true);
    } finally {
      paint.restore();
    }
  });

  test("frame labels are clipped to their own block", async () => {
    const paint = recordPaint();
    try {
      const element = create();
      document.body.append(element);
      element.frames = frames;
      element.samples = samples;
      await nextTask();
      const canvas = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-canvas]");
      if (!canvas) throw new Error("missing canvas");
      Object.defineProperty(canvas, "getBoundingClientRect", { value: () => sizeRect(600, 80) });
      element.viewState = {};
      await nextTask();

      const texts = paint.calls.filter((call) => call.canvas === "main" && call.op === "fillText");
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) {
        expect(paint.calls[paint.calls.indexOf(text) - 1]?.op).toBe("clip");
      }
      const clips = paint.calls.filter((call) => call.canvas === "main" && call.op === "rect");
      expect(clips.some((clip) => clip.args[0] === 0 && clip.args[1] === 0 && clip.args[2] === 200 && clip.args[3] === 16)).toBe(true);
    } finally {
      paint.restore();
    }
  });

  test("the canvases draw at the device pixel ratio and keep their CSS size", async () => {
    Object.defineProperty(win, "devicePixelRatio", { value: 2, configurable: true, writable: true });
    const paint = recordPaint();
    try {
      const element = create();
      document.body.append(element);
      element.frames = frames;
      element.samples = samples;
      await nextTask();
      const canvas = element.shadowRoot?.querySelector<HTMLCanvasElement>("[data-viz-canvas]");
      if (!canvas) throw new Error("missing canvas");
      Object.defineProperty(canvas, "getBoundingClientRect", { value: () => sizeRect(600, 80) });
      element.viewState = {};
      await nextTask();

      expect(canvas.style.height).toBe("80px");
      expect(canvas.width).toBe(1200);
      expect(canvas.height).toBe(160);
      expect(paint.calls.some((call) => call.canvas === "main" && call.op === "setTransform" && call.args[0] === 2 && call.args[3] === 2)).toBe(true);
    } finally {
      paint.restore();
      Object.defineProperty(win, "devicePixelRatio", { value: 1, configurable: true, writable: true });
    }
  });
});
