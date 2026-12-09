import {
  buildWaterfallModel,
  filterWaterfallSpans,
  formatWaterfallMs,
  type WaterfallModel,
  type WaterfallSpan,
  type WaterfallSpanLayout,
  type WaterfallViewState,
} from "./waterfall-model.js";

const DEFAULT_HEIGHT = 340;
const PHASE_COLORS = new Map<string, string>([
  ["dns", "var(--viz-series-1, var(--chart-1))"],
  ["tls", "var(--viz-series-2, var(--chart-2))"],
  ["ttfb", "var(--viz-series-3, var(--chart-3))"],
  ["download", "var(--viz-series-4, var(--chart-4))"],
]);

const HOST_STYLE = `
:host{display:block;height:${DEFAULT_HEIGHT}px;min-height:220px;color:var(--foreground);font:12px/1.4 var(--font-sans,system-ui)}
[data-viz-waterfall]{display:flex;flex-direction:column;height:100%;gap:6px;--viz-wf-name:minmax(8rem,28%);--viz-wf-dur:5.5rem}
[data-viz-filters]{display:flex;flex-wrap:wrap;gap:4px;flex:none}
[data-viz-filters] button{height:22px;padding:0 8px;border:1px solid var(--border);border-radius:999px;background:var(--card);color:var(--muted-foreground);font:inherit;cursor:pointer}
[data-viz-filters] button[aria-pressed="true"]{border-color:var(--primary);background:var(--interactive-selection,var(--muted));color:var(--foreground)}
[data-viz-ruler]{position:sticky;top:0;z-index:1;display:grid;grid-template-columns:var(--viz-wf-name) 1fr var(--viz-wf-dur);gap:8px;flex:none;padding:0 4px;background:var(--card);color:var(--muted-foreground);font-variant-numeric:tabular-nums}
[data-viz-ruler] .ticks{grid-column:2;display:flex;justify-content:space-between}
[data-viz-rows]{flex:1;min-height:0;overflow:auto;border-top:1px solid var(--border)}
[data-viz-row]{display:grid;grid-template-columns:var(--viz-wf-name) 1fr var(--viz-wf-dur);align-items:center;gap:8px;width:100%;padding:3px 4px;border:0;border-bottom:1px solid var(--border);background:transparent;color:inherit;font:inherit;text-align:start;cursor:pointer}
[data-viz-row]:hover{background:var(--interactive-hover,var(--muted))}
[data-viz-row][aria-pressed="true"]{background:var(--interactive-selection,var(--muted))}
[data-viz-row][hidden]{display:none}
[data-viz-row][data-critical="true"] .name{color:var(--status-warning-text,var(--foreground));font-weight:600}
[data-viz-row] .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-viz-row] .track{position:relative;height:12px;border-radius:3px;background:var(--muted)}
[data-viz-row] .bar{position:absolute;inset-block:0;border-radius:3px;overflow:hidden;background:var(--border);min-width:1px}
[data-viz-row] .segment{position:absolute;inset-block:0}
[data-viz-row] .ms{color:var(--muted-foreground);font-variant-numeric:tabular-nums;text-align:end}
[data-viz-detail]{flex:none;max-height:96px;overflow:auto;border-top:1px solid var(--border);padding-top:4px;color:var(--muted-foreground)}
[data-viz-detail][hidden]{display:none}
[role="alert"]{box-sizing:border-box;height:100%;padding:12px;overflow:auto;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--status-error-text,var(--foreground))}
`;

const percentage = (value: number, start: number, span: number): number => (
  span <= 0 ? 0 : Math.min(100, Math.max(0, ((value - start) / span) * 100))
);

export class WaterfallElement extends HTMLElement {
  #spans: WaterfallSpan[] = [];
  #view: WaterfallViewState = {};
  #model: WaterfallModel | null = null;
  #ready = false;
  #needsStructure = true;
  #scheduled = false;
  #error = "";
  #inputError: string | null = null;
  #connected = false;
  #rowsHost: HTMLDivElement | null = null;
  #detail: HTMLDivElement | null = null;
  #filters: HTMLDivElement | null = null;
  #rows = new Map<string, HTMLButtonElement>();

