# Ranking

A ranking is a horizontal bar chart sorted by value. Use it for top-N lists where the label matters as much as the number.

## Bindings

- `label`: item name column.
- `value`: numeric column.
- `sort`: `desc` (default), `asc` or `none`.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"ranking","title":"Slowest routes","label":"route","value":"p99","valueFormat":{"style":"duration","unit":"ms"},"data":{"rows":[{"route":"/search","p99":480},{"route":"/orders","p99":320},{"route":"/home","p99":180},{"route":"/health","p99":12}]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- The value is printed at the end of each bar through `valueFormat`.
- Long labels are clipped by the chart width; shorten the label or raise `height` only when every row must stay readable.
- Zero values render as empty bars but keep their row; `null` is refused.
