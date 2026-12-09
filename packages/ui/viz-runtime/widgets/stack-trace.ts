export interface StackContextLine {
  number: number;
  code: string;
}

export interface StackFrame {
  id?: string;
  name: string;
  file?: string;
  line?: number;
  column?: number;
  vendor?: boolean;
  context?: {
    lines: StackContextLine[];
    errorLine?: number;
  };
}

export interface StackError {
  name: string;
  message: string;
}

export interface StackCause {
  error: StackError;
  frames?: StackFrame[];
}

export type StackGroup =
  | { kind: "frame"; frame: StackFrame; index: number }
  | { kind: "vendor"; frames: StackFrame[]; startIndex: number };

export const collapseStackFrames = (frames: readonly StackFrame[]): StackGroup[] => {
  const groups: StackGroup[] = [];
  let index = 0;
  while (index < frames.length) {
    const frame = frames[index];
    if (frame === undefined) break;
    if (frame.vendor !== true) {
      groups.push({ kind: "frame", frame, index });
      index += 1;
      continue;
    }
    const startIndex = index;
    const vendorFrames: StackFrame[] = [];
    while (index < frames.length) {
      const candidate = frames[index];
      if (candidate === undefined || candidate.vendor !== true) break;
      vendorFrames.push(candidate);
      index += 1;
    }
    if (vendorFrames.length === 1 && frame !== undefined) {
      groups.push({ kind: "frame", frame, index: startIndex });
    } else {
      groups.push({ kind: "vendor", frames: vendorFrames, startIndex });
    }
  }
  return groups;
};

const locationOf = (frame: StackFrame): string => {
  if (frame.file === undefined) return frame.name;
  const line = frame.line === undefined ? "" : `:${frame.line}${frame.column === undefined ? "" : `:${frame.column}`}`;
  return `${frame.name} (${frame.file}${line})`;
};

export const condensedStackTrace = (error: StackError, frames: readonly StackFrame[]): string => {
  const lines = [`${error.name}: ${error.message}`];
  for (const frame of frames) {
    if (frame.vendor === true) continue;
    lines.push(`    at ${locationOf(frame)}`);
  }
  return lines.join("\n");
};

type Primitive = string | number | boolean | null | undefined;

const isStringValue = (value: Primitive): value is string => (
  Object.prototype.toString.call(value) === "[object String]"
);

const activeElementOf = (shadow: ShadowRoot | null): Element | null => {
  try {
    return shadow?.activeElement ?? null;
  } catch {
    return null;
  }
};

const isRecord = (value: Primitive | StackError | StackFrame | StackCause | StackFrame["context"] | StackContextLine): boolean => (
  Object.prototype.toString.call(value) === "[object Object]"
);

const isFiniteInteger = (value: number): boolean => Number.isFinite(value) && Number.isInteger(value);

