# Annotations

Reference lines, bands and annotations add context to a cartesian chart. They map to ECharts `markLine`, `markArea` and `markPoint`.

## Reference lines

`referenceLines` takes up to 20 entries. `axis: "y"` needs a finite numeric `value`; `axis: "x"` needs a category value:

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"line","x":"month","y":"p99","referenceLines":[{"axis":"y","value":200,"label":"SLO"}],"data":{"columns":["month","p99"],"rows":[["Jan",120],["Feb",180],["Mar",230]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Reference bands

`referenceBands` shades a numeric range. Each entry has `axis`, `from`, `to` and an optional `label`; `from` must not exceed `to`. Both ends are numbers, so a band can only sit on a numeric coordinate: unlike `annotations`, it cannot name a category.

`"referenceBands":[{"axis":"y","from":100,"to":180,"label":"target"}]`

## Annotations

`annotations` places a labelled point at an `x`/`y` coordinate. At least one of `x` or `y` is required, and a point without a `y` sits on the category axis. A point that gives only `y` is accepted but not drawn:

`"annotations":[{"x":"Mar","y":230,"label":"deploy"}]`

## Uncertainty

`uncertainty` draws a range band for `line` and `area`. It names two numeric columns; the lower value must not exceed the upper on any row. The band is excluded from the tooltip series list.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"area","x":"day","y":"median","uncertainty":{"lower":"low","upper":"high"},"data":{"columns":["day","low","median","high"],"rows":[["Mon",90,120,150],["Tue",100,130,170],["Wed",110,150,190]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

Reference and annotation fields are accepted only on cartesian families (`line`, `area`, `bar`, `sparkline`, `scatter`); other families reject them so a typo does not disappear silently. Reference values do not create extra data rows and do not affect the scale domain beyond their own values.
