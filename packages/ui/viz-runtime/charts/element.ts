import type { ChartConfig, WireJson } from "@pialo/contracts";
import { validateChartConfig } from "@pialo/contracts";

import { watchVizTheme } from "../theme.js";
import { createEChartsView } from "./echartsView.js";
import { buildEChartsOption } from "./specToOption.js";
import { resolveChartPalette } from "./themeAdapter.js";
import type { ChartRenderer, ChartView, ChartViewFactory } from "./view.js";

export type { ChartRenderer, ChartView, ChartViewFactory } from "./view.js";

export type ChartInput = ChartConfig | WireJson;

const TAG_NAME = "viz-chart";
const DEFAULT_HEIGHT = 280;
const CANVAS_ROW_THRESHOLD = 1000;

const HOST_STYLE = `
:host{display:block;width:100%;min-height:120px;color:var(--foreground)}
[data-viz-plot]{width:100%;height:100%}
[data-viz-comparison]{display:grid;grid-template-columns:repeat(var(--viz-comparison-columns,2),minmax(0,1fr));gap:12px;width:100%;height:100%}
[data-viz-comparison]>viz-chart{min-width:0;height:100%}
[role="alert"]{box-sizing:border-box;height:100%;padding:12px;overflow:auto;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--status-error-text,var(--foreground));font:12px/1.5 var(--font-sans,system-ui)}
[role="alert"] ul{margin:6px 0 0;padding-inline-start:18px}
@media (max-width:640px){[data-viz-comparison]{grid-template-columns:minmax(0,1fr)}}
`;

const errorNode = (errors: readonly string[]): HTMLDivElement => {
  const alert = document.createElement("div");
  alert.setAttribute("role", "alert");
  const title = document.createElement("strong");
  title.textContent = "This chart configuration is invalid.";
  const list = document.createElement("ul");
  for (const message of errors) {
    const item = document.createElement("li");
    item.textContent = message;
    list.append(item);
  }
  alert.append(title, list);
  return alert;
};

const rendererFor = (config: ChartConfig): ChartRenderer => {
  if (config.type === "comparison") return "svg";
  const dense = config.type === "scatter" || config.type === "heatmap";
  const rowCount = config.data.rows.length;
  return dense && rowCount > CANVAS_ROW_THRESHOLD ? "canvas" : "svg";
};

const heightFor = (config: ChartConfig): number => config.height ?? DEFAULT_HEIGHT;

const asWire = (value: ChartInput): WireJson => {
  try {
    const serialized: WireJson = JSON.parse(JSON.stringify(value));
    return serialized;
  } catch {
    return null;
  }
};

export class VisualizeChartElement extends HTMLElement {
  #viewFactory: ChartViewFactory;
  #config: ChartInput | null = null;
  #view: ChartView | null = null;
  #renderer: ChartRenderer | null = null;
  #children: VisualizeChartElement[] = [];
  #connected = false;
  #scheduled = false;
  #fluid = false;
  #cleared = false;
  #disposeTheme: (() => void) | null = null;
  #observer: ResizeObserver | null = null;
  #errorSignature = "";

  constructor(viewFactory: ChartViewFactory = createEChartsView) {
    super();
    this.#viewFactory = viewFactory;
  }

  get config(): ChartInput | null {
    return this.#config;
  }

  set config(value: ChartInput | null) {
    this.#config = value;
    this.#cleared = value === null;
    if (value === null) {
      this.#errorSignature = "";
      this.#clearContent();
      this.removeAttribute("role");
      this.removeAttribute("aria-label");
      return;
    }
    this.#schedule();
  }

  connectedCallback(): void {
    this.connect();
  }

  disconnectedCallback(): void {
    this.#teardown();
  }

  connect(): void {
    if (this.#connected) return;
    this.#connected = true;
    this.#ensureShadow();
    window.addEventListener("resize", this.#onResize);
    this.#disposeTheme = watchVizTheme(this.#schedule);
    const Observer = window.ResizeObserver;
    if (Observer) {
      this.#observer = new Observer(() => {
        for (const child of this.#children) child.resize();
        this.#view?.resize();
      });
      this.#observer.observe(this);
    }
    this.#schedule();
  }

  destroy(): void {
    this.#teardown();
    this.remove();
  }

  markFluid(): void {
    this.#fluid = true;
  }

  useViewFactory(viewFactory: ChartViewFactory): void {
    this.#viewFactory = viewFactory;
  }

  resize(): void {
    this.#view?.resize();
    for (const child of this.#children) child.resize();
  }

  #onResize = (): void => {
    this.resize();
  };

  #ensureShadow(): void {
    if (this.shadowRoot !== null) return;
    const shadow = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = HOST_STYLE;
    shadow.append(style);
  }

