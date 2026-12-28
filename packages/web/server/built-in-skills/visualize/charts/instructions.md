# Standard charts

Use `@pialo/viz/charts` when the answer is a standard chart. The module renders through a `<viz-chart>` element and accepts a JSON config; it never loads a chart library at runtime beyond the versioned asset the host already provides.

## Shape

One chart is one JSON object inside a JSON script. The element reads the script and validates it before drawing. The host loads `@pialo/viz/charts` itself as soon as the fragment has a `<viz-chart>` element, so no import is needed; import the module only when a script calls `mountChart`:

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"line","x":"month","y":"p50","data":{"columns":["month","p50"],"rows":[["Jan",120],["Feb",140],["Mar",null],["Apr",160]]}}</script>
  </viz-chart>
</div>
```

The `type` field selects the family; `data` holds the rows; the family's binding names (`x`, `y`, `label`, `value`, `source`, `target`) point at columns in `data`. Every binding must exist in the columns or the element shows an inline error and dispatches `viz-error`.

## Families

| `type` | Use for | Required bindings |
| --- | --- | --- |
| `line` | Change over ordered categories or time | `x`, `y` |
| `area` | Volume over time, stacked composition | `x`, `y` |
| `bar` | Comparison across categories | `x`, `y` |
| `pie` | Parts of one whole | `label`, `value` |
| `histogram` | Distribution of one numeric column | `value` |
| `waterfall` | Contribution of steps to a total | `x`, `value` |
| `heatmap` | Two categories plus intensity | `x`, `y`, `value` |
| `scatter` | Correlation between two numbers | `x`, `y` |
| `funnel` | Stage-to-stage drop-off | `label`, `value` |
| `box-plot` | Distribution per group | `x`, `value` |
| `sparkline` | A tiny trend beside prose | `x`, `y` |
| `ranking` | Sorted top-N with labels | `label`, `value` |
| `sankey` | Flow between nodes | `source`, `target`, `value` |

Read the family guide before writing its config: `line.md`, `area.md`, `bar.md`, `pie.md`, `histogram.md`, `waterfall.md`, `heatmap.md`, `scatter.md`, `funnel.md`, `box-plot.md`, `sparkline.md`, `ranking.md`, `sankey.md`.

## Shared references

- `cartesian-inputs.md`: object rows versus `columns + rows`, `null` gaps, grouping, limits.
- `controls.md`: height, colors, `valueFormat`, `tooltipFields`, stacking, sorting.
- `annotations.md`: reference lines and bands, annotations, uncertainty.
- `composition.md`: two or three charts side by side.

## Custom charts in online mode

For mixed series or polar plots, put a canvas in a parent with a fixed height and use Chart.js. For custom SVG scales or spatial layouts, use D3. The host recognizes inline `new Chart(` and `d3.` calls and loads the missing libraries before the fragment runs. Keep the data in the fragment. In offline mode use a bundled chart or draw with SVG or Canvas directly.

```html
<div style="height:220px;position:relative"><canvas id="mix" aria-label="Orders and capacity" role="img"></canvas></div>
<p id="numbers">Orders: 12, 17, 15. Capacity: 16 per day.</p>
<script>
  if (window.Chart) {
    const series = getComputedStyle(document.documentElement);
    Chart.defaults.color = series.getPropertyValue('--foreground');
    Chart.defaults.borderColor = series.getPropertyValue('--border');
    new Chart(document.getElementById('mix'), {
      type: 'bar',
      data: { labels: ['Mon', 'Tue', 'Wed'], datasets: [
        { label: 'Capacity', type: 'line', data: [16, 16, 16], borderColor: series.getPropertyValue('--viz-series-2') },
        { label: 'Orders', data: [12, 17, 15], backgroundColor: series.getPropertyValue('--viz-series-1') }
      ] },
      options: { maintainAspectRatio: false, animation: false }
    });
    document.getElementById('numbers').hidden = true;
  }
</script>
```

For a custom SVG timeline, map values to pixels with `d3.scaleLinear().domain([0, 60]).range([8, width - 8])`. Recompute the range when the view resizes. Keep a readable initial state if the library fails to load.

## Rules

- **One chart per JSON script.** Two charts mean two `<viz-chart>` elements.
- **At most 2,000 rows per chart.** The fragment limit is 1 MB; aggregate before writing.
- **`null` is a gap, `0` is a measurement.** Never replace a missing observation with `0`.
- **Colors come from the theme.** Defaults use `--viz-series-1..6`; only pass `colors` when the data carries its own stable mapping.
- **Validate after writing.** Run the check command from `SKILL.md`; it parses every `data-viz-chart` payload and reports the exact field.
