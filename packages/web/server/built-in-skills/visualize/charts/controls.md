# Chart controls

These fields change presentation without changing the data.

## Height

`height` is an integer between 120 and 800 pixels; the default is 280. The element owns the height, so do not set a conflicting inline height on `<viz-chart>`.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"bar","height":360,"x":"route","y":"p99","data":{"columns":["route","p99"],"rows":[["/a",120],["/b",80],["/c",240]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Colors

Defaults are the six theme series colors. A config may carry 1 to 40 explicit colors; each is a hex value or a theme variable:

`"colors":["var(--viz-series-1)","#0ea5e9"]`

Use explicit colors only for a stable category-to-color mapping. A fixed hex breaks dark mode unless it is a neutral that works on both surfaces.

## Value format

`valueFormat` controls tooltip and axis labels:

```json
{"style":"duration","unit":"ms","decimals":1,"min":0,"max":60000}
```

Styles: `number`, `percent`, `currency`, `bytes`, `duration`. `percent` treats `1` as 100%, `bytes` scales through B/KB/MB/GB/TB, and `duration` reads `unit: "ms"` as milliseconds and prints seconds above 1,000; `unit: "s"` keeps seconds. `compact` uses compact notation for `number` style. `decimals` is 0 to 6. `min` and `max` clamp the displayed value; both must be finite and `min` must not exceed `max`. `currency` requires a three-letter uppercase code such as `"USD"`.

## Raw tooltip fields

`tooltipFields` adds extra columns to the tooltip as raw values, beside the formatted series value. It is the place for numerators, denominators or sample sizes:

`"tooltipFields":["requests","errors"]`

At most 8 fields; each must be a column.

## Layout switches

- `stacked`: `area` and `bar`; sums series within a category. `line` refuses it; use `area`.
- `horizontal`: `bar`; swaps the category and value axes.
- `valueLabels`: `bar`; shows the value on each bar by default, `false` hides it.
- `totalLabel`: `waterfall`; names the ending total bar the chart adds when the data has no `total` row.
- `donut`: `pie`; renders a ring instead of a filled circle.
- `sort`: `pie`, `funnel`, `ranking`; `none`, `asc` or `desc`.
- `bins`: `histogram`; 1 to 100, default 20.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"bar","horizontal":true,"x":"route","y":"p99","data":{"columns":["route","p99"],"rows":[["/a",120],["/b",80],["/c",240]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

`title` and `subtitle` render above the plot; the frame header uses the reference title, not this one.

## Accessibility

Keep the chart title short and descriptive. The element exposes it as the accessible name; a chart without a title falls back to the family name. Do not rely on color alone to distinguish series: name them and keep the legend visible when there are several.
