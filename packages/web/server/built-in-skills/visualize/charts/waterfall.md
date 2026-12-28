# Waterfall

A waterfall shows how sequential steps add up to a running total. Use it for cost breakdowns, cache gains or a request budget.

## Bindings

- `x`: step name column.
- `value`: numeric delta column.
- `kind`: optional column with `"delta"` or `"total"`. A `total` row resets the running value; `delta` rows add to it. A missing `kind` column treats every row as a delta.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"waterfall","title":"Latency budget","x":"step","value":"delta","kind":"kind","valueFormat":{"style":"duration","unit":"ms"},"data":{"columns":["step","delta","kind"],"rows":[["start",120,"total"],["cache",-25,"delta"],["database",80,"delta"],["render",15,"delta"]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- A delta may be negative; the bar is drawn below the running value and colored as a decrease.
- A step may cross zero: its bar spans from the value before the step to the value after it. Bar labels show a delta with a `+` or `-` sign and a `total` row without one.
- Without a `total` row the chart appends an ending total bar on its own, labelled with `totalLabel` (default `Total`). Add a `total` row only when the running value should reset mid-chart.
- `null` deltas are refused: a step with no contribution is omitted, not treated as zero.
