import { afterAll, describe, expect, test } from "bun:test";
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
  KeyboardEvent: win.KeyboardEvent,
  MouseEvent: win.MouseEvent,
  customElements: win.customElements,
  getComputedStyle: win.getComputedStyle.bind(win),
});

const { CalendarElement, layoutCalendar, registerCalendar } = await import("./calendar");
registerCalendar(customElements);

afterAll(() => {
  win.happyDOM.close();
});

const nextTask = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const create = (): InstanceType<typeof CalendarElement> => {
  const element = document.createElement("viz-calendar");
  if (!(element instanceof CalendarElement)) throw new Error("viz-calendar is not registered");
  return element;
};

const events = [
  { id: "a", title: "Standup", start: "2026-03-10T09:00:00", end: "2026-03-10T09:30:00" },
  { id: "b", title: "Review", start: "2026-03-10T09:15:00", end: "2026-03-10T10:00:00" },
  { id: "c", title: "Holiday", start: "2026-03-10", allDay: true },
];

describe("layoutCalendar", () => {
  test("day, week and month views expose the right day counts", () => {
    expect(layoutCalendar(events, "2026-03-10", "day").days.length).toBe(1);
    expect(layoutCalendar(events, "2026-03-10", "week").days.length).toBe(7);
    const month = layoutCalendar(events, "2026-03-10", "month");
    expect(month.days.length).toBe(42);
    expect(month.days.some((day) => day.date === "2026-03-01")).toBe(true);
  });

  test("overlapping timed events are split into columns without overlapping", () => {
    const day = layoutCalendar(events, "2026-03-10", "day").days[0];
    if (!day) throw new Error("expected a day");
    const standup = day.timed.find((event) => event.event.id === "a");
    const review = day.timed.find((event) => event.event.id === "b");
    expect(standup?.columns).toBe(2);
    expect(review?.columns).toBe(2);
    expect(standup?.column).not.toBe(review?.column);
    expect(standup?.topPercent).toBeGreaterThanOrEqual(37);
    expect(standup?.heightPercent).toBeGreaterThan(0);
  });

  test("all-day events go to the all-day bar", () => {
    const day = layoutCalendar(events, "2026-03-10", "day");
    expect(day.allDay.map((event) => event.id)).toEqual(["c"]);
    expect(day.days[0]?.timed.some((event) => event.event.id === "c")).toBe(false);
  });

  test("an all-day event that ends on its start day stays on that day", () => {
    const layout = layoutCalendar([{ id: "d", title: "Launch", start: "2026-03-10", end: "2026-03-10", allDay: true }], "2026-03-10", "day");
    expect(layout.allDay.map((event) => event.id)).toEqual(["d"]);
  });

  test("an invalid date or an end before the start is refused", () => {
    expect(layoutCalendar(events, "not-a-date", "day").ok).toBe(false);
    const invalid = layoutCalendar([{ id: "x", title: "x", start: "2026-03-10T10:00:00", end: "2026-03-10T09:00:00" }], "2026-03-10", "day");
    expect(invalid.ok).toBe(false);
  });
});

