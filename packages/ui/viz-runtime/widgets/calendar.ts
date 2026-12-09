export type CalendarView = "day" | "week" | "month";

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end?: string;
  allDay?: boolean;
}

export interface CalendarTimedEvent {
  event: CalendarEvent;
  column: number;
  columns: number;
  startMs: number;
  endMs: number;
  topPercent: number;
  heightPercent: number;
}

export interface CalendarDay {
  date: string;
  timed: CalendarTimedEvent[];
  allDay: CalendarEvent[];
}

export interface CalendarLayout {
  ok: boolean;
  days: CalendarDay[];
  allDay: CalendarEvent[];
  error?: string;
}

export interface CalendarViewState {
  date: string;
  view: CalendarView;
  focusedEventId?: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (value: number): string => String(value).padStart(2, "0");

export const calendarDateKey = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const parseCalendarDate = (value: string): Date | null => {
  const match = DATE_PATTERN.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
};

const parseMoment = (value: string): Date | null => {
  const dateOnly = parseCalendarDate(value);
  if (dateOnly !== null) return dateOnly;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const startOfWeek = (date: Date): Date => {
  const start = startOfDay(date);
  const offset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - offset);
  return start;
};

const addDays = (date: Date, amount: number): Date => {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + amount);
  return next;
};

const dayCountFor = (date: Date, view: CalendarView): number => {
  if (view === "day") return 1;
  if (view === "week") return 7;
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  const start = startOfWeek(first);
  const end = addDays(startOfWeek(last), 6);
  return Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
};

const isView = (value: string): value is CalendarView => value === "day" || value === "week" || value === "month";

type Primitive = string | number | boolean | null | undefined;

const isStringValue = (value: Primitive): value is string => (
  Object.prototype.toString.call(value) === "[object String]"
);

const isRecord = (value: Primitive | CalendarEvent): boolean => (
  Object.prototype.toString.call(value) === "[object Object]"
);

interface ParsedCalendarEvent {
  event: CalendarEvent;
  start: Date;
  end: Date;
}

interface TimedCalendarEntry {
  event: CalendarEvent;
  start: number;
  end: number;
}

interface ValidatedCalendarEvents {
  errors: string[];
  parsed: ParsedCalendarEvent[];
}

const validateEvents = (events: readonly CalendarEvent[]): ValidatedCalendarEvents => {
  const errors: string[] = [];
  const parsed: ParsedCalendarEvent[] = [];
  const ids = new Set<string>();
  if (!Array.isArray(events)) return { errors: ["events: expected an array"], parsed };
  for (const [index, event] of events.entries()) {
    if (!isRecord(event)) {
      errors.push(`events[${index}]: expected an object`);
      continue;
    }
    if (!isStringValue(event.id) || event.id.trim() === "") errors.push(`events[${index}].id: expected a non-empty string`);
    else if (ids.has(event.id)) errors.push(`event "${event.id}": duplicate id`);
    else ids.add(event.id);
    if (!isStringValue(event.title) || event.title.trim() === "") errors.push(`event "${String(event.id)}": expected a non-empty title`);
    if (!isStringValue(event.start)) {
      errors.push(`event "${String(event.id)}": invalid start`);
      continue;
    }
    if (event.end !== undefined && !isStringValue(event.end)) {
      errors.push(`event "${String(event.id)}": invalid end`);
      continue;
    }
    if (event.allDay !== undefined && Object.prototype.toString.call(event.allDay) !== "[object Boolean]") {
      errors.push(`event "${String(event.id)}": allDay must be a boolean`);
      continue;
    }
    const start = parseMoment(event.start);
    if (start === null) {
      errors.push(`event "${String(event.id)}": invalid start`);
      continue;
    }
    const end = event.end === undefined ? (event.allDay === true ? addDays(start, 1) : new Date(start.getTime() + 60 * 60 * 1000)) : parseMoment(event.end);
    if (end === null) {
      errors.push(`event "${String(event.id)}": invalid end`);
      continue;
    }
    if (end.getTime() < start.getTime()) {
      errors.push(`event "${event.id}": end is before start`);
      continue;
    }
    parsed.push({ event, start, end });
  }
  return { errors, parsed };
};