const validateError = (error: StackError, path: string, errors: string[]): void => {
  if (!isRecord(error)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  if (!isStringValue(error.name) || error.name.trim() === "") errors.push(`${path}.name: expected a non-empty error name`);
  if (!isStringValue(error.message) || error.message.trim() === "") errors.push(`${path}.message: expected a non-empty error message`);
};

const validateFrame = (frame: StackFrame, path: string, errors: string[]): void => {
  if (!isRecord(frame)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  if (!isStringValue(frame.name) || frame.name.trim() === "") errors.push(`${path}.name: expected a non-empty frame name`);
  if (frame.file !== undefined && !isStringValue(frame.file)) errors.push(`${path}.file: expected a string`);
  if (frame.line !== undefined && (!isFiniteInteger(frame.line) || frame.line < 0)) {
    errors.push(`${path}.line: expected a non-negative integer`);
  }
  if (frame.column !== undefined && (!isFiniteInteger(frame.column) || frame.column < 0)) {
    errors.push(`${path}.column: expected a non-negative integer`);
  }
  if (frame.context !== undefined) {
    if (!isRecord(frame.context)) {
      errors.push(`${path}.context: expected an object`);
      return;
    }
    if (frame.context.errorLine !== undefined && (!isFiniteInteger(frame.context.errorLine) || frame.context.errorLine < 0)) {
      errors.push(`${path}.context.errorLine: expected a non-negative integer`);
    }
    if (!Array.isArray(frame.context.lines)) {
      errors.push(`${path}.context.lines: expected an array`);
      return;
    }
    for (const [index, line] of frame.context.lines.entries()) {
      if (!isRecord(line)) {
        errors.push(`${path}.context.lines[${index}]: expected an object`);
        continue;
      }
      if (!isFiniteInteger(line.number) || line.number < 0) {
        errors.push(`${path}.context.lines[${index}].number: expected a non-negative integer`);
      }
      if (!isStringValue(line.code)) {
        errors.push(`${path}.context.lines[${index}].code: expected a string`);
      }
    }
  }
};

export const validateStackTrace = (
  error: StackError,
  frames: readonly StackFrame[],
  causes: readonly StackCause[],
): string[] => {
  const errors: string[] = [];
  if (!isRecord(error)) errors.push("error: expected an object");
  else validateError(error, "error", errors);
  if (!Array.isArray(frames)) errors.push("frames: expected an array");
  else for (const [index, frame] of frames.entries()) validateFrame(frame, `frames[${index}]`, errors);
  if (!Array.isArray(causes)) {
    errors.push("causes: expected an array");
    return errors;
  }
  for (const [index, cause] of causes.entries()) {
    if (!isRecord(cause)) {
      errors.push(`causes[${index}]: expected an object`);
      continue;
    }
    validateError(cause.error, `causes[${index}].error`, errors);
    if (cause.frames === undefined) continue;
    if (!Array.isArray(cause.frames)) {
      errors.push(`causes[${index}].frames: expected an array`);
      continue;
    }
    for (const [frameIndex, frame] of cause.frames.entries()) {
      validateFrame(frame, `causes[${index}].frames[${frameIndex}]`, errors);
    }
  }
  return errors;
};

const HOST_STYLE = `
:host{display:block;min-height:160px;color:var(--foreground);font:12px/1.5 var(--font-sans,system-ui)}
[data-viz-trace]{display:flex;flex-direction:column;gap:8px}
[data-viz-head]{display:flex;align-items:flex-start;gap:8px}
[data-viz-head] h4{flex:1;min-width:0;margin:0;font-size:13px;overflow-wrap:anywhere}
[data-viz-copy]{flex:none;height:24px;padding:0 8px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--foreground);font:inherit;cursor:pointer}
[data-viz-frames]{margin:0;padding:0;list-style:none;border:1px solid var(--border);border-radius:6px;overflow:hidden}
[data-viz-frames] button,[data-viz-frames] li>div{display:flex;width:100%;gap:8px;padding:3px 8px;border:0;border-bottom:1px solid var(--border);background:transparent;color:inherit;font:inherit;text-align:start}
[data-viz-frames] button{cursor:pointer}
[data-viz-frames] button:hover{background:var(--interactive-hover,var(--muted))}
[data-viz-frames] button[aria-pressed="true"]{background:var(--interactive-selection,var(--muted))}
[data-viz-frames] .fn{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-viz-frames] .loc{flex:none;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted-foreground);direction:ltr}
[data-viz-vendor-group]{color:var(--muted-foreground)}
[data-viz-context]{margin:0;padding:8px;overflow:auto;border:1px solid var(--border);border-radius:6px;background:var(--code-background,var(--card));color:var(--code-foreground,var(--foreground));font:11px/1.5 var(--font-mono,monospace);direction:ltr}
[data-viz-context] .line{display:flex;gap:10px;white-space:pre}
[data-viz-context] .line[data-error-line="true"]{background:var(--status-error-background,var(--muted));color:var(--status-error-text,var(--foreground))}
[data-viz-context] .num{flex:none;width:3.5em;text-align:end;color:var(--muted-foreground)}
[data-viz-causes]{display:flex;flex-direction:column;gap:4px;padding-top:4px;border-top:1px solid var(--border);color:var(--muted-foreground)}
[data-viz-causes] .cause{overflow-wrap:anywhere}
[role="alert"]{box-sizing:border-box;padding:12px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--status-error-text,var(--foreground))}
`;

export class StackTraceElement extends HTMLElement {
  #error: StackError | null = null;
  #frames: StackFrame[] = [];
  #causes: StackCause[] = [];
  #expanded = new Set<number>();
  #selected: number | null = null;
  #ready = false;
  #scheduled = false;
  #inputErrors = new Map<string, string>();
  #connected = false;
  #errorSignature = "";
  #focusTarget: { kind: "frame" | "vendor"; value: string } | null = null;

  get error(): StackError | null {
    return this.#error;
  }

  set error(value: StackError | null) {
    this.#error = value;
    this.#schedule();
  }

  get frames(): StackFrame[] {
    return this.#frames;
  }

  set frames(value: StackFrame[] | null) {
    this.#frames = Array.isArray(value) ? [...value] : [];
    this.#selected = null;
    this.#expanded.clear();
    this.#focusTarget = null;
    this.removeAttribute("data-viz-selected");
    if (Array.isArray(value)) this.#inputErrors.delete("frames");
    else this.#inputErrors.set("frames", "frames: expected an array");
    this.#schedule();
  }

  get causes(): StackCause[] {
    return this.#causes;
  }

  set causes(value: StackCause[] | null) {
    this.#causes = Array.isArray(value) ? [...value] : [];
    if (Array.isArray(value)) this.#inputErrors.delete("causes");
    else this.#inputErrors.set("causes", "causes: expected an array");
    this.#schedule();
  }

  get ready(): boolean {
    return this.#ready;
  }

  connectedCallback(): void {
    this.#connected = true;
    if (this.shadowRoot === null) {
      const shadow = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = HOST_STYLE;
      shadow.append(style);
    }
    this.#schedule();
  }

  disconnectedCallback(): void {
    this.#connected = false;
    this.#scheduled = false;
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

  #render(): void {
    if (this.#inputErrors.size > 0) {
      this.#ready = false;
      this.#showError([...this.#inputErrors.values()].join("; "));
      return;
    }
    const error = this.#error;
    const errors = error === null
      ? ["error: expected an error object"]
      : validateStackTrace(error, this.#frames, this.#causes);
    if (error === null || errors.length > 0) {
      this.#ready = false;
      this.#showError(errors.join("; ") || "error: expected an error object");
      return;
    }
    this.#ready = true;
    this.#errorSignature = "";
    this.#renderDom(error);
  }

  #showError(message: string): void {
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    for (const node of [...shadow.querySelectorAll("[data-viz-trace],[role='alert']")]) node.remove();
    const alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.textContent = message;
    shadow.append(alert);
    if (message !== this.#errorSignature) {
      this.#errorSignature = message;
      this.dispatchEvent(new CustomEvent("viz-error", { detail: { message, errors: [message] }, bubbles: true, composed: true }));
    }
  }

  #renderDom(error: StackError): void {
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    for (const node of [...shadow.querySelectorAll("[data-viz-trace],[role='alert']")]) node.remove();

    const root = document.createElement("div");
    root.setAttribute("data-viz-trace", "");

    const head = document.createElement("div");
    head.setAttribute("data-viz-head", "");
    const title = document.createElement("h4");
    title.textContent = `${error.name}: ${error.message}`;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.setAttribute("data-viz-copy", "");
    copy.textContent = "Copy stack";
    const framesAtCopy = this.#frames;
    copy.addEventListener("click", () => {
      const text = condensedStackTrace(error, framesAtCopy);
      const finish = (ok: boolean): void => { copy.textContent = ok ? "Copied" : "Copy failed"; };
      const fallback = (): void => {
        const previous = activeElementOf(shadow);
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.append(area);
        let ok = false;
        try {
          area.focus();
          area.select();
          ok = document.execCommand?.("copy") === true;
        } catch {
          ok = false;
        } finally {
          area.remove();
        }
        finish(ok);
        try {
          if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
        } catch {
          return;
        }
      };
      const clipboard = navigator.clipboard;
      if (clipboard === undefined) { fallback(); return; }
      void clipboard.writeText(text).then(() => finish(true), () => fallback());
    });
    head.append(title, copy);

    const list = document.createElement("ul");
    list.setAttribute("data-viz-frames", "");
    for (const group of collapseStackFrames(this.#frames)) {
      const item = document.createElement("li");
      if (group.kind === "vendor") {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("data-viz-vendor-group", String(group.startIndex));
        button.setAttribute("aria-expanded", String(this.#expanded.has(group.startIndex)));
        button.textContent = this.#expanded.has(group.startIndex)
          ? `Hide ${group.frames.length} vendor frames`
          : `${group.frames.length} vendor frames`;
        button.addEventListener("click", () => {
          if (this.#expanded.has(group.startIndex)) this.#expanded.delete(group.startIndex);
          else this.#expanded.add(group.startIndex);
          this.#focusTarget = { kind: "vendor", value: String(group.startIndex) };
          this.#schedule();
        });
        item.append(button);
        if (this.#expanded.has(group.startIndex)) {
          for (const frame of group.frames) {
            const row = document.createElement("div");
            row.setAttribute("data-vendor-frame", "");
            row.append(this.#frameContent(frame));
            item.append(row);
          }
        }
      } else {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("data-frame-index", String(group.index));
        button.setAttribute("aria-pressed", String(this.#selected === group.index));
        button.append(this.#frameContent(group.frame));
        button.addEventListener("click", () => {
          this.#selected = group.index;
          this.setAttribute("data-viz-selected", String(group.index));
          this.#focusTarget = { kind: "frame", value: String(group.index) };
          this.#schedule();
        });
        item.append(button);
      }
      list.append(item);
    }

    root.append(head, list);

    const selected = this.#selected === null ? undefined : this.#frames[this.#selected];
    if (selected !== undefined && selected.context !== undefined) {
      const context = document.createElement("pre");
      context.setAttribute("data-viz-context", "");
      for (const line of selected.context.lines) {
        const node = document.createElement("span");
        node.className = "line";
        node.setAttribute("data-error-line", String(line.number === selected.context.errorLine));
        const number = document.createElement("span");
        number.className = "num";
        number.textContent = String(line.number);
        const code = document.createElement("span");
        code.textContent = line.code;
        node.append(number, code);
        context.append(node);
      }
      root.append(context);
    }

    if (this.#causes.length > 0) {
      const causes = document.createElement("section");
      causes.setAttribute("data-viz-causes", "");
      for (const cause of this.#causes) {
        const row = document.createElement("div");
        row.className = "cause";
        const nested = (cause.frames ?? []).filter((frame) => frame.vendor !== true).map((frame) => frame.name);
        row.textContent = `Caused by ${cause.error.name}: ${cause.error.message}${nested.length === 0 ? "" : ` — ${nested.join(" ← ")}`}`;
        causes.append(row);
      }
      root.append(causes);
    }

    shadow.append(root);
    const focusTarget = this.#focusTarget;
    if (focusTarget !== null) {
      this.#focusTarget = null;
      const selector = focusTarget.kind === "frame" ? "[data-frame-index]" : "[data-viz-vendor-group]";
      const attribute = focusTarget.kind === "frame" ? "data-frame-index" : "data-viz-vendor-group";
      const target = [...shadow.querySelectorAll<HTMLButtonElement>(selector)]
        .find((node) => node.getAttribute(attribute) === focusTarget.value);
      target?.focus();
    }
  }

  #frameContent(frame: StackFrame): DocumentFragment {
    const fragment = document.createDocumentFragment();
    const fn = document.createElement("span");
    fn.className = "fn";
    fn.textContent = frame.name;
    const location = document.createElement("span");
    location.className = "loc";
    location.textContent = frame.file === undefined ? "" : `${frame.file}${frame.line === undefined ? "" : `:${frame.line}`}`;
    fragment.append(fn, location);
    return fragment;
  }
}

export const registerStackTrace = (registry: CustomElementRegistry): void => {
  if (registry.get("viz-stack-trace") === undefined) registry.define("viz-stack-trace", StackTraceElement);
};

registerStackTrace(window.customElements);
