import { watchVizTheme } from "./theme.js";
import {
  buildFlameChartModel,
  flameFrameLabel,
  flameMatchCount,
  type FlameBlock,
  type FlameChartModel,
  type FlameFrame,
  type FlameSample,
  type FlameViewState,
} from "./flame-chart-model.js";

interface FlameRange {
  startMs: number;
  endMs: number;
}

const ROW_HEIGHT = 16;
const OVERVIEW_HEIGHT = 26;
const TABLE_ROWS = 100;
const MIN_VIEW_MS = 0.01;
const DEFAULT_HEIGHT = 360;
const SERIES_COUNT = 6;

const HOST_STYLE = `
:host{display:block;height:${DEFAULT_HEIGHT}px;min-height:200px;color:var(--foreground);font:12px/1.4 var(--font-sans,system-ui)}
[data-viz-flame]{display:flex;flex-direction:column;height:100%;gap:6px}
[data-viz-toolbar]{display:flex;align-items:center;gap:8px;flex:none}
[data-viz-query]{min-width:0;flex:1;height:26px;padding:0 8px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--foreground);font:inherit}
[data-viz-query]:focus-visible{outline:2px solid var(--primary);outline-offset:1px}
[data-viz-range]{flex:none;color:var(--muted-foreground);font-variant-numeric:tabular-nums}
[data-viz-overview]{display:block;width:100%;height:${OVERVIEW_HEIGHT}px;flex:none;border-radius:4px;background:var(--muted)}
[data-viz-main]{position:relative;flex:1;min-height:80px;overflow:auto;border:1px solid var(--border);border-radius:6px;background:var(--card)}
[data-viz-canvas]{display:block;width:100%}
[data-viz-totals]{flex:none;max-height:120px;overflow:auto;border-top:1px solid var(--border)}
[data-viz-totals] button{display:flex;width:100%;gap:8px;padding:2px 4px;border:0;background:transparent;color:inherit;font:inherit;text-align:start;cursor:pointer}
[data-viz-totals] button:hover{background:var(--interactive-hover,var(--muted))}
[data-viz-totals] button[aria-pressed="true"]{background:var(--interactive-selection,var(--muted))}
[data-viz-totals] .name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-viz-totals] .ms{flex:none;color:var(--muted-foreground);font-variant-numeric:tabular-nums}
[role="alert"]{box-sizing:border-box;height:100%;padding:12px;overflow:auto;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--status-error-text,var(--foreground))}
`;

const clamp = (value: number, minimum: number, maximum: number): number => Math.min(maximum, Math.max(minimum, value));

const attributeNumber = (value: number): string => String(Math.round(value * 100) / 100);