const layoutTimed = (
  entries: TimedCalendarEntry[],
  dayStart: number,
  daySpan: number,
): CalendarTimedEvent[] => {
  const sorted = [...entries].sort((left, right) => left.start - right.start || left.end - right.end);
  const columnEnds: number[] = [];
  const placed = sorted.map((entry) => {
    let column = columnEnds.findIndex((end) => end <= entry.start);
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(entry.end);
    } else {
      columnEnds[column] = entry.end;
    }
    return { entry, column };
  });
  const columns = Math.max(1, columnEnds.length);
  return placed.map(({ entry, column }) => ({
    event: entry.event,
    column,
    columns,
    startMs: entry.start,
    endMs: entry.end,
    topPercent: ((entry.start - dayStart) / daySpan) * 100,
    heightPercent: Math.max(1, ((entry.end - entry.start) / daySpan) * 100),
  }));
};

export const layoutCalendar = (events: readonly CalendarEvent[], date: string, view: CalendarView): CalendarLayout => {
  if (!Array.isArray(events)) return { ok: false, days: [], allDay: [], error: "events: expected an array" };
  if (!isView(view)) return { ok: false, days: [], allDay: [], error: `view: expected day, week or month` };
  const anchor = parseCalendarDate(date);
  if (anchor === null) return { ok: false, days: [], allDay: [], error: `date: expected YYYY-MM-DD` };
  const { errors, parsed } = validateEvents(events);
  if (errors.length > 0) return { ok: false, days: [], allDay: [], error: errors.join("; ") };

  const start = view === "month" ? startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1)) : view === "week" ? startOfWeek(anchor) : startOfDay(anchor);
  const count = dayCountFor(anchor, view);
  const days: CalendarDay[] = [];
  const allDay: CalendarEvent[] = [];
  for (let index = 0; index < count; index += 1) {
    const day = addDays(start, index);
    const dayStart = startOfDay(day);
    const dayStartMs = dayStart.getTime();
    const dayEndMs = startOfDay(addDays(day, 1)).getTime();
    const timed: TimedCalendarEntry[] = [];
    const dayAllDay: CalendarEvent[] = [];
    for (const entry of parsed) {
      const startMs = entry.start.getTime();
      const endMs = entry.end.getTime();
      if (entry.event.allDay === true) {
        const firstDay = startOfDay(entry.start).getTime();
        const lastDay = Math.max(firstDay, addDays(startOfDay(entry.end), entry.end.getTime() === startOfDay(entry.end).getTime() ? -1 : 0).getTime());
        if (firstDay <= dayStartMs && dayStartMs <= lastDay) {
          dayAllDay.push(entry.event);
          if (!allDay.some((candidate) => candidate.id === entry.event.id)) allDay.push(entry.event);
        }
        continue;
      }
      if (endMs <= dayStartMs || startMs >= dayEndMs) continue;
      timed.push({ event: entry.event, start: Math.max(startMs, dayStartMs), end: Math.min(endMs, dayEndMs) });
    }
    days.push({ date: calendarDateKey(day), timed: layoutTimed(timed, dayStartMs, dayEndMs - dayStartMs), allDay: dayAllDay });
  }
  return { ok: true, days, allDay };
};

const HOST_STYLE = `
:host{display:block;height:420px;min-height:280px;color:var(--foreground);font:12px/1.4 var(--font-sans,system-ui)}
[data-viz-calendar]{display:flex;flex-direction:column;height:100%;gap:6px}
[data-viz-calendar-head]{display:flex;align-items:center;gap:6px;flex:none}
[data-viz-calendar-head] .label{flex:1;min-width:0;font-weight:600}
[data-viz-calendar-head] button{height:22px;padding:0 8px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--foreground);font:inherit;cursor:pointer}
[data-viz-calendar-head] button[aria-pressed="true"]{background:var(--interactive-selection,var(--muted));border-color:var(--primary)}
[data-viz-allday]{display:flex;flex-wrap:wrap;gap:4px;flex:none;min-height:20px;padding:2px 0;border-bottom:1px solid var(--border)}
[data-viz-allday] .pill{padding:1px 8px;border-radius:999px;background:var(--viz-series-2,var(--chart-2));color:var(--card)}
[data-viz-week]{display:grid;flex:1;min-height:0;grid-template-columns:repeat(var(--viz-days,7),minmax(0,1fr));gap:4px;overflow:auto}
[data-viz-day]{display:flex;flex-direction:column;min-width:0;min-height:0;border:1px solid var(--border);border-radius:6px;overflow:hidden}
[data-viz-day] .day-head{flex:none;padding:2px 4px;border-bottom:1px solid var(--border);color:var(--muted-foreground);font-size:10px}
[data-viz-day] .day-body{position:relative;flex:1;min-height:0;background:repeating-linear-gradient(to bottom,transparent,transparent calc(100% / 24 - 1px),var(--border) calc(100% / 24 - 1px),var(--border) calc(100% / 24))}
[data-viz-day] .day-body button[data-event-id]{position:absolute;inset-inline:0;margin:0 2px;padding:1px 3px;border:0;border-radius:3px;background:var(--viz-series-1,var(--chart-1));color:var(--card);font:10px/1.2 var(--font-sans,system-ui);text-align:start;overflow:hidden;cursor:pointer}
[data-viz-day] .day-body button[data-event-id][aria-pressed="true"]{outline:2px solid var(--primary, currentColor);outline-offset:1px}
[data-viz-month]{display:grid;flex:1;min-height:0;grid-template-columns:repeat(7,minmax(0,1fr));grid-auto-rows:minmax(2.4rem,1fr);gap:2px;overflow:auto}
[data-viz-month] [data-viz-day]{padding:2px}
[data-viz-month] .chip[aria-pressed="true"]{outline:2px solid var(--primary, currentColor);outline-offset:-2px}
[data-viz-month] .chip{display:block;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 3px;border:0;border-radius:3px;appearance:none;background:var(--viz-series-1,var(--chart-1));color:var(--card);font:10px/1.2 var(--font-sans,system-ui);text-align:start;cursor:pointer}
[role="alert"]{box-sizing:border-box;padding:12px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--status-error-text,var(--foreground))}
`;