describe("<viz-calendar>", () => {
  test("switches views, keeps all-day events on top and splits overlaps", async () => {
    const element = create();
    document.body.append(element);
    element.date = "2026-03-10";
    element.events = events;
    element.view = "week";
    await nextTask();

    expect(element.ready).toBe(true);
    expect(element.getAttribute("data-viz-view")).toBe("week");
    expect(element.shadowRoot?.querySelector("[data-viz-allday]")?.textContent ?? "").toContain("Holiday");

    const standup = element.shadowRoot?.querySelector('[data-event-id="a"]');
    const review = element.shadowRoot?.querySelector('[data-event-id="b"]');
    expect(standup?.getAttribute("data-columns")).toBe("2");
    expect(standup?.getAttribute("data-column")).not.toBe(review?.getAttribute("data-column"));

    element.view = "month";
    await nextTask();
    expect(element.shadowRoot?.querySelectorAll("[data-viz-day]").length).toBe(42);
  });

  test("a month chip flows inside its cell instead of the timed layout", async () => {
    const element = create();
    document.body.append(element);
    element.date = "2026-03-10";
    element.events = events;
    element.view = "month";
    await nextTask();
    const chip = element.shadowRoot?.querySelector<HTMLButtonElement>('[data-viz-month] [data-event-id="a"]');
    if (chip === null || chip === undefined) throw new Error("missing month chip");
    expect(getComputedStyle(chip).position).not.toBe("absolute");
  });

  test("a month chip marks the selected event as pressed", async () => {
    const element = create();
    document.body.append(element);
    element.date = "2026-03-10";
    element.events = events;
    element.view = "month";
    await nextTask();
    element.shadowRoot?.querySelector<HTMLButtonElement>('[data-viz-month] [data-event-id="a"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    expect(element.shadowRoot?.querySelector('[data-viz-month] [data-event-id="a"]')?.getAttribute("aria-pressed")).toBe("true");
  });

  test("a selected month chip shows a visible outline", async () => {
    const element = create();
    document.body.append(element);
    element.date = "2026-03-10";
    element.events = events;
    element.view = "month";
    await nextTask();
    element.shadowRoot?.querySelector<HTMLButtonElement>('[data-viz-month] [data-event-id="a"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    const chip = element.shadowRoot?.querySelector<HTMLButtonElement>('[data-viz-month] [data-event-id="a"]');
    if (chip === null || chip === undefined) throw new Error("missing month chip");
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(getComputedStyle(chip).outlineStyle).toBe("solid");
  });

  test("arrow keys move the focused date and dispatch viz-state-change", async () => {
    const element = create();
    document.body.append(element);
    element.date = "2026-03-10";
    element.view = "day";
    element.events = events;
    await nextTask();

    const eventsSeen: string[] = [];
    element.addEventListener("viz-state-change", (event) => { eventsSeen.push(event.type); });
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await nextTask();

    expect(element.getAttribute("data-viz-date")).toBe("2026-03-11");
    expect(eventsSeen).toEqual(["viz-state-change"]);

    element.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await nextTask();
    expect(element.getAttribute("data-viz-date")).toBe("2026-03-18");
  });

  test("selecting an event keeps focus on the rebuilt block", async () => {
    const element = create();
    document.body.append(element);
    element.date = "2026-03-10";
    element.view = "week";
    element.events = events;
    await nextTask();
    const block = element.shadowRoot?.querySelector<HTMLButtonElement>('[data-event-id="a"]');
    block?.focus();
    block?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    expect(element.shadowRoot?.activeElement?.getAttribute("data-event-id")).toBe("a");
  });

  test("arrow keys keep focus inside the calendar for consecutive presses", async () => {
    const element = create();
    document.body.append(element);
    element.date = "2026-03-10";
    element.view = "day";
    element.events = events;
    await nextTask();

    const block = element.shadowRoot?.querySelector<HTMLButtonElement>('[data-event-id="a"]');
    block?.focus();
    block?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextTask();
    expect(element.shadowRoot?.activeElement?.getAttribute("data-event-id")).toBe("a");

    const press = (key: string): void => {
      element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    };
    press("ArrowRight");
    await nextTask();
    expect(element.getAttribute("data-viz-date")).toBe("2026-03-11");
    expect(element.matches(":focus")).toBe(true);

    press("ArrowRight");
    await nextTask();
    expect(element.getAttribute("data-viz-date")).toBe("2026-03-12");
    expect(element.matches(":focus")).toBe(true);
  });

  test("malformed events report viz-error instead of throwing", async () => {
    const element = create();
    document.body.append(element);
    const seen: string[] = [];
    element.addEventListener("viz-error", (event) => { seen.push(event.type); });
    element.events = null;
    await nextTask();
    expect(seen).toEqual(["viz-error"]);
    // SAFETY: the widget must reject an event object that lacks id, title and start at runtime.
    element.events = [{} as (typeof events)[number]];
    await nextTask();
    expect(seen).toEqual(["viz-error", "viz-error"]);
    expect(element.ready).toBe(false);
  });

  test("an end before the start renders an alert and dispatches viz-error", async () => {
    const element = create();
    document.body.append(element);
    const eventsSeen: string[] = [];
    element.addEventListener("viz-error", (event) => { eventsSeen.push(event.type); });
    element.date = "2026-03-10";
    element.events = [{ id: "bad", title: "bad", start: "2026-03-10T10:00:00", end: "2026-03-10T09:00:00" }];
    await nextTask();

    expect(element.ready).toBe(false);
    expect(eventsSeen).toEqual(["viz-error"]);
    expect(element.shadowRoot?.querySelector("[role='alert']")?.textContent ?? "").toContain("bad");
  });
});