  #schedule = (): void => {
    if (!this.#connected || this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      if (this.#connected) this.#render();
    });
  };

  #readScript(): WireJson | null {
    const script = this.querySelector('script[type="application/json"]');
    if (script === null) return null;
    try {
      const parsed: WireJson = JSON.parse(script.textContent ?? "");
      return parsed;
    } catch {
      return null;
    }
  }

  #render(): void {
    if (this.#cleared) return;
    const input = this.#config ?? this.#readScript();
    if (input === null) {
      if (this.querySelector('script[type="application/json"]') !== null) {
        this.#showError(["script: expected a valid JSON chart config"], "json");
      }
      return;
    }
    const result = validateChartConfig(asWire(input));
    if (!result.ok) {
      const signature = result.errors.join("\n");
      this.#showError(result.errors, signature);
      return;
    }
    this.#errorSignature = "";
    this.#renderConfig(result.data);
  }

  #showError(errors: readonly string[], signature: string): void {
    this.#clearContent();
    this.shadowRoot?.append(errorNode(errors));
    this.style.height = `${DEFAULT_HEIGHT}px`;
    if (signature !== this.#errorSignature) {
      this.#errorSignature = signature;
      this.dispatchEvent(new CustomEvent("viz-error", {
        detail: { errors, message: errors.join("; ") },
        bubbles: true,
        composed: true,
      }));
    }
  }

  #disposeChildren(): void {
    for (const child of this.#children) child.destroy();
    this.#children = [];
  }

  #clearContent(): void {
    this.#disposeChildren();
    this.#view?.dispose();
    this.#view = null;
    this.#renderer = null;
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    for (const node of [...shadow.querySelectorAll("[data-viz-plot],[data-viz-comparison],[role='alert']")]) node.remove();
  }

  #renderConfig(config: ChartConfig): void {
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    this.setAttribute("role", "img");
    this.setAttribute("aria-label", config.title ?? config.type);
    if (config.type === "comparison") {
      this.#clearContent();
      this.#renderComparison(config, shadow);
      return;
    }
    this.#disposeChildren();
    for (const node of [...shadow.querySelectorAll("[data-viz-comparison],[role='alert']")]) node.remove();
    this.style.height = this.#fluid ? "100%" : `${heightFor(config)}px`;
    let plot = shadow.querySelector<HTMLDivElement>("[data-viz-plot]");
    if (plot === null) {
      plot = document.createElement("div");
      plot.setAttribute("data-viz-plot", "");
      shadow.append(plot);
    }
    try {
      const renderer = rendererFor(config);
      if (this.#view === null || this.#renderer !== renderer) {
        this.#view?.dispose();
        this.#renderer = renderer;
        this.#view = this.#viewFactory(plot, renderer);
      }
      this.#view.setOption(buildEChartsOption(config, resolveChartPalette(this)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#showError([message], message);
    }
  }

  #renderComparison(config: Extract<ChartConfig, { type: "comparison" }>, shadow: ShadowRoot): void {
    this.style.height = `${heightFor(config)}px`;
    const grid = document.createElement("div");
    grid.setAttribute("data-viz-comparison", "");
    grid.setAttribute("data-columns", String(config.charts.length));
    grid.style.setProperty("--viz-comparison-columns", String(config.charts.length));
    for (const chart of config.charts) {
      const child = createChartElement(this.#viewFactory);
      child.markFluid();
      grid.append(child);
      child.connect();
      child.config = chart;
      this.#children.push(child);
    }
    shadow.append(grid);
  }

  #teardown(): void {
    if (!this.#connected) return;
    this.#connected = false;
    window.removeEventListener("resize", this.#onResize);
    this.#disposeTheme?.();
    this.#disposeTheme = null;
    this.#observer?.disconnect();
    this.#observer = null;
    this.#clearContent();
  }
}

export const registerVisualizeChart = (registry: CustomElementRegistry): void => {
  if (registry.get(TAG_NAME) === undefined) registry.define(TAG_NAME, VisualizeChartElement);
};

const createChartElement = (viewFactory: ChartViewFactory): VisualizeChartElement => {
  const element = document.createElement(TAG_NAME);
  if (!(element instanceof VisualizeChartElement)) throw new Error("viz-chart is not registered");
  element.useViewFactory(viewFactory);
  return element;
};

export const mountChart = (
  container: HTMLElement,
  config: ChartInput,
  viewFactory: ChartViewFactory = createEChartsView,
): VisualizeChartElement => {
  const registry = document.defaultView?.customElements;
  if (registry !== undefined) registerVisualizeChart(registry);
  const element = createChartElement(viewFactory);
  container.append(element);
  element.connect();
  element.config = config;
  return element;
};
