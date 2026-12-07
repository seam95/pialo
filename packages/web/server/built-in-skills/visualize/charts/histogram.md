# Histogram

A histogram bins one numeric column and draws the counts. Use it to show the shape of a distribution, not to compare named categories.

## Bindings

- `value`: numeric column; `null` samples are skipped.
- `bins`: integer from 1 to 100, default 20.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"histogram","title":"Request duration","value":"ms","bins":12,"valueFormat":{"style":"duration","unit":"ms"},"data":{"columns":["ms"],"rows":[[12],[18],[21],[24],[31],[35],[42],[48],[55],[61],[78],[120]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- All samples equal produce a single populated bin; an empty column draws an empty chart.
- Bins are computed over `[min, max]`; a heavy outlier stretches the first bins. Filter or summarize outliers before writing the data.
- The bin labels show the range edges through `valueFormat`.
