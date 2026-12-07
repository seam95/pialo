# Heatmap

A heatmap shows intensity across two categorical axes. Use it for hour-by-day traffic, error rates by region, or any matrix with a meaningful magnitude.

## Bindings

- `x`: column for the horizontal category.
- `y`: column for the vertical category.
- `value`: numeric intensity; `null` leaves the cell empty.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"heatmap","title":"Errors by hour and day","x":"hour","y":"day","value":"errors","data":{"columns":["hour","day","errors"],"rows":[[0,"Mon",2],[1,"Mon",5],[0,"Tue",1],[1,"Tue",null],[2,"Tue",7]]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- A missing combination of `x`/`y` is drawn as an empty cell; write `null` only when the cell was observed with no value, and omit the row when the combination does not exist.
- The color scale runs from the minimum to the maximum observed value; `null` cells do not participate.
- Sort `x` and `y` in the row order you want to read; the axes follow first-seen order.
