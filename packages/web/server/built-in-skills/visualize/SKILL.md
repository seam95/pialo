---
name: visualize
description: Use for what-if calculations, comparing processes or stages, and explaining how parts connect or move, even without an explicit request for a visual. Also use for charts, diagrams, dashboards, UI prototypes, maps and simulations. Build a local HTML fragment and reference it in the reply. Keep simple fixed answers in text.
---

# Visualize

A visualization is one HTML fragment file plus one reference block in the reply. The app renders it in a sandboxed frame that supplies the CSP, the theme and a small shell runtime.

## When to make a card

For a single fixed result, a definition or a small lookup, answer in text or a Markdown table unless the user asks for a visual. For example, give the cost of 4 seats at $8 each in one line. If the user is choosing a seat count, let them change it and see the total.

When the question depends on a variable, a path or a sequence, include the smallest useful interaction without waiting for the user to ask. Show the answer for the starting case before the first click. Use the user's values and units, and label any assumptions.

| What the user wants to learn | What to build | Read first |
| --- | --- | --- |
| How an input changes a result | A labeled slider or preset that recalculates the result in place | [interactive.md](interactive.md) |
| Where two processes differ or what changes between steps | A switch between cases or steps with a common scale and a visible consequence | [interactive.md](interactive.md) |
| How parts connect, why a mechanism works or which path is active | An inline SVG with a choice that reveals the relevant part or route | [technical-illustrations.md](technical-illustrations.md) |
| How timing, speed or order affects the outcome | A paused comparison the reader can play, inspect and reset | [motion.md](motion.md) |

For a fixed dataset, use `charts/instructions.md` or the matching developer widget guide for profiles, requests, stacks or schedules. For UI prototypes read `mockups.md`. For geography read `maps.md`.

## Steps

1. **Choose the initial view and the question each control answers.** Keep a static view when interaction would only decorate it.

2. **Write one fragment** into this session's directory, for example `latency.html`. Use the normal file tools. Edit the same file on later turns for revisions to that view. The directory is flat and stays the same for the session.

3. **Keep it a fragment.** Use body markup only. The frame rejects `<!doctype>`, `<html>`, `<head>`, `<body>`, `<meta>` and `<base>`. Plain HTML, inline SVG, `<canvas>` and Tailwind utilities work. Put the script after its markup. Use `<script type="module">` for imports. A classic script can run before the shell's module, so bind to the controls you wrote.

4. **Use the theme and keep the view unframed.** `var(--viz-series-1)` through `var(--viz-series-6)` for series colors, `currentColor` for text and borders. Fixed colors break dark mode. The card root carries no background, border, shadow, gradient or glow, no card sits inside a card, one view does one job, and a fragment stays near 40 KB.

5. **Use native controls and the shell styles.** Group inputs in `.viz-controls` and related results in `.viz-grid`. Each `.stat` has a `span` label followed by a `strong` value. The shell automatically styles native `select` and `input[type="range"]`. Read their values and handle their events directly. See `interactive.md` for a working calculator.

6. **Save choices the user will need again.** Read `window.pialo.widgetState` on startup and again on `pialo:set_globals`. That event can announce a restore, a theme change, a local write or a rollback. Only render in that listener. Save committed user changes with `window.pialo.setWidgetState({ modelContent, privateContent })`. The host stores both fields. Changed `modelContent` can reach the assistant on the next turn. Use `privateContent` for UI details the assistant should not receive. Use `null` for unused fields and keep the entire JSON payload within 16 KiB. Handle rejection on read-only frames or failed writes.

   For a follow-up question, call `window.pialo.sendFollowUpMessage({ prompt, title, context })` from a click or key handler. The call rejects without a user gesture. Limit `prompt` to 4000 characters, `title` to 250 and JSON `context` to 16 KiB. The host asks for confirmation and resolves `false` if the user declines or the frame is read-only.

   In a standalone export, `window.pialo.standalone === true`. Valid `setWidgetState` calls resolve `true` and keep state in memory until refresh. `sendFollowUpMessage` resolves `false`.