const VIEWS: CalendarView[] = ["day", "week", "month"];

export class CalendarElement extends HTMLElement {
  #events: CalendarEvent[] = [];
  #date = calendarDateKey(new Date());
  #viewValue: CalendarView = "week";
  #ready = false;
  #scheduled = false;
  #connected = false;
  #errorSignature = "";
  #inputError: string | null = null;
  #selected: string | null = null;
  #focusTarget: { kind: "event" | "view"; value: string } | null = null;
  #refocusHost = false;

  static observedAttributes = ["view"];

  get events(): CalendarEvent[] {
    return this.#events;
  }

  set events(value: CalendarEvent[] | null) {
    this.#events = Array.isArray(value) ? [...value] : [];
    this.#inputError = Array.isArray(value) ? null : "events: expected an array";
    this.#schedule();
  }

  get date(): string {
    return this.#date;
  }

  set date(value: string) {
    this.#date = value;
    this.#schedule();
  }

  get view(): CalendarView {
    return this.#viewValue;
  }

  set view(value: CalendarView) {
    this.#viewValue = value;
    this.#schedule();
  }

  get ready(): boolean {
    return this.#ready;
  }

  attributeChangedCallback(name: string, _previous: string | null, next: string | null): void {
    if (name !== "view" || next === null) return;
    if (next === "day" || next === "week" || next === "month") {
      this.#viewValue = next;
      this.#schedule();
    }
  }