  get spans(): WaterfallSpan[] {
    return this.#spans;
  }

  set spans(value: WaterfallSpan[] | null) {
    this.#spans = Array.isArray(value) ? [...value] : [];
    this.#inputError = Array.isArray(value) ? null : "spans: expected an array";
    this.#needsStructure = true;
    this.#schedule();
  }

  get viewState(): WaterfallViewState {
    return { ...this.#view };
  }

  set viewState(value: WaterfallViewState) {
    this.#view = { ...value };
    this.#schedule();
  }

  get ready(): boolean {
    return this.#ready;
  }

  connectedCallback(): void {
    this.#connected = true;
    this.#ensureShadow();
    this.#schedule();
  }

  disconnectedCallback(): void {
    this.#connected = false;
    this.#scheduled = false;
  }

  selectSpan(id: string): void {
    this.#view = { ...this.#view, selectedId: id };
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

  #applyState(dispatch: boolean): void {
    if (this.#model !== null) this.#syncView();
    if (!dispatch) return;
    this.dispatchEvent(new CustomEvent("viz-state-change", {
      detail: { typeFilter: this.#view.typeFilter ?? null, selectedId: this.#view.selectedId ?? null },
      bubbles: true,
      composed: true,
    }));
  }

  #render(): void {
    if (this.#inputError !== null) {
      this.#ready = false;
      this.#showError(this.#inputError);
      return;
    }
    if (this.#model === null || this.#needsStructure) {
      const result = buildWaterfallModel(this.#spans);
      if (!result.ok) {
        this.#ready = false;
        this.#showError(result.error);
        return;
      }
      this.#model = result.model;
    }
    const model = this.#model;
    if (model === null) return;
    this.#ready = true;
    this.#error = "";
    if (this.#needsStructure || this.#rowsHost === null) {
      this.#renderDom(model);
      this.#needsStructure = false;
    }
    this.#syncView();
  }

  #showError(message: string): void {
    this.#model = null;
    this.#ready = false;
    this.#needsStructure = true;
    this.#rowsHost = null;
    this.#detail = null;
    this.#filters = null;
    this.#rows.clear();
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    for (const node of [...shadow.querySelectorAll("[data-viz-waterfall],[role='alert']")]) node.remove();
    const alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.textContent = message;
    shadow.append(alert);
    if (message !== this.#error) {
      this.#error = message;
      this.dispatchEvent(new CustomEvent("viz-error", { detail: { message, errors: [message] }, bubbles: true, composed: true }));
    }
  }

  #renderDom(model: WaterfallModel): void {
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    for (const node of [...shadow.querySelectorAll("[data-viz-waterfall],[role='alert']")]) node.remove();
    this.#rows.clear();

    const root = document.createElement("div");
    root.setAttribute("data-viz-waterfall", "");

    const filters = document.createElement("div");
    filters.setAttribute("data-viz-filters", "");
    const all = document.createElement("button");
    all.type = "button";
    all.textContent = "All";
    all.setAttribute("data-viz-type", "");
    all.addEventListener("click", () => {
      this.#view = { ...this.#view, typeFilter: null };
      this.#applyState(true);
    });
    filters.append(all);
    for (const type of model.types) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.textContent = type;
      chip.setAttribute("data-viz-type", type);
      chip.addEventListener("click", () => {
        this.#view = { ...this.#view, typeFilter: type };
        this.#applyState(true);
      });
      filters.append(chip);
    }

    const ruler = document.createElement("div");
    ruler.setAttribute("data-viz-ruler", "");
    const ticks = document.createElement("div");
    ticks.className = "ticks";
    for (const tick of model.ticks) {
      const tickNode = document.createElement("span");
      tickNode.textContent = tick.label;
      ticks.append(tickNode);
    }
    ruler.append(ticks);

    const rowsHost = document.createElement("div");
    rowsHost.setAttribute("data-viz-rows", "");
    rowsHost.append(ruler);
    const span = Math.max(Number.EPSILON, model.endMs - model.startMs);
    for (const layout of model.spans) {
      rowsHost.append(this.#row(layout, model.startMs, span));
    }

    const detail = document.createElement("div");
    detail.setAttribute("data-viz-detail", "");
    detail.hidden = true;

    root.append(filters, rowsHost, detail);
    shadow.append(root);
    this.#filters = filters;
    this.#rowsHost = rowsHost;
    this.#detail = detail;
  }

  #row(layout: WaterfallSpanLayout, startMs: number, span: number): HTMLButtonElement {
    const row = document.createElement("button");
    row.type = "button";
    row.setAttribute("data-viz-row", "");
    row.setAttribute("data-span-id", layout.span.id);
    row.setAttribute("data-critical", String(layout.critical));
    row.setAttribute("aria-pressed", "false");
    row.title = `${layout.span.name} · ${layout.span.type}`;

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = layout.span.name;

    const track = document.createElement("span");
    track.className = "track";
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.style.insetInlineStart = `${percentage(layout.startMs, startMs, span)}%`;
    bar.style.width = `${percentage(layout.endMs, startMs, span) - percentage(layout.startMs, startMs, span)}%`;
    if (layout.segments.length === 0) {
      bar.style.background = "var(--viz-series-3, var(--chart-3))";
    }
    const layoutSpan = Math.max(Number.EPSILON, layout.endMs - layout.startMs);
    for (const segment of layout.segments) {
      if (segment.durationMs <= 0) continue;
      const piece = document.createElement("span");
      piece.className = "segment";
      piece.style.insetInlineStart = `${((segment.startMs - layout.startMs) / layoutSpan) * 100}%`;
      piece.style.width = `${(segment.durationMs / layoutSpan) * 100}%`;
      piece.style.background = PHASE_COLORS.get(segment.phase) ?? "var(--viz-series-3, var(--chart-3))";
      bar.append(piece);
    }
    track.append(bar);

    const duration = document.createElement("span");
    duration.className = "ms";
    duration.textContent = formatWaterfallMs(layout.span.durationMs);

    row.append(name, track, duration);
    row.addEventListener("click", () => this.selectSpan(layout.span.id));
    this.#rows.set(layout.span.id, row);
    return row;
  }

