# Request waterfall

`<viz-waterfall>` shows request timing on one time ruler: DNS, TLS, time to first byte and download inside each bar.

## Shape

Set `spans` after importing the module. Each span has an `id`, `name`, `type`, `startMs` and `durationMs`; `phases` splits the bar and `parentId` links it to the request that triggered it:

```html
<div class="tr-box p-4">
  <viz-waterfall id="waterfall" style="height:360px"></viz-waterfall>
</div>
<script type="module">
  import '@pialo/viz/widgets/waterfall';
  const waterfall = document.querySelector('#waterfall');
  waterfall.spans = [
    { id: 'doc', name: 'document', type: 'document', startMs: 0, durationMs: 120 },
    { id: 'api', name: '/api/items', type: 'fetch', startMs: 12, durationMs: 70, parentId: 'doc', phases: { dnsMs: 3, tlsMs: 6, ttfbMs: 48, downloadMs: 6 } },
    { id: 'img', name: 'logo', type: 'img', startMs: 96, durationMs: 24, parentId: 'doc' }
  ];
</script>
```

## Reading

- Spans are sorted by `startMs`; the ruler runs from 0 to the latest end.
- Phase segments start at the span start in DNS, TLS, TTFB, Download order. Their sum must not exceed `durationMs`.
- The filter row narrows the list by `type`. The critical path follows the latest-ending root and, at each level, the latest-ending child that starts no earlier than its parent; `critical: true` marks a span explicitly.
- Select a row to show its `status` (when given), duration and phases in the detail strip.

## Limits

At most 5,000 spans. A negative start or duration, an unknown `parentId`, a duplicate id or phases longer than the span renders an inline error and dispatches `viz-error`.

## State

`viewState` restores `{ typeFilter, selectedId }`. Selecting a span or changing the filter dispatches `viz-state-change`.
