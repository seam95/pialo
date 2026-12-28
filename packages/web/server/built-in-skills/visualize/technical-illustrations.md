# Technical illustrations

Use inline SVG to explain how parts fit, where a request goes or why a mechanism changes state. Pick one relationship the reader can inspect. For a component, let them select a part and see its job. For a branching process, switch the path on one drawing. Keep a fixed diagram when it already answers the whole question.

## Compare a cache hit with a miss

A read-through cache contacts the database only on a miss. Keep all 3 nodes in place. Selecting Miss reveals the second arrow and explains the extra read. The shell changes `aria-selected`, focus and panel visibility. CSS follows that selection, so a second click handler would duplicate the tab logic.

```html
<style>
  #lookup:has(#hit[aria-selected="true"]) #read-db { visibility: hidden }
  #lookup [role="tab"] { min-height: 44px }
  #lookup [role="tab"]:focus-visible { outline: 2px solid currentColor; outline-offset: -3px }
</style>
<div id="lookup">
  <div class="nav" role="tablist" aria-label="Cache result">
    <button type="button" role="tab" id="hit" aria-selected="true" aria-controls="cached">Hit</button>
    <button type="button" role="tab" id="miss" aria-selected="false" aria-controls="fresh" tabindex="-1">Miss</button>
  </div>
  <svg viewBox="0 0 300 64" width="100%" style="max-width:480px;display:block"
       role="img" aria-label="The app asks the cache. Only a miss reaches the database.">
    <defs>
      <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto">
        <path d="M0 0L10 5L0 10Z" fill="currentColor"/>
      </marker>
    </defs>
    <g fill="none" stroke="currentColor">
      <rect x="2" y="12" width="68" height="40" rx="6"/>
      <rect x="108" y="12" width="72" height="40" rx="6"/>
      <rect x="218" y="12" width="80" height="40" rx="6"/>
      <path d="M70 32H106" stroke-width="2" marker-end="url(#arrow)"/>
      <path id="read-db" d="M180 32H216" stroke-width="2" marker-end="url(#arrow)"/>
    </g>
    <g fill="currentColor" font-size="14" text-anchor="middle">
      <text x="36" y="37">App</text>
      <text x="144" y="37">Cache</text>
      <text x="258" y="37">Database</text>
    </g>
  </svg>
  <div id="cached" role="tabpanel" aria-labelledby="hit" tabindex="0">The cache returns its copy. No database read.</div>
  <div id="fresh" role="tabpanel" aria-labelledby="miss" tabindex="0" hidden>The cache reads the database once and stores the result.</div>
</div>
```

## Drawing and interaction checks

- Set a tight `viewBox` with room for strokes and arrowheads. Use `width="100%"` and cap the width of small diagrams. At 360 px, keep rendered labels at least 12 px. Stack dense flows vertically or move long explanations into HTML.
- Put labels in `<text>` with `fill="currentColor"`. Keep connectors clear of labels. Give each marker, node and panel a unique ID across the fragment. Use a visible label, line pattern or shape alongside any color change.
- Keep keyboard controls outside `svg[role="img"]`. Give the drawing an accessible summary. Show the selected part's explanation on tap and keyboard selection. Reserve `[data-tooltip]` for extra detail.
- Start with one selected tab and hide the other panels. Test clicks, arrow keys, Home and End. Each must update the drawing and its text together.
- For a longer sequence, number the steps from 1. When each stage needs a separate drawing, put each in a direct `[data-variant]` child of `.viz-carousel`. Use [motion.md](motion.md) if seeing the transition explains something the still images leave out.