  #syncView(): void {
    const model = this.#model;
    if (model === null) return;
    const filter = this.#view.typeFilter ?? null;
    this.setAttribute("data-viz-filter", filter ?? "");
    this.setAttribute("data-viz-selected", this.#view.selectedId ?? "");
    if (this.#filters !== null) {
      for (const chip of this.#filters.querySelectorAll<HTMLButtonElement>("[data-viz-type]")) {
        chip.setAttribute("aria-pressed", String((chip.getAttribute("data-viz-type") ?? "") === (filter ?? "")));
      }
    }
    const visible = new Set(filterWaterfallSpans(model, filter).map((layout) => layout.span.id));
    for (const [id, row] of this.#rows) {
      row.hidden = !visible.has(id);
      row.setAttribute("aria-pressed", String(id === this.#view.selectedId));
    }
    if (this.#detail !== null) {
      const selected = model.spans.find((layout) => layout.span.id === this.#view.selectedId);
      if (selected === undefined) {
        this.#detail.hidden = true;
        this.#detail.textContent = "";
      } else {
        this.#detail.hidden = false;
        const parts = [
          `${selected.span.name} · ${selected.span.type}`,
          `${formatWaterfallMs(selected.span.durationMs)} at ${formatWaterfallMs(selected.startMs)}`,
          selected.span.status === undefined ? "" : `status ${selected.span.status}`,
          selected.critical ? "critical path" : "",
          selected.segments.map((segment) => `${segment.phase} ${formatWaterfallMs(segment.durationMs)}`).join(" · "),
        ].filter((part) => part !== "");
        this.#detail.textContent = parts.join(" — ");
      }
    }
  }
}

export const registerWaterfall = (registry: CustomElementRegistry): void => {
  if (registry.get("viz-waterfall") === undefined) registry.define("viz-waterfall", WaterfallElement);
};

registerWaterfall(window.customElements);