7. **Follow this turn's network policy.** Keep data inline in both modes. The frame blocks remote `fetch`, XHR, sockets and form posts. Use absolute paths for local images in the session or project directory so the host can inline them.

   - `PIALO_VISUALIZE_OFFLINE_ONLY=1` or `PIALO_VISUALIZE_OFFLINE_ONLY=true` forces offline mode for both validation and export, even when online access is otherwise enabled.
   - In offline mode use only inline assets, local images and bundled modules. External scripts and automatic CDN loading are blocked. If the policy is unclear, choose a self-contained view.
   - In online mode use HTTPS script sources only on `esm.sh`, `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `unpkg.com`, `fonts.googleapis.com`, `fonts.gstatic.com` or `fonts.bunny.net`. Leave credentials and referrer handling to the host.
   - For online cards, the host detects `new Chart(` and `d3.` in inline code and can load missing Chart.js or D3 scripts before the fragment runs. If a specific version matters, place its pinned script before the code that uses it. Check for the global and leave a readable fallback if loading fails.

8. **Check the file.** In offline mode append `--offline-only` to every `--check` command, including checks with `--chart-state`.
   ```bash
   node <skill-dir>/scripts/check-viz.mjs --check <session-dir>/latency.html
   ```
   Fix every error and run it again. For a chart whose config comes from an external state file, pass it too.
   ```bash
   node <skill-dir>/scripts/check-viz.mjs --check <session-dir>/latency.html --chart-state <session-dir>/chart-state.json
   ```
   The check catches document wrappers, oversized files, script syntax errors, `fetch` calls, symlinks, malformed chart payloads and unknown `@pialo/viz/*` imports. In a fresh checkout, run `bun run build:contracts` once before the first chart check. The packaged app already carries the validator.

9. **Check the view before replying.** Verify the starting result and one changed case against the data. Try the keyboard, reset and reduced motion where applicable. Check for console errors, clipped labels and horizontal overflow at 360 px. The file check does not run the interactions.

10. **Reference it** at the top level right after the sentence that introduces it, before the explanation that follows. The frame starts rendering as soon as the block is complete, so a block left to the end of the reply waits for the whole turn. Keep it outside lists, quotes and other code blocks.

   ````markdown
   ```pialo-visualize
   {"path":"/absolute/path/to/latency.html","title":"P99 latency","mode":"wide"}
   ```
   ````

   `path` is absolute. `title` is optional and names the frame in the hover toolbar and the fullscreen dialog. `mode` is `"regular"` (default) or `"wide"`, which widens the frame on desktop for timelines, dashboards and side-by-side comparisons; mobile and the `/btw` panel keep the column width.

## What the shell styles for you

Bare `button`, `input`, `select`, `textarea`, `table`, `hr`, `fieldset`, `legend` and `summary` elements already follow the theme.

| Element | Class |
| --- | --- |
| Tabs | `.tabs[role="tablist"]` or `.nav[role="tablist"]` with `button[role="tab"]` and `aria-controls` pointing to panel IDs. See `technical-illustrations.md` for a working example. |
| Variants | `.viz-carousel` with direct `[data-variant]` children |
| Extra detail | `[data-tooltip="text"]` on a focusable control. Keep essential information visible on touch screens. |
| Icons | `[data-lucide="name"]` supports `check`, `chevron-down`, `chevron-left`, `chevron-right`, `circle-alert`, `copy`, `external-link`, `info`, `minus`, `plus`, `search`, `x` |
| Grouped surface | `.tr-box` |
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

The bundled modules are `@pialo/viz/charts`, `@pialo/viz/widgets/flame-chart`, `@pialo/viz/widgets/waterfall`, `@pialo/viz/widgets/stack-trace`, `@pialo/viz/widgets/calendar` and `@pialo/viz/tweak`. Unknown `@pialo/viz/*` imports fail the check.

## Rules

- **One view per file**, one reference per view. Two references to the same file share one snapshot; a second view means a second file.
- **The snapshot is immutable.** The turn end saves the file; a later edit to the same file never changes an earlier reply, so write a new file when the meaning changes.
- **Reference the file you validated.** A missing file produces a "missing" card.
- **Keep the fragment out of the reply.** Include only the reference block. A fenced copy displays as source code.
- **Keep controls accessible.** Use semantic elements, `aria-label` on icon-only controls, visible focus, 44 px touch targets and `prefers-reduced-motion` for animation.
- **Stay under 1 MB per fragment.** Summarize or aggregate larger datasets.

## Export

In offline mode append `--offline-only` to the `--export` command.

```bash
node <skill-dir>/scripts/check-viz.mjs --export <session-dir>/latency.html <session-dir>/latency.standalone.html
```

Offer an export only when asked. The standalone document includes the shell styles, Tailwind, the shell runtime, a standalone bridge and the bundled modules the view uses. Online export tries to inline allowed external scripts. If a script cannot be inlined, the export keeps its external reference and warns that it may need a connection. Tell the user about any remaining dependency. For a fully offline file, use only inline assets and bundled modules and test the result with networking disabled.
