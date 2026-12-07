# Scatter

A scatter shows the relationship between two numeric columns. Use it for correlation, outliers and clusters.

## Bindings

- `x`, `y`: numeric columns; `null` drops the point.
- `series`: optional grouping column; each value becomes its own color.
- `size`: optional non-negative numeric column; it scales the point diameter.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"scatter","title":"Payload size and duration","x":"sizeKb","y":"ms","series":"kind","size":"calls","data":{"columns":["sizeKb","ms","kind","calls"],"rows":[[12,40,"api",3],[48,90,"api",1],[8,25,"sql",12],[120,220,"sql",2]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- A point needs both coordinates; a row missing either one is not plotted.
- `size` is square-rooted into the point diameter and clamped between 4 and 28 pixels.
- Use a `valueFormat` when the axes share a unit; otherwise leave it off so the raw numbers stay readable.
