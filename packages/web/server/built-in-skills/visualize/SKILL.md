---
name: visualize
description: Build an interactive visualization (chart, diagram, dashboard, UI prototype, map, simulation) as a local HTML fragment file and reference it from the reply. Use when a picture answers the question better than prose or a Markdown table, or when the user asks to see, draw, prototype or chart something.
---

# Visualize

A visualization is one HTML fragment file plus one reference block in the reply. The app renders it in a sandboxed frame that supplies the CSP, the theme and a small shell runtime.

## Steps

1. **Pick the output.** A standard chart for numbers, a developer widget for profiles, requests, stacks or schedules, a technical illustration for structure and flow, a prototype for UI, a simulation when the user should change inputs. Read the matching guide before drawing: `charts/instructions.md`, `widgets/flamechart.md`, `technical-illustrations.md`, `mockups.md`, `maps.md`.

2. **Write one fragment** into this session's directory, for example `latency.html`. Use the normal file tools; on a later turn edit that file instead of writing it again. The directory is flat and never changes for the session.

3. **Keep it a fragment.** Body markup only. The frame rejects `<!doctype>`, `<html>`, `<head>` and `<body>`. Inline the styles and scripts the view needs. Plain HTML, inline SVG, `<canvas>` and Tailwind utility classes all work.

4. **Use the theme.** `var(--viz-series-1)` through `var(--viz-series-6)` for series colors, `currentColor` for text and borders. Fixed colors break dark mode.

5. **Use the shell runtime** instead of writing your own: `[data-tooltip="text"]` for tooltips, `.nav[role="tablist"]` with `[role="tab"]` buttons for tabs, `.viz-carousel` with `[data-variant]` children for variants, `[data-lucide="name"]` for icons. Only these twelve icons ship: `check`, `chevron-down`, `chevron-left`, `chevron-right`, `circle-alert`, `copy`, `external-link`, `info`, `minus`, `plus`, `search`, `x`. Any other name renders nothing.

6. **Keep widget state in the frame.** Read `window.pialo.widgetState` for the state the host restored. Listen for `pialo:set_globals` only to learn that the host applied a new state (another window, a replay, a theme change), then re-read `window.pialo.widgetState`. Do not write state back from inside that listener, or the frame and the host keep echoing each other. When a filter, tab or selection changes, call `window.pialo.setWidgetState({ modelContent, privateContent })`: `modelContent` is the part the assistant should see on the next turn, `privateContent` stays in the frame. The promise resolves only after the host saved it; a rejection means the frame is read-only or the write failed. A frame holds at most 16 KiB.

   Call `window.pialo.sendFollowUpMessage({ prompt, title, context })` from a click or key handler when the user should ask the assistant about this view. `prompt` is limited to 4000 characters, `title` to 250 and `context` (JSON reference data) to 16 KiB. The host asks the user to confirm before sending; the promise resolves `false` when the frame is read-only or the user declined. Without a user gesture the call rejects with an error instead of resolving. Never call it without a user gesture.

   In a downloaded standalone page (`window.pialo.standalone === true`) there is no host: `setWidgetState` keeps the state in memory and still resolves `true`, so a refresh loses it, and `sendFollowUpMessage` resolves `false` without asking anyone. Both calls keep their usual signature, so the same fragment works in the app and in the file.

7. **Stay offline.** The frame blocks `fetch`, sockets and form posts. Keep data inline. Reference local images inside the session directory or the project directory by absolute path; the host inlines them and hides anything outside.

8. **Check the file:**
   ```bash
   node <skill-dir>/scripts/check-viz.mjs --check <session-dir>/latency.html
   ```
   Fix every error and run it again. For a chart whose config comes from an external state file, pass it too:
   ```bash
   node <skill-dir>/scripts/check-viz.mjs --check <session-dir>/latency.html --chart-state <session-dir>/chart-state.json
   ```
   The check rejects a document wrapper, the size limit, unparsable scripts, `fetch`, symlinks, malformed chart payloads and unknown `@pialo/viz/*` imports. In a fresh checkout, run `bun run build:contracts` once before the first chart check; the packaged app already carries the validator. It does not judge the design; check that yourself against step 9.

9. **Check the view before replying:** the fragment renders with no console errors, nothing overflows horizontally at 360 px wide, every interaction works with the keyboard, and the numbers match the data you were given.

10. **Reference it** as the last block of the reply, at the top level, never inside a list, a quote or another code block:

   ````markdown
   ```pialo-visualize
   {"path":"/absolute/path/to/latency.html","title":"P99 latency","mode":"wide"}
   ```
   ````

   `path` is absolute. `title` is optional and becomes the frame header. `mode` is `"regular"` (default) or `"wide"`, which widens the frame on desktop for timelines, dashboards and side-by-side comparisons; mobile and the `/btw` panel keep the column width.

## Standard charts

Import `@pialo/viz/charts` once and put one JSON config inside each `<viz-chart>`:

