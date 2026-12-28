---
name: visualize
description: Build an interactive visualization (chart, diagram, dashboard, UI prototype, map, simulation) as a local HTML fragment file and reference it from the reply. Use when a picture answers the question better than prose or a Markdown table, or when the user asks to see, draw, prototype or chart something.
---

# Visualize

A visualization is one HTML fragment file plus one reference block in the reply. The app renders it in a sandboxed frame that supplies the CSP, the theme and a small shell runtime.

## Steps

1. **Pick the output.** A standard chart for numbers, a developer widget for profiles, requests, stacks or schedules, a technical illustration for structure and flow, a prototype for UI, a simulation when the user should change inputs. Read the matching guide before drawing: `charts/instructions.md`, `widgets/flamechart.md`, `technical-illustrations.md`, `mockups.md`, `maps.md`.

2. **Write one fragment** into this session's directory, for example `latency.html`. Use the normal file tools; on a later turn edit that file instead of writing it again. The directory is flat and never changes for the session.

3. **Keep it a fragment.** Body markup only. The frame rejects `<!doctype>`, `<html>`, `<head>` and `<body>`. Inline the styles and application logic. Plain HTML, inline SVG, `<canvas>` and Tailwind utility classes all work.

4. **Use the theme and keep the view unframed.** `var(--viz-series-1)` through `var(--viz-series-6)` for series colors, `currentColor` for text and borders. Fixed colors break dark mode. The card root carries no background, border, shadow, gradient or glow, no card sits inside a card, one view does one job, and a fragment stays near 40 KB.

5. **Use what the shell already styles** instead of writing your own. Bare `button`, `input`, `select`, `textarea`, `table`, `hr`, `fieldset`, `legend` and `summary` elements follow the theme without a class, and a bare `table` is wrapped in a horizontal scroll container. For more than the default look use the shell components: `.tr-box`, `.tr-button` (`data-variant="outline"` or `"destructive"`), `.tr-input`, `.tr-switch`, `.tr-segmented`, `.tr-badge` (`data-tone`), `.tr-bar`, `.tr-table`. Interactions ship with the shell runtime: `[data-tooltip="text"]` for tooltips, `.nav[role="tablist"]` with `[role="tab"]` buttons for tabs, `.viz-carousel` with `[data-variant]` children for variants, `[data-lucide="name"]` for icons. Only these twelve icons ship: `check`, `chevron-down`, `chevron-left`, `chevron-right`, `circle-alert`, `copy`, `external-link`, `info`, `minus`, `plus`, `search`, `x`. Any other name renders nothing.

6. **Keep widget state in the frame.** Read `window.pialo.widgetState` for the state the host restored. Listen for `pialo:set_globals` only to learn that the host applied a new state (another window, a replay, a theme change), then re-read `window.pialo.widgetState`. Do not write state back from inside that listener, or the frame and the host keep echoing each other. When a filter, tab or selection changes, call `window.pialo.setWidgetState({ modelContent, privateContent })`: `modelContent` is the part the assistant should see on the next turn, `privateContent` stays in the frame. The promise resolves only after the host saved it; a rejection means the frame is read-only or the write failed. A frame holds at most 16 KiB.

   Call `window.pialo.sendFollowUpMessage({ prompt, title, context })` from a click or key handler when the user should ask the assistant about this view. `prompt` is limited to 4000 characters, `title` to 250 and `context` (JSON reference data) to 16 KiB. The host asks the user to confirm before sending; the promise resolves `false` when the frame is read-only or the user declined. Without a user gesture the call rejects with an error instead of resolving. Never call it without a user gesture.

   In a downloaded standalone page (`window.pialo.standalone === true`) there is no host: `setWidgetState` keeps the state in memory and still resolves `true`, so a refresh loses it, and `sendFollowUpMessage` resolves `false` without asking anyone. Both calls keep their usual signature, so the same fragment works in the app and in the file.

