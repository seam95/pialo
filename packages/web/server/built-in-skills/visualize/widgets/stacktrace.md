# Stack trace

`<viz-stack-trace>` renders an error with collapsed framework frames, optional source context and a cause chain.

## Shape

Set `error`, `frames` and optionally `causes` after importing the module:

```html
<div class="tr-box p-4">
  <viz-stack-trace id="trace"></viz-stack-trace>
</div>
<script type="module">
  import '@pialo/viz/widgets/stack-trace';
  const trace = document.querySelector('#trace');
  trace.error = { name: 'TypeError', message: 'Cannot read properties of undefined' };
  trace.frames = [
    { name: 'render', file: '/app/src/render.ts', line: 42, context: { lines: [{ number: 41, code: 'const row = rows[i]' }, { number: 42, code: 'return row.value' }], errorLine: 42 } },
    { name: 'react-dom.production.js', file: '/app/node_modules/react-dom/index.js', line: 100, vendor: true },
    { name: 'scheduler.production.js', file: '/app/node_modules/scheduler/index.js', line: 20, vendor: true },
    { name: 'main', file: '/app/src/main.ts', line: 7 }
  ];
  trace.causes = [
    { error: { name: 'Error', message: 'connection reset' }, frames: [{ name: 'fetchJson', file: '/app/src/http.ts', line: 18 }] }
  ];
</script>
```

## Reading

- Consecutive `vendor: true` frames collapse into one row with a count. A single framework frame stays visible; click the group to expand or collapse it.
- Select an application frame to show its `context.lines`; the line matching `context.errorLine` is highlighted. `id` and `column` are optional; `column` is shown after the line number in the condensed stack.
- "Copy stack" writes the error line plus application frames to the clipboard; framework frames are omitted. When the clipboard API is unavailable or rejects the write in the sandbox, it falls back to a temporary textarea and reports "Copied" or "Copy failed". In an isolated Electron dev window the button reported "Copied" once the window had focus; an unfocused window rejects clipboard writes and reports "Copy failed" rather than throwing.
- `causes` renders below the primary error as a "Caused by" chain.

## Errors

A missing error name or message, an empty frame name, a negative line number or an invalid context line renders an inline error and dispatches `viz-error`.
