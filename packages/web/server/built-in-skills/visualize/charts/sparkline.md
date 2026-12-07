# Sparkline

A sparkline is a tiny trend line without axes, intended to sit next to a number or a sentence.

## Bindings

- `x`: category column.
- `y`: one numeric column.
- `height`: keep it between 120 and 800; a sparkline is usually 120 to 160.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"sparkline","title":"Requests, last 7 days","x":"day","y":"requests","height":140,"data":{"columns":["day","requests"],"rows":[["Mon",120],["Tue",134],["Wed",128],["Thu",160],["Fri",172],["Sat",90],["Sun",84]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- Axes, grid lines and the legend are hidden; the tooltip still reports the value.
- A `null` keeps a visible break in the sparkline.
- Use one sparkline per metric. A list of sparklines is a table with a visual column; keep the numeric value beside each one.
