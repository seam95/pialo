# Bar

Bar charts compare categories. Use vertical bars by default and `horizontal: true` for long labels or a ranking-like read.

## Bindings

- `x`: category column.
- `y`: one column or a list.
- `series`: optional grouping column.
- `stacked`: sums series within a category.
- `horizontal`: swaps the axes.
- `valueLabels`: bars show their value above each bar (right of horizontal bars) by default; set `false` to hide them.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"bar","title":"Open issues","x":"team","y":["open","blocked"],"stacked":true,"data":{"columns":["team","open","blocked"],"rows":[["core",12,3],["web",18,2],["mobile",9,4]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- A zero value draws no visible bar but keeps its category and tooltip.
- Grouped bars need either several `y` columns or a `series` column, not both for the same measure.
- With many categories, sort the rows before writing the config; the renderer preserves input order.
