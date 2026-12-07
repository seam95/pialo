# Technical illustrations

Use for architecture, request flow, state machines, and step-by-step explanations.

## Steps

1. **Decide what the reader must see**, in one sentence. An illustration answers that sentence; anything else is decoration.

2. **Lay out in SVG** with a fixed `viewBox` and `width: 100%`, so the drawing scales without horizontal scroll. Put the flow in one direction, left to right, and wrap to a second row instead of shrinking text below 12 px.

3. **Name the parts with `<text>`**, not with images. Text stays selectable, searchable and localized. Keep labels to three words.

4. **Show direction** with lines and an arrow marker defined once:
   ```html
   <svg viewBox="0 0 640 240" role="img" aria-label="Request flow">
     <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="currentColor"/></marker></defs>
     <path d="M120 60 H240" stroke="currentColor" marker-end="url(#arrow)"/>
   </svg>
   ```

5. **Add a step sequence** with numbered badges when the order matters, and a `.viz-carousel` when the explanation has stages: one variant per stage, each a complete picture, so the reader can also read them side by side later.

6. **Annotate the interesting part** with `[data-tooltip]` instead of a paragraph under the drawing. A tooltip on the node keeps the explanation where the reader is looking.

## Checks

- Every box has a label, and no label overlaps another at 360 px wide.
- The `aria-label` on the `svg` says what the picture shows.
- Sequence badges start at 1 and are contiguous.
- Light and dark mode both keep text readable: no fixed `#000` or `#fff` fills.
