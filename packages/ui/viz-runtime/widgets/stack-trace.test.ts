import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";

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
  navigator: win.navigator,
});

beforeEach(() => {
  Object.defineProperty(win.navigator, 'clipboard', { value: undefined, configurable: true });
});

const { StackTraceElement, collapseStackFrames, condensedStackTrace, registerStackTrace } = await import("./stack-trace");
registerStackTrace(customElements);

afterAll(() => {
  win.happyDOM.close();
});

const nextTask = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const create = (): InstanceType<typeof StackTraceElement> => {
  const element = document.createElement("viz-stack-trace");
  if (!(element instanceof StackTraceElement)) throw new Error("viz-stack-trace is not registered");
  return element;
};

const frames = [
  { name: "render", file: "/app/src/render.ts", line: 42, context: { lines: [{ number: 41, code: "const x = 1" }, { number: 42, code: "throw new Error()" }], errorLine: 42 } },
  { name: "react-dom.production.js", file: "/node_modules/react-dom/index.js", line: 100, vendor: true },
  { name: "scheduler.production.js", file: "/node_modules/scheduler/index.js", line: 20, vendor: true },
  { name: "main", file: "/app/src/main.ts", line: 7 },
];

const error = { name: "TypeError", message: "Cannot read properties of undefined" };

describe("collapseStackFrames", () => {
  test("consecutive vendor frames collapse into one group with a count", () => {
    const groups = collapseStackFrames(frames);
    expect(groups.map((group) => group.kind)).toEqual(["frame", "vendor", "frame"]);
    const vendor = groups[1];
    expect(vendor?.kind === "vendor" ? vendor.frames.length : 0).toBe(2);
  });

  test("a single vendor frame stays visible", () => {
    const groups = collapseStackFrames([frames[0], frames[1], frames[3]]);
    expect(groups.map((group) => group.kind)).toEqual(["frame", "frame", "frame"]);
  });

  test("the condensed stack keeps application frames and drops vendor frames", () => {
    const text = condensedStackTrace(error, frames);
    expect(text).toContain("TypeError: Cannot read properties of undefined");
    expect(text).toContain("render");
    expect(text).toContain("/app/src/render.ts:42");
    expect(text).toContain("main");
    expect(text).not.toContain("react-dom");
  });
});