7. **Follow this turn's network policy.** Keep data inline in both modes. The frame blocks remote `fetch`, XHR, sockets and form posts. Use absolute paths for local images in the session or project directory so the host can inline them.

   - `PIALO_VISUALIZE_OFFLINE_ONLY=1` or `PIALO_VISUALIZE_OFFLINE_ONLY=true` forces offline mode for both validation and export, even when online access is otherwise enabled.
   - In offline mode use only inline assets, local images and bundled modules. External scripts and automatic CDN loading are blocked. If the policy is unclear, choose a self-contained view.
   - In online mode use HTTPS script sources only on `esm.sh`, `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `unpkg.com`, `fonts.googleapis.com`, `fonts.gstatic.com` or `fonts.bunny.net`. Leave credentials and referrer handling to the host.
   - For online cards, the host detects `new Chart(` and `d3.` in inline code and can load missing Chart.js or D3 scripts before the fragment runs. If a specific version matters, place its pinned script before the code that uses it. Check for the global and leave a readable fallback if loading fails.

8. **Check the file.** In offline mode append `--offline-only` to every `--check` command, including checks with `--chart-state`.
   ```bash
   node <skill-dir>/scripts/check-viz.mjs --check <session-dir>/latency.html
   ```
   Fix every error and run it again. For a chart whose config comes from an external state file, pass it too:
   ```bash
   node <skill-dir>/scripts/check-viz.mjs --check <session-dir>/latency.html --chart-state <session-dir>/chart-state.json
   ```
   The check rejects a document wrapper, the size limit, unparsable scripts, `fetch`, symlinks, malformed chart payloads and unknown `@pialo/viz/*` imports. In a fresh checkout, run `bun run build:contracts` once before the first chart check; the packaged app already carries the validator. It does not judge the design; check that yourself against step 9.

9. **Check the view before replying:** the fragment renders with no console errors, nothing overflows horizontally at 360 px wide, every interaction works with the keyboard, and the numbers match the data you were given.

10. **Reference it** at the top level right after the sentence that introduces it, before the explanation that follows. The frame starts rendering as soon as the block is complete, so a block left to the end of the reply waits for the whole turn. Never put it inside a list, a quote or another code block:

   ````markdown
   ```pialo-visualize
   {"path":"/absolute/path/to/latency.html","title":"P99 latency","mode":"wide"}
   ```
   ````

   `path` is absolute. `title` is optional and names the frame in the hover toolbar and the fullscreen dialog. `mode` is `"regular"` (default) or `"wide"`, which widens the frame on desktop for timelines, dashboards and side-by-side comparisons; mobile and the `/btw` panel keep the column width.

## What the shell styles for you

Bare `button`, `input`, `select`, `textarea`, `table`, `hr`, `fieldset`, `legend` and `summary` elements already follow the theme. For more than the default look use the shell components:

| Element | Class |
| --- | --- |
| Grouped surface | `.tr-box`; a `.tr-box` inside another steps one tone deeper |
| Button | `.tr-button`; `data-variant="outline"` for secondary, `"destructive"` for a dangerous action |
| Text field | `.tr-input` on `input`, `textarea` or `select` |
| Toggle | `.tr-switch` on a checkbox |
| Choice of one | `.tr-segmented` with `aria-pressed` buttons |
| Selectable cards | `.tr-options` with `.tr-option` buttons and `aria-pressed` |
| Status pill | `.tr-badge`, optional `data-tone="success"`, `warning`, `error` or `info` |
| Progress bar | `.tr-bar` with `style="--value:62%;--color:var(--viz-series-1)"` |
| Table wrapper | `.tr-table`; a bare `table` gets the wrapper on its own |
| Text helpers | `.tr-muted` for secondary text, `.tr-num` for tabular figures |

## Standard charts

Put one JSON config inside each `<viz-chart>`. The host loads `@pialo/viz/charts` as soon as the fragment has a `<viz-chart>` element, so no import is needed; import the module yourself only when a script calls `mountChart`:

```html
<viz-chart>
  <script type="application/json" data-viz-chart>{"type":"bar","x":"route","y":"p99","data":{"columns":["route","p99"],"rows":[["/a",120],["/b",80]]}}</script>
</viz-chart>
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

In offline mode append `--offline-only` to the `--export` command.

```bash
node <skill-dir>/scripts/check-viz.mjs --export <session-dir>/latency.html <session-dir>/latency.standalone.html
```

Offer an export only when asked. The standalone document includes the shell styles, Tailwind, the shell runtime, a standalone bridge and the bundled modules the view uses. Online export tries to inline allowed external scripts. If a script cannot be inlined, the export keeps its external reference and warns that it may need a connection. Tell the user about any remaining dependency. For a fully offline file, use only inline assets and bundled modules and test the result with networking disabled.
