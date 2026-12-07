# Calendar

`<viz-calendar>` renders day, week and month views with overlapping events split into columns and all-day events in a top bar.

## Shape

Set `events`, `date` and `view` after importing the module. Dates are local `YYYY-MM-DD`; event times are ISO date-time strings without a time zone:

```html
<div class="tr-box p-4">
  <viz-calendar id="calendar" style="height:420px"></viz-calendar>
</div>
<script type="module">
  import '@pialo/viz/widgets/calendar';
  const calendar = document.querySelector('#calendar');
  calendar.date = '2026-03-10';
  calendar.view = 'week';
  calendar.events = [
    { id: 'standup', title: 'Standup', start: '2026-03-10T09:00:00', end: '2026-03-10T09:30:00' },
    { id: 'review', title: 'Review', start: '2026-03-10T09:15:00', end: '2026-03-10T10:00:00' },
    { id: 'holiday', title: 'Holiday', start: '2026-03-10', allDay: true }
  ];
</script>
```

## Views

- `day`: one column, 24-hour ruler.
- `week`: seven columns starting Monday.
- `month`: complete natural weeks covering the month, up to 42 days.

Overlapping timed events inside one day share a fixed set of columns so no two bars overlap. `allDay: true` events go to the top all-day bar and never into the timed area. Root view buttons switch the view; the label shows the focused date. `view` can also be set as the `view` attribute (`day`, `week` or `month`).

## Keyboard

The element takes focus. Left and right move the focused date by one day; up and down move by seven days. Every move dispatches `viz-state-change` with `{ date, view, focusedEventId }`; view switches and event selection dispatch the same event.

## Errors

An invalid date, an end before the start, a duplicate event id or an empty title renders an inline error and dispatches `viz-error`.