describe("<viz-stack-trace>", () => {
  test("collapses vendor frames, expands them and selects an application frame", async () => {
    const element = create();
    document.body.append(element);
    element.error = error;
    element.frames = frames;
    await nextTask();

    expect(element.ready).toBe(true);
    const group = element.shadowRoot?.querySelector<HTMLButtonElement>("[data-viz-vendor-group]");
    expect(group?.textContent ?? "").toContain("2");

    group?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    expect(element.shadowRoot?.querySelectorAll("[data-vendor-frame]").length).toBe(2);

    element.shadowRoot?.querySelector<HTMLButtonElement>('[data-frame-index="0"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    expect(element.getAttribute("data-viz-selected")).toBe("0");
    expect(element.shadowRoot?.querySelector("[data-viz-context]")?.textContent ?? "").toContain("throw new Error()");
    expect(element.shadowRoot?.querySelector('[data-error-line="true"]')?.textContent).toContain("throw");
  });

  test("causes render as a chain below the primary error", async () => {
    const element = create();
    document.body.append(element);
    element.error = error;
    element.frames = frames;
    element.causes = [{ error: { name: "Error", message: "connection reset" }, frames: [frames[3]] }];
    await nextTask();

    expect(element.shadowRoot?.querySelector("[data-viz-causes]")?.textContent ?? "").toContain("connection reset");
  });

  test("selecting a frame keeps focus on the rebuilt row", async () => {
    const element = create();
    document.body.append(element);
    element.error = error;
    element.frames = frames;
    await nextTask();
    const frameButton = element.shadowRoot?.querySelector<HTMLButtonElement>('[data-frame-index="0"]');
    frameButton?.focus();
    frameButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    expect(element.shadowRoot?.activeElement?.getAttribute("data-frame-index")).toBe("0");
  });

  test("the copy fallback focuses the scratch area and survives a throwing execCommand", async () => {
    const element = create();
    document.body.append(element);
    element.error = error;
    element.frames = frames;
    await nextTask();
    const own = Object.prototype.hasOwnProperty.call(document, "execCommand");
    const original = document.execCommand;
    let focused = false;
    document.execCommand = () => {
      focused = document.activeElement?.tagName === "TEXTAREA";
      throw new Error("blocked");
    };
    try {
      const copy = element.shadowRoot?.querySelector<HTMLButtonElement>("[data-viz-copy]");
      copy?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await nextTask();
      expect(focused).toBe(true);
      expect(copy?.textContent).toBe("Copy failed");
    } finally {
      if (own) document.execCommand = original;
      else Reflect.deleteProperty(document, "execCommand");
    }
  });

  test("replacing the frames clears the selection and the expanded groups", async () => {
    const element = create();
    document.body.append(element);
    element.error = error;
    element.frames = frames;
    await nextTask();
    element.shadowRoot?.querySelector<HTMLButtonElement>("[data-viz-vendor-group]")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    element.shadowRoot?.querySelector<HTMLButtonElement>('[data-frame-index="0"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    expect(element.getAttribute("data-viz-selected")).toBe("0");

    element.frames = [frames[3] ?? frames[0]!, frames[1]!, frames[2]!];
    await nextTask();
    expect(element.getAttribute("data-viz-selected")).toBeNull();
    expect(element.shadowRoot?.querySelector('[data-viz-vendor-group][aria-expanded="true"]')).toBeNull();
    expect(element.shadowRoot?.querySelector('[aria-pressed="true"]')).toBeNull();
    expect(element.shadowRoot?.querySelector('[aria-expanded="true"]')).toBeNull();
  });

  test("the copy fallback returns focus to the copy button", async () => {
    const element = create();
    document.body.append(element);
    element.error = error;
    element.frames = frames;
    await nextTask();
    const copy = element.shadowRoot?.querySelector<HTMLButtonElement>("[data-viz-copy]");
    if (copy === null || copy === undefined) throw new Error("missing copy button");
    copy.focus();
    const own = Object.prototype.hasOwnProperty.call(document, "execCommand");
    const original = document.execCommand;
    document.execCommand = () => false;
    try {
      copy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await nextTask();
      expect(element.shadowRoot?.activeElement).toBe(copy);
    } finally {
      if (own) document.execCommand = original;
      else Reflect.deleteProperty(document, "execCommand");
    }
  });

  test("copy falls back without throwing", async () => {
    const element = create();
    document.body.append(element);
    element.error = error;
    element.frames = frames;
    await nextTask();
    const copy = element.shadowRoot?.querySelector<HTMLButtonElement>("[data-viz-copy]");
    copy?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    expect(["Copied", "Copy failed"]).toContain(copy?.textContent ?? "");
  });

  test("malformed frames report viz-error instead of throwing", async () => {
    const element = create();
    document.body.append(element);
    const seen: string[] = [];
    element.addEventListener("viz-error", (event) => { seen.push(event.type); });
    element.error = error;
    element.frames = null;
    await nextTask();
    expect(seen).toEqual(["viz-error"]);
    // SAFETY: the widget must reject a frame object that lacks a name at runtime.
    element.frames = [{} as (typeof frames)[number]];
    await nextTask();
    expect(seen).toEqual(["viz-error", "viz-error"]);
    expect(element.ready).toBe(false);
  });

  test("a later legal causes assignment keeps the frames error", async () => {
    const element = create();
    document.body.append(element);
    element.error = error;
    element.frames = null;
    element.causes = [{ error: { name: "Error", message: "connection reset" } }];
    await nextTask();

    expect(element.ready).toBe(false);
    expect(element.shadowRoot?.querySelector("[role='alert']")?.textContent ?? "").toContain("frames");
  });

  test("an invalid frame renders an alert and dispatches viz-error", async () => {
    const element = create();
    document.body.append(element);
    const events: string[] = [];
    element.addEventListener("viz-error", (event) => { events.push(event.type); });
    element.error = error;
    element.frames = [{ name: "" }];
    await nextTask();

    expect(element.ready).toBe(false);
    expect(events).toEqual(["viz-error"]);
    expect(element.shadowRoot?.querySelector("[role='alert']")?.textContent ?? "").toContain("name");
  });
});
