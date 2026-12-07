# Chart inputs

A chart config accepts two data shapes. Both produce the same rows, so bindings and limits apply to either.

## Columns and rows

Use this when the data is already tabular. `columns` names each position; every tuple must have exactly that many values:

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"bar","x":"service","y":["p50","p99"],"data":{"columns":["service","p50","p99"],"rows":[["api",40,180],["worker",25,90],["search",60,240]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

A tuple whose width differs from `columns.length` is rejected with the row index. Column names must be unique, non-empty and must not be `__proto__`, `constructor` or `prototype`.

## Object rows

Use this when the data arrives as records. Every row must contain exactly the same keys as the first row; omit nothing and use `null` for a gap:

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"area","x":"day","y":"requests","data":{"rows":[{"day":"Mon","requests":120},{"day":"Tue","requests":null},{"day":"Wed","requests":180}]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Missing values

`null` keeps a break in the line, leaves a heatmap cell empty and skips a histogram sample. `0` draws a real zero. The renderer sets `connectNulls: false` and never interpolates across a gap.

## Categories and order

Categories are emitted in row order. For a category axis, duplicate category labels are allowed when there is one `y` column; each row keeps its own value. When a `series` column groups rows, keep one row per `x` value inside each group.

## Grouping

Use `series` when one column holds the group name. It works with `line`, `area`, `bar` and `scatter`:

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"bar","x":"week","y":"count","series":"region","data":{"columns":["week","region","count"],"rows":[["W1","eu",12],["W1","us",18],["W2","eu",15],["W2","us",21]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

The alternative is one `y` column per series (`"y":["eu","us"]`), which works without reshaping the data.

## Limits

- At most 2,000 rows per chart.
- Every scalar cell is a string, finite number, boolean or `null`.
- Numeric bindings reject strings; convert formatted numbers before building the config.
- The whole fragment stays under 1 MB.
