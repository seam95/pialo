# Line

Line charts show a value over ordered categories or time. Bind `x` to the category column and `y` to one numeric column or a list of them.

## Bindings

- `x`: category column; values may be strings or numbers.
- `y`: one column name or up to several column names.
- `series`: optional grouping column; each value becomes its own line.
- `stacked`: not used by a plain line; use `area` for stacked areas.

`null` keeps a gap: the line breaks and does not connect across missing observations. `0` is a real point at zero.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"line","title":"P99 latency","x":"month","y":["p50","p99"],"valueFormat":{"style":"duration","unit":"ms"},"data":{"columns":["month","p50","p99"],"rows":[["Jan",120,190],["Feb",140,null],["Mar",130,220],["Apr",150,210]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- Duplicate `x` labels are allowed when there is one `y` column; each row keeps its value and the axis repeats the label.
- With `series`, keep one row per `x` per group; the renderer aligns groups on a shared category list.
- A category value may not be `null`; use an empty string only when the category is genuinely unnamed.
- Keep the number of series small enough for the legend; above about eight lines, split the view.
