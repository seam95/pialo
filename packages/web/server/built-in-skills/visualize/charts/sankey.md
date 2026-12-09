# Sankey

A Sankey shows flow between nodes. Use it for request paths, budget allocation or any directed quantity that splits and merges.

## Bindings

- `source`: node the flow leaves.
- `target`: node the flow enters.
- `value`: numeric flow amount.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"sankey","title":"Request path","source":"from","target":"to","value":"requests","data":{"rows":[{"from":"edge","to":"api","requests":900},{"from":"api","to":"cache","requests":600},{"from":"api","to":"database","requests":300},{"from":"cache","to":"render","requests":580}]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- Nodes are the union of source and target values in first-seen order; do not declare them separately.
- A flow of zero is kept as a link but draws no width; negative values are refused by the validator.
- The validator refuses a cycle and names the node it closes through, because a cyclic flow draws an unreadable knot. Break a cycle by introducing a named return node for the flow that comes back.
