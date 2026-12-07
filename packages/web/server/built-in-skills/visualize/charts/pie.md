# Pie

Pie charts show parts of one whole. Use them for a single composition with a small number of slices; use a bar chart when the values need precise comparison.

## Bindings

- `label`: slice name column.
- `value`: numeric column; each value must be a number, not `null`.
- `donut`: renders a ring.
- `sort`: `none` (default), `asc` or `desc`.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"pie","title":"Traffic by browser","label":"browser","value":"share","donut":true,"sort":"desc","valueFormat":{"style":"percent","decimals":1},"data":{"rows":[{"browser":"Chrome","share":0.61},{"browser":"Safari","share":0.19},{"browser":"Other","share":0.2}]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- A `null` value is refused: a slice with no measurement is not a slice at zero.
- Values are charted as given; if they are percentages as fractions, use `"style":"percent"` so `0.61` prints as `61.0%`.
- Keep the pie to a handful of slices. Merge the long tail into an "Other" row before writing the config.
