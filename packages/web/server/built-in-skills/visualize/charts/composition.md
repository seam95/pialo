# Comparing charts

A comparison puts two or three charts on one grid. Use it when the same measure must be read side by side, for example before and after a change.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"comparison","title":"Before and after","height":320,"charts":[{"id":"before","type":"bar","x":"route","y":"p99","data":{"columns":["route","p99"],"rows":[["/a",180],["/b",120]]}},{"id":"after","type":"bar","x":"route","y":"p99","data":{"columns":["route","p99"],"rows":[["/a",120],["/b",80]]}}]}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Rules

- Exactly two or three children in `charts`.
- Every child has a unique `id` made of letters, digits, dots, underscores or dashes.
- A child is a normal single chart config: it needs its own `type`, `data` and bindings. Nested comparisons are refused.
- The outer `height` sizes the grid; children fill their cell. On a narrow screen the grid falls back to one column.
- Use the same `valueFormat` and the same scale assumptions in every child; a shared title names the comparison, each child can carry its own `title`.

Prefer a comparison over three separate fragments when the charts share one message. Prefer two separate fragments when each chart needs its own narrative or its own data controls.
