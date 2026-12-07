# Area

Area charts fill the region under a line. Use them for volume over time and for stacked composition.

## Bindings

- `x`: category column.
- `y`: one column or a list.
- `stacked`: sums the series within each category.
- `uncertainty`: optional `{ "lower": "low", "upper": "high" }` range band.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"area","title":"Requests by region","x":"week","y":["eu","us"],"stacked":true,"data":{"columns":["week","eu","us"],"rows":[["W1",120,180],["W2",150,210],["W3",null,240]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- A stacked area with a `null` row keeps the gap in that series; the stack restarts from the remaining values for that category.
- Use `stacked` only when the sum is meaningful. For independent measures, leave it off.
- The uncertainty band is drawn under the series and is not added to the legend.
