# Flame chart

`<viz-flame-chart>` draws a sampling flame graph. Use it for a CPU profile or any time-ordered stack sampling where the same call path repeats.

## Shape

`frames` describes the call graph; `samples` is the ordered observation list. Set both properties on the element after importing the module:

```html
<div class="tr-box p-4">
  <viz-flame-chart id="flame" style="height:420px"></viz-flame-chart>
</div>
<script type="module">
  import '@pialo/viz/widgets/flame-chart';
  const chart = document.querySelector('#flame');
  chart.frames = [
    { id: 'main', name: 'main' },
    { id: 'parse', name: 'parse', file: 'src/parse.ts', line: 42 },
    { id: 'render', name: 'render', file: 'src/render.ts', line: 18 }
  ];
  chart.samples = [
    { stack: ['main', 'parse'], durationMs: 12 },
    { stack: ['main', 'parse'], durationMs: 8 },
    { stack: ['main', 'render'], durationMs: 20 },
    { stack: [], durationMs: 5 },
    { stack: ['main', 'render'], durationMs: 10 }
  ];
</script>
```

## Reading

- Adjacent samples merge only when the whole stack is identical. A parent frame continues across a child switch as a new block at that depth.
- `inclusiveMs` is the time the frame appears anywhere in a stack; `selfMs` is the time it is the leaf. Empty stacks count as idle time and produce no block.
- The table under the canvas lists the first 100 frames by inclusive time; select a row to outline its blocks.
- Search highlights matching frame names and file paths. `null` is not accepted in `stack`; use an empty stack for idle.
- The main canvas scrolls vertically for deep stacks; the bitmap height matches its CSS height, so clicking a row selects the frame under the pointer. Wheel zoom requires Ctrl, Command or Shift; a plain wheel keeps scrolling the stack.

## Limits

20,000 frames, 20,000 samples, 128 frames per stack and 100,000 total stack entries. An unknown frame id, a deeper stack or a larger sample set renders an inline error and dispatches `viz-error`; `ready` stays `false`.

## State

`viewState` restores `{ startMs, endMs, query, selectedFrameId }`. User zoom, pan, search and selection dispatch `viz-state-change` with the same fields. Assigning `viewState` does not dispatch an event.