```html
<viz-chart>
  <script type="application/json" data-viz-chart>{"type":"bar","x":"route","y":"p99","data":{"columns":["route","p99"],"rows":[["/a",120],["/b",80]]}}</script>
</viz-chart>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

Read `charts/instructions.md` first: it covers the config shape, the 13 families and the limits. Then read only the family you use:

| Family | Guide | Family | Guide |
| --- | --- | --- | --- |
| Line | `charts/line.md` | Waterfall | `charts/waterfall.md` |
| Area | `charts/area.md` | Heatmap | `charts/heatmap.md` |
| Bar | `charts/bar.md` | Scatter | `charts/scatter.md` |
| Pie | `charts/pie.md` | Funnel | `charts/funnel.md` |
| Histogram | `charts/histogram.md` | Box plot | `charts/box-plot.md` |
| Sparkline | `charts/sparkline.md` | Ranking | `charts/ranking.md` |
| Sankey | `charts/sankey.md` | | |

Shared references, read only when the view needs them:

- `charts/cartesian-inputs.md`: object rows versus `columns + rows`, `null` gaps, grouping, limits.
- `charts/controls.md`: height, colors, `valueFormat`, `tooltipFields`, stacking, sorting.
- `charts/annotations.md`: reference lines and bands, annotations, uncertainty.
- `charts/composition.md`: two or three charts side by side.

Chart rules:

- One chart per JSON script; two charts mean two `<viz-chart>` elements.
- At most 2,000 rows per chart and one `null` gap convention: `null` is missing, `0` is measured zero.
- Validate the config: run the check command; it reports the exact field such as `config.data.rows[1]` or `config.y[0]`.

## Developer widgets

Import the widget module, then set its properties from a module script. The element registers itself and upgrades in place.

### Flame chart

```html
<viz-flame-chart id="flame" style="height:420px"></viz-flame-chart>
<script type="module">
  import '@pialo/viz/widgets/flame-chart';
  const chart = document.querySelector('#flame');
  chart.frames = [{ id: 'main', name: 'main' }, { id: 'parse', name: 'parse' }];
  chart.samples = [{ stack: ['main', 'parse'], durationMs: 12 }, { stack: [], durationMs: 4 }];
</script>
```

Read `widgets/flamechart.md`. Limits: 20,000 frames, 20,000 samples, 128 frames per stack, 100,000 stack entries. `viewState` restores zoom, search and selection; `viz-state-change` and `viz-error` are the events.

### Request waterfall

```html
<viz-waterfall id="waterfall" style="height:360px"></viz-waterfall>
<script type="module">
  import '@pialo/viz/widgets/waterfall';
  const waterfall = document.querySelector('#waterfall');
  waterfall.spans = [{ id: 'doc', name: 'document', type: 'document', startMs: 0, durationMs: 120 }];
</script>
```

Read `widgets/waterfall.md`. Set `phases` for DNS/TLS/TTFB/Download segments and `parentId` for the critical path.

### Stack trace

```html
<viz-stack-trace id="trace"></viz-stack-trace>
<script type="module">
  import '@pialo/viz/widgets/stack-trace';
  const trace = document.querySelector('#trace');
  trace.error = { name: 'TypeError', message: 'Cannot read properties of undefined' };
  trace.frames = [{ name: 'render', file: '/app/src/render.ts', line: 42 }];
</script>
```

Read `widgets/stacktrace.md`. Consecutive `vendor: true` frames collapse by default; provide `context.lines` to make a frame expandable.

### Calendar

```html
<viz-calendar id="calendar" style="height:420px"></viz-calendar>
<script type="module">
  import '@pialo/viz/widgets/calendar';
  const calendar = document.querySelector('#calendar');
  calendar.date = '2026-03-10';
  calendar.view = 'week';
  calendar.events = [{ id: 'standup', title: 'Standup', start: '2026-03-10T09:00:00', end: '2026-03-10T09:30:00' }];
</script>
```

Read `widgets/calendar.md`. `view` is `day`, `week` or `month`; arrow keys move the focused date and dispatch `viz-state-change`.

Only the modules `@pialo/viz/charts`, `@pialo/viz/widgets/flame-chart`, `@pialo/viz/widgets/waterfall`, `@pialo/viz/widgets/stack-trace`, `@pialo/viz/widgets/calendar` and `@pialo/viz/tweak` exist. An unknown module fails the check.

## Rules

- **One view per file**, one reference per view. Two references to the same file share one snapshot; a second view means a second file.
- **The snapshot is immutable.** The turn end saves the file; a later edit to the same file never changes an earlier reply, so write a new file when the meaning changes.
- **Reference the file you validated.** A reference to a missing file shows a small "missing" card instead of the view.
- **Do not paste the fragment into the reply.** The reply carries the reference block only; a fenced copy is shown as source code.
- **Accessibility:** semantic elements, `aria-label` on icon-only controls, visible focus, 44 px touch targets, and `prefers-reduced-motion` for animation.
- **Size:** a fragment is limited to 1 MB. Inline data beyond that belongs in a summary or an aggregation, not the file.

## Export

```bash
node <skill-dir>/scripts/check-viz.mjs --export <session-dir>/latency.html <session-dir>/latency.standalone.html
```

The exported file is a standalone document with the shell stylesheet, the Tailwind runtime, the shell runtime, the host bridge and the `@pialo/viz/*` modules the fragment imports inlined as `data:` URLs. It works without the service and without a network. Offer it only when asked.