const formatMs = (value: number): string => (
  Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${value.toFixed(1)} ms`
);

const RGB_PATTERN = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i;
const SHORT_HEX_PATTERN = /^#([0-9a-f]{3})$/i;
const LONG_HEX_PATTERN = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i;
const DARK_TEXT = "#111827";

let colorCanvas: HTMLCanvasElement | null = null;

const parseColor = (color: string): [number, number, number] | null => {
  const trimmed = color.trim();
  const shortHex = SHORT_HEX_PATTERN.exec(trimmed);
  if (shortHex !== null) {
    const hex = shortHex[1] ?? "000";
    return [
      Number.parseInt(`${hex[0]}${hex[0]}`, 16),
      Number.parseInt(`${hex[1]}${hex[1]}`, 16),
      Number.parseInt(`${hex[2]}${hex[2]}`, 16),
    ];
  }
  const longHex = LONG_HEX_PATTERN.exec(trimmed);
  if (longHex !== null) {
    const hex = longHex[1] ?? "000000";
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }
  const rgb = RGB_PATTERN.exec(trimmed);
  if (rgb !== null) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
};

const normalizeColor = (color: string): string | null => {
  if (parseColor(color) !== null) return color;
  colorCanvas ??= document.createElement("canvas");
  const context = colorCanvas.getContext("2d");
  if (context === null) return null;
  context.fillStyle = DARK_TEXT;
  context.fillStyle = color;
  return context.fillStyle === DARK_TEXT && color.trim().toLowerCase() !== DARK_TEXT ? null : context.fillStyle;
};

const relativeLuminance = (color: string | null): number => {
  const channels = color === null ? null : parseColor(color);
  if (channels === null) return 0.5;
  const linear = channels.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
};

const contrastRatio = (left: number, right: number): number => (
  (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05)
);

const darkTextLuminance = relativeLuminance(DARK_TEXT);

export const textColorFor = (color: string): string => {
  const background = relativeLuminance(normalizeColor(color));
  return contrastRatio(darkTextLuminance, background) >= contrastRatio(1, background) ? DARK_TEXT : "#ffffff";
};

const readSeriesColors = (element: Element): string[] => {
  const style = getComputedStyle(element);
  const fallback = ["#2563eb", "#0d9488", "#d97706", "#9333ea", "#dc2626", "#65a30d"];
  return fallback.map((color, index) => normalizeColor(style.getPropertyValue(`--viz-series-${index + 1}`).trim() || color) ?? color);
};

export class FlameChartElement extends HTMLElement {
  #frames: FlameFrame[] = [];
  #samples: FlameSample[] = [];
  #view: FlameViewState = {};
  #model: FlameChartModel | null = null;
  #ready = false;
  #needsStructure = true;
  #resetView = false;
  #scheduled = false;
  #error = "";
  #inputErrors = new Map<string, string>();
  #colors: string[] = [];
  #connected = false;
  #resizeObserver: ResizeObserver | null = null;
  #disposeTheme: (() => void) | null = null;
  #dragging: { x: number; startMs: number; endMs: number } | null = null;
  #pointerDownX: number | null = null;
  #queryInput: HTMLInputElement | null = null;
  #rangeLabel: HTMLSpanElement | null = null;
  #overviewCanvas: HTMLCanvasElement | null = null;
  #mainCanvas: HTMLCanvasElement | null = null;
  #rows = new Map<string, HTMLButtonElement>();

  get frames(): FlameFrame[] {
    return this.#frames;
  }

  set frames(value: FlameFrame[] | null) {
    this.#frames = Array.isArray(value) ? [...value] : [];
    if (Array.isArray(value)) this.#inputErrors.delete("frames");
    else this.#inputErrors.set("frames", "frames: expected an array");
    this.#model = null;
    this.#needsStructure = true;
    this.#resetView = true;
    this.#schedule();
  }

  get samples(): FlameSample[] {
    return this.#samples;
  }

  set samples(value: FlameSample[] | null) {
    this.#samples = Array.isArray(value) ? [...value] : [];
    if (Array.isArray(value)) this.#inputErrors.delete("samples");
    else this.#inputErrors.set("samples", "samples: expected an array");
    this.#model = null;
    this.#needsStructure = true;
    this.#resetView = true;
    this.#schedule();
  }

  get viewState(): FlameViewState {
    return { ...this.#view };
  }

  set viewState(value: FlameViewState) {
    this.#view = { ...value };
    this.#resetView = false;
    this.#schedule();
  }

  get ready(): boolean {
    return this.#ready;
  }

  connectedCallback(): void {
    this.#connected = true;
    this.#ensureShadow();
    this.#colors = readSeriesColors(this);
    this.#disposeTheme = watchVizTheme(() => {
      this.#colors = readSeriesColors(this);
      this.#schedule();
    });
    const Observer = window.ResizeObserver;
    if (Observer) {
      this.#resizeObserver = new Observer(() => this.#schedule());
      this.#resizeObserver.observe(this);
    }
    this.#schedule();
  }

  disconnectedCallback(): void {
    this.#connected = false;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#disposeTheme?.();
    this.#disposeTheme = null;
    this.#scheduled = false;
  }

  selectFrame(frameId: string): void {
    this.#view = { ...this.#view, selectedFrameId: frameId };
    this.#applyState(true);
  }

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
      if (!this.#connected) return;
      try {
        this.#render();
      } catch (error) {
        this.#ready = false;
        this.#showError(error instanceof Error ? error.message : String(error));
      }
    });
  };

  #visibleRange(model: FlameChartModel): FlameRange {
    const total = Math.max(model.totalMs, MIN_VIEW_MS);
    const startMs = clamp(this.#view.startMs ?? 0, 0, total - MIN_VIEW_MS);
    const endMs = clamp(this.#view.endMs ?? total, startMs + MIN_VIEW_MS, total);
    return { startMs, endMs };
  }

  #applyState(dispatch: boolean): void {
    if (this.#model !== null) this.#syncView();
    if (!dispatch) return;
    const range = this.#model === null ? null : this.#visibleRange(this.#model);
    this.dispatchEvent(new CustomEvent("viz-state-change", {
      detail: {
        startMs: range?.startMs ?? 0,
        endMs: range?.endMs ?? 0,
        query: this.#view.query ?? "",
        selectedFrameId: this.#view.selectedFrameId ?? null,
      },
      bubbles: true,
      composed: true,
    }));
  }

  #render(): void {
    if (this.#inputErrors.size > 0) {
      this.#ready = false;
      this.#showError([...this.#inputErrors.values()].join("; "));
      return;
    }
    const needsDom = this.#needsStructure || this.#queryInput === null;
    if (this.#model === null || this.#needsStructure) {
      const result = buildFlameChartModel(this.#frames, this.#samples);
      if (!result.ok) {
        this.#model = null;
        this.#ready = false;
        this.#showError(result.error);
        return;
      }
      this.#model = result.model;
      this.#needsStructure = false;
      if (this.#resetView) {
        this.#view = { ...this.#view, startMs: undefined, endMs: undefined };
        this.#resetView = false;
      }
    }
    const model = this.#model;
    if (model === null) return;
    this.#ready = true;
    this.#error = "";
    if (needsDom) {
      const queryFocused = this.#queryInput !== null && this.shadowRoot?.activeElement === this.#queryInput;
      this.#renderDom(model);
      if (queryFocused) this.#queryInput?.focus();
    }
    this.#syncView();
  }

  #showError(message: string): void {
    this.#model = null;
    this.#ready = false;
    this.#needsStructure = true;
    this.#queryInput = null;
    this.#rangeLabel = null;
    this.#overviewCanvas = null;
    this.#mainCanvas = null;
    this.#rows.clear();
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    for (const node of [...shadow.querySelectorAll("[data-viz-flame],[role='alert']")]) node.remove();
    const alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.textContent = message;
    shadow.append(alert);
    if (message !== this.#error) {
      this.#error = message;
      this.dispatchEvent(new CustomEvent("viz-error", { detail: { message, errors: [message] }, bubbles: true, composed: true }));
    }
  }

  #renderDom(model: FlameChartModel): void {
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    this.#dragging = null;
    this.#pointerDownX = null;
    for (const node of [...shadow.querySelectorAll("[data-viz-flame],[role='alert']")]) node.remove();
    this.#rows.clear();

    const root = document.createElement("div");
    root.setAttribute("data-viz-flame", "");

    const toolbar = document.createElement("div");
    toolbar.setAttribute("data-viz-toolbar", "");
    const query = document.createElement("input");
    query.type = "search";
    query.setAttribute("data-viz-query", "");
    query.setAttribute("aria-label", "Search frames");
    query.placeholder = "Search frames";
    query.value = this.#view.query ?? "";
    query.addEventListener("input", () => {
      this.#view = { ...this.#view, query: query.value };
      this.#applyState(true);
    });
    const rangeLabel = document.createElement("span");
    rangeLabel.setAttribute("data-viz-range", "");
    toolbar.append(query, rangeLabel);

    const overview = document.createElement("canvas");
    overview.setAttribute("data-viz-overview", "");
    overview.height = OVERVIEW_HEIGHT;
    overview.style.height = `${OVERVIEW_HEIGHT}px`;

    const main = document.createElement("div");
    main.setAttribute("data-viz-main", "");
    const canvas = document.createElement("canvas");
    canvas.setAttribute("data-viz-canvas", "");
    canvas.height = Math.max(80, (model.maxDepth + 1) * ROW_HEIGHT);
    canvas.style.height = `${canvas.height}px`;
    main.append(canvas);

    const totals = document.createElement("div");
    totals.setAttribute("data-viz-totals", "");
    for (const entry of [...model.totals.values()].sort((left, right) => right.inclusiveMs - left.inclusiveMs).slice(0, TABLE_ROWS)) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-frame-id", entry.frameId);
      button.setAttribute("aria-pressed", "false");
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = flameFrameLabel(model.frames.get(entry.frameId), entry.frameId);
      const inclusive = document.createElement("span");
      inclusive.className = "ms";
      inclusive.textContent = `${formatMs(entry.inclusiveMs)} incl · ${formatMs(entry.selfMs)} self`;
      button.append(name, inclusive);
      button.addEventListener("click", () => this.selectFrame(entry.frameId));
      totals.append(button);
      this.#rows.set(entry.frameId, button);
    }
    root.append(toolbar, overview, main, totals);
    shadow.append(root);

    this.#queryInput = query;
    this.#rangeLabel = rangeLabel;
    this.#overviewCanvas = overview;
    this.#mainCanvas = canvas;

    canvas.addEventListener("click", (event) => {
      const startX = this.#pointerDownX;
      this.#pointerDownX = null;
      if (startX !== null && Math.abs(event.clientX - startX) > 4) return;
      const block = this.#blockAt(model, canvas, event.clientX, event.clientY);
      if (block !== null) this.selectFrame(block.frameId);
    });
    canvas.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey && !event.shiftKey) return;
      event.preventDefault();
      this.#zoom(model, canvas, event.clientX, event.deltaY > 0 ? 1.25 : 0.8);
    }, { passive: false });
    canvas.addEventListener("pointerdown", (event) => {
      this.#pointerDownX = event.clientX;
      this.#dragging = { x: event.clientX, startMs: this.#visibleRange(model).startMs, endMs: this.#visibleRange(model).endMs };
    });
    canvas.addEventListener("pointermove", (event) => {
      if (this.#dragging === null) return;
      const width = Math.max(1, canvas.getBoundingClientRect().width);
      const span = this.#dragging.endMs - this.#dragging.startMs;
      const delta = ((event.clientX - this.#dragging.x) / width) * span;
      const startMs = clamp(this.#dragging.startMs - delta, 0, Math.max(0, model.totalMs - span));
      this.#view = { ...this.#view, startMs, endMs: startMs + span };
      this.#applyState(true);
    });
    canvas.addEventListener("pointerup", () => { this.#dragging = null; });
    canvas.addEventListener("pointerleave", () => { this.#dragging = null; });
  }

  #syncView(): void {
    const model = this.#model;
    if (model === null) return;
    const range = this.#visibleRange(model);
    this.setAttribute("data-viz-start", attributeNumber(range.startMs));
    this.setAttribute("data-viz-end", attributeNumber(range.endMs));
    this.setAttribute("data-viz-query", this.#view.query ?? "");
    this.setAttribute("data-viz-selected", this.#view.selectedFrameId ?? "");
    if (this.#rangeLabel !== null) {
      this.#rangeLabel.textContent = `${formatMs(range.startMs)} – ${formatMs(range.endMs)} · ${flameMatchCount(model, this.#view.query ?? "")} matches`;
    }
    if (this.#queryInput !== null && this.shadowRoot?.activeElement !== this.#queryInput) {
      this.#queryInput.value = this.#view.query ?? "";
    }
    for (const [frameId, button] of this.#rows) {
      button.setAttribute("aria-pressed", String(frameId === this.#view.selectedFrameId));
    }
    if (this.#overviewCanvas !== null) {
      this.#paint(this.#overviewCanvas, model, { startMs: 0, endMs: Math.max(model.totalMs, MIN_VIEW_MS) }, range, null);
    }
    if (this.#mainCanvas !== null) {
      this.#paint(this.#mainCanvas, model, range, range, this.#view.query ?? "");
    }
  }

  #paint(
    canvas: HTMLCanvasElement,
    model: FlameChartModel,
    full: FlameRange,
    range: FlameRange,
    query: string | null,
  ): void {
    const context = canvas.getContext("2d");
    if (context === null) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const bounds = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.floor(bounds.width || canvas.width / ratio || 600));
    const height = Math.max(1, Math.floor(bounds.height || Number.parseFloat(canvas.style.height) || canvas.height / ratio));
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const colors = this.#colors.length > 0 ? this.#colors : readSeriesColors(this);
    const overview = query === null;
    const origin = overview ? full.startMs : range.startMs;
    const limit = overview ? full.endMs : range.endMs;
    const span = Math.max(MIN_VIEW_MS, limit - origin);
    const rowHeight = overview
      ? Math.max(2, Math.min(ROW_HEIGHT, height / Math.max(1, model.maxDepth)))
      : ROW_HEIGHT;
    const gap = overview ? 0 : 1;
    const needle = (query ?? "").trim().toLowerCase();
    let low = 0;
    let high = model.blocks.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((model.blocks[middle]?.startMs ?? 0) < origin) low = middle + 1;
      else high = middle;
    }
    let startIndex = low;
    while (startIndex > 0 && (model.blocks[startIndex - 1]?.endMs ?? 0) > origin) startIndex -= 1;
    for (let index = startIndex; index < model.blocks.length; index += 1) {
      const block = model.blocks[index];
      if (block === undefined || block.startMs >= limit) break;
      if (block.endMs <= origin) continue;
      const x = ((block.startMs - origin) / span) * width;
      const blockWidth = Math.max(1, ((block.endMs - block.startMs) / span) * width);
      const y = block.depth * rowHeight;
      const color = colors[block.depth % SERIES_COUNT] ?? colors[0] ?? "#2563eb";
      context.globalAlpha = 0.85;
      context.fillStyle = color;
      context.fillRect(x, y, blockWidth, Math.max(1, rowHeight - gap));
      context.globalAlpha = 1;
      if (overview) continue;
      const frame = model.frames.get(block.frameId);
      const matches = needle !== "" && (frame?.name.toLowerCase().includes(needle) === true || (frame?.file ?? "").toLowerCase().includes(needle));
      if (matches || block.frameId === this.#view.selectedFrameId) {
        context.strokeStyle = matches ? colors[2] ?? color : colors[4] ?? color;
        context.lineWidth = 2;
        context.strokeRect(x + 1, y + 1, Math.max(1, blockWidth - 2), ROW_HEIGHT - 3);
      }
      if (blockWidth > 48) {
        context.save();
        context.beginPath();
        context.rect(x, y, blockWidth, ROW_HEIGHT);
        context.clip();
        context.fillStyle = textColorFor(color);
        context.font = "10px system-ui";
        context.fillText(flameFrameLabel(frame, block.frameId), x + 4, y + 11);
        context.restore();
      }
    }
    if (overview) {
      const overviewSpan = Math.max(MIN_VIEW_MS, full.endMs - full.startMs);
      context.globalAlpha = 0.35;
      context.fillStyle = colors[0] ?? "#2563eb";
      context.fillRect(
        ((range.startMs - full.startMs) / overviewSpan) * width,
        0,
        Math.max(1, ((range.endMs - range.startMs) / overviewSpan) * width),
        height,
      );
      context.globalAlpha = 1;
    }
  }

  #zoom(model: FlameChartModel, canvas: HTMLCanvasElement, clientX: number, factor: number): void {
    const range = this.#visibleRange(model);
    const rect = canvas.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const span = range.endMs - range.startMs;
    const anchor = range.startMs + ratio * span;
    const total = Math.max(model.totalMs, MIN_VIEW_MS);
    const startMs = clamp(anchor - (anchor - range.startMs) * factor, 0, total - MIN_VIEW_MS);
    const endMs = clamp(anchor + (range.endMs - anchor) * factor, startMs + MIN_VIEW_MS, total);
    this.#view = { ...this.#view, startMs, endMs };
    this.#applyState(true);
  }

  #blockAt(model: FlameChartModel, canvas: HTMLCanvasElement, clientX: number, clientY: number): FlameBlock | null {
    const range = this.#visibleRange(model);
    const rect = canvas.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const time = range.startMs + ratio * (range.endMs - range.startMs);
    const depth = Math.floor((clientY - rect.top) / ROW_HEIGHT);
    return model.blocks.find((block) => block.depth === depth && block.startMs <= time && time <= block.endMs) ?? null;
  }
}

export const registerFlameChart = (registry: CustomElementRegistry): void => {
  if (registry.get("viz-flame-chart") === undefined) registry.define("viz-flame-chart", FlameChartElement);
};

registerFlameChart(window.customElements);
