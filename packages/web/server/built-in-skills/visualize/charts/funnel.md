# Funnel

A funnel shows drop-off between stages. Use it for signup flows, request pipelines or any ordered conversion.

## Bindings

- `label`: stage name column.
- `value`: numeric column; each stage must have a number.
- `sort`: `desc` (default), `asc` or `none`.

```html
<div class="tr-box p-4">
  <viz-chart>
    <script type="application/json" data-viz-chart>{"type":"funnel","title":"Signup funnel","label":"stage","value":"people","data":{"rows":[{"stage":"Visit","people":12000},{"stage":"Signup","people":1800},{"stage":"Activate","people":640},{"stage":"Pay","people":120}]}}</script>
  </viz-chart>
</div>
<script type="module">
  import '@pialo/viz/charts';
</script>
```

## Edges

- Zero is allowed and draws a collapsed stage; `null` is refused.
- The default sort is descending; pass `"sort":"none"` when the input order already carries the story.
- Very small stages may not fit their label inside the funnel; keep labels short and put the long explanation in the surrounding prose.