  connectedCallback(): void {
    this.#connected = true;
    if (this.shadowRoot === null) {
      const shadow = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = HOST_STYLE;
      shadow.append(style);
    }
    if (!this.hasAttribute("tabindex")) this.setAttribute("tabindex", "0");
    this.addEventListener("keydown", this.#onKeyDown);
    this.#schedule();
  }

  disconnectedCallback(): void {
    this.#connected = false;
    this.removeEventListener("keydown", this.#onKeyDown);
    this.#scheduled = false;
  }

  #onKeyDown = (event: KeyboardEvent): void => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" ? -7 : event.key === "ArrowDown" ? 7 : 0;
    if (step === 0) return;
    event.preventDefault();
    this.#moveDate(step);
  };

  #moveDate(days: number): void {
    const anchor = parseCalendarDate(this.#date);
    if (anchor === null) return;
    this.#date = calendarDateKey(addDays(anchor, days));
    this.#refocusHost = true;
    this.#schedule();
    this.#dispatchState();
  }

  #dispatchState(): void {
    this.dispatchEvent(new CustomEvent("viz-state-change", {
      detail: { date: this.#date, view: this.#viewValue, focusedEventId: this.#selected },
      bubbles: true,
      composed: true,
    }));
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
    if (this.#inputError !== null) {
      this.#ready = false;
      this.#showError(this.#inputError);
      return;
    }
    const layout = layoutCalendar(this.#events, this.#date, this.#viewValue);
    if (!layout.ok) {
      this.#ready = false;
      this.#showError(layout.error ?? "calendar: invalid input");
      return;
    }
    this.#ready = true;
    this.#errorSignature = "";
    this.#renderDom(layout);
    if (this.#focusTarget !== null) this.#restoreFocus();
    else if (this.#refocusHost) this.focus({ preventScroll: true });
    this.#refocusHost = false;
  }

  #showError(message: string): void {
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    for (const node of [...shadow.querySelectorAll("[data-viz-calendar],[role='alert']")]) node.remove();
    const alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.textContent = message;
    shadow.append(alert);
    if (message !== this.#errorSignature) {
      this.#errorSignature = message;
      this.dispatchEvent(new CustomEvent("viz-error", { detail: { message, errors: [message] }, bubbles: true, composed: true }));
    }
  }

  #select(id: string): void {
    this.#selected = id;
    this.setAttribute("data-viz-selected", id);
    this.#focusTarget = { kind: "event", value: id };
    this.#render();
    this.#dispatchState();
  }

  #restoreFocus(): void {
    const target = this.#focusTarget;
    if (target === null) return;
    this.#focusTarget = null;
    const selector = target.kind === "event" ? "[data-event-id]" : "[data-viz-view-button]";
    const attribute = target.kind === "event" ? "data-event-id" : "data-viz-view-button";
    const nodes = this.shadowRoot?.querySelectorAll<HTMLButtonElement>(selector) ?? [];
    for (const node of nodes) {
      if (node.getAttribute(attribute) !== target.value) continue;
      node.focus();
      return;
    }
  }

  #renderDom(layout: CalendarLayout): void {
    const shadow = this.shadowRoot;
    if (shadow === null) return;
    for (const node of [...shadow.querySelectorAll("[data-viz-calendar],[role='alert']")]) node.remove();
    this.setAttribute("data-viz-view", this.#viewValue);
    this.setAttribute("data-viz-date", this.#date);

    const root = document.createElement("div");
    root.setAttribute("data-viz-calendar", "");

    const head = document.createElement("div");
    head.setAttribute("data-viz-calendar-head", "");
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = this.#date;
    head.append(label);
    for (const view of VIEWS) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = view;
      button.setAttribute("data-viz-view-button", view);
      button.setAttribute("aria-pressed", String(view === this.#viewValue));
      button.addEventListener("click", () => {
        this.#viewValue = view;
        this.#focusTarget = { kind: "view", value: view };
        this.#render();
        this.#dispatchState();
      });
      head.append(button);
    }

    const allDay = document.createElement("div");
    allDay.setAttribute("data-viz-allday", "");
    for (const event of layout.allDay) {
      const pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = event.title;
      pill.setAttribute("data-event-id", event.id);
      allDay.append(pill);
    }

    const grid = document.createElement("div");
    grid.setAttribute(this.#viewValue === "month" ? "data-viz-month" : "data-viz-week", "");
    grid.style.setProperty("--viz-days", String(this.#viewValue === "day" ? 1 : 7));
    for (const day of layout.days) {
      grid.append(this.#viewValue === "month" ? this.#monthCell(day) : this.#dayColumn(day));
    }

    root.append(head, allDay, grid);
    shadow.append(root);
  }

  #dayColumn(day: CalendarDay): HTMLDivElement {
    const column = document.createElement("div");
    column.setAttribute("data-viz-day", day.date);
    const head = document.createElement("div");
    head.className = "day-head";
    head.textContent = day.date;
    const body = document.createElement("div");
    body.className = "day-body";
    for (const timed of day.timed) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-event-id", timed.event.id);
      button.setAttribute("data-column", String(timed.column));
      button.setAttribute("data-columns", String(timed.columns));
      button.setAttribute("aria-pressed", String(this.#selected === timed.event.id));
      button.style.top = `${timed.topPercent}%`;
      button.style.height = `${timed.heightPercent}%`;
      button.style.insetInlineStart = `${(timed.column / timed.columns) * 100}%`;
      button.style.insetInlineEnd = `${100 - ((timed.column + 1) / timed.columns) * 100}%`;
      button.textContent = timed.event.title;
      button.addEventListener("click", () => this.#select(timed.event.id));
      body.append(button);
    }
    column.append(head, body);
    return column;
  }

  #monthCell(day: CalendarDay): HTMLDivElement {
    const cell = document.createElement("div");
    cell.setAttribute("data-viz-day", day.date);
    const head = document.createElement("div");
    head.className = "day-head";
    head.textContent = day.date.slice(-2);
    cell.append(head);
    for (const timed of day.timed) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.setAttribute("data-event-id", timed.event.id);
      chip.setAttribute("aria-pressed", String(this.#selected === timed.event.id));
      chip.textContent = timed.event.title;
      chip.addEventListener("click", () => this.#select(timed.event.id));
      cell.append(chip);
    }
    return cell;
  }
}

export const registerCalendar = (registry: CustomElementRegistry): void => {
  if (registry.get("viz-calendar") === undefined) registry.define("viz-calendar", CalendarElement);
};

registerCalendar(window.customElements);
