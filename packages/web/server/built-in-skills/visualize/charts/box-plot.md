# Box plot

A box plot summarizes a numeric distribution per group. Use it when the median and spread matter more than individual points.

## Bindings

- `x`: group column.
- `value`: numeric sample column; `null` samples are skipped.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"box-plot","title":"Latency by region","x":"region","value":"ms","valueFormat":{"style":"duration","unit":"ms"},"data":{"columns":["region","ms"],"rows":[["eu",42],["eu",55],["eu",61],["eu",120],["us",70],["us",85],["us",95],["us",180]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- The five-number summary is computed from the rows of each group; at least one numeric sample per group is required.
- With fewer than four samples the quartiles collapse toward the median; say so in the prose or use a bar chart instead.
- Extremes are not marked as separate outliers; the whisker is the group minimum and maximum.
