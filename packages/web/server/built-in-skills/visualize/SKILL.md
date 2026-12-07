---
name: visualize
description: Build an interactive visualization (chart, diagram, dashboard, UI prototype, map, simulation) as a local HTML fragment file and reference it from the reply. Use when a picture answers the question better than prose or a Markdown table, or when the user asks to see, draw, prototype or chart something.
---

# Visualize

A visualization is one HTML fragment file plus one reference block in the reply. The app renders it in a sandboxed frame that supplies the CSP, the theme and a small shell runtime.

## Steps

1. **Pick the output.** A chart or dashboard for numbers, a technical illustration for structure and flow, a prototype for UI, a simulation when the user should change inputs. Read the matching guide before drawing: `technical-illustrations.md`, `mockups.md`, `maps.md`.

2. **Write one fragment** into this session's directory, for example `latency.html`. Use the normal file tools; on a later turn edit that file instead of writing it again. The directory is flat and never changes for the session.

3. **Keep it a fragment.** Body markup only. The frame rejects `<!doctype>`, `<html>`, `<head>` and `<body>`. Inline the styles and scripts the view needs. Plain HTML, inline SVG, `<canvas>` and Tailwind utility classes all work.

4. **Use the theme.** `var(--viz-series-1)` through `var(--viz-series-6)` for series colors, `currentColor` for text and borders. Fixed colors break dark mode.

5. **Use the shell runtime** instead of writing your own: `[data-tooltip="text"]` for tooltips, `.nav[role="tablist"]` with `[role="tab"]` buttons for tabs, `.viz-carousel` with `[data-variant]` children for variants, `[data-lucide="name"]` for icons.

6. **Stay offline.** The frame blocks `fetch`, sockets and form posts. Keep data inline. Reference local images by absolute path; the host inlines them.

7. **Check the file:**
   ```bash
   node <skill-dir>/scripts/check-viz.mjs --check <session-dir>/latency.html
   ```
   Fix every error and run it again. It catches a document wrapper, the size limit, unparsable scripts, `fetch` and symlinks. It does not judge the design; check that yourself against step 8.

8. **Check the view before replying:** the fragment renders with no console errors, nothing overflows horizontally at 360 px wide, every interaction works with the keyboard, and the numbers match the data you were given.

9. **Reference it** as the last block of the reply, at the top level, never inside a list, a quote or another code block:

   ````markdown
   ```pialo-visualize
   {"path":"/absolute/path/to/latency.html","title":"P99 latency","mode":"wide"}
   ```
   ````

   `path` is absolute. `title` is optional and becomes the frame header. `mode` is `"regular"` (default) or `"wide"`, which widens the frame on desktop for timelines, dashboards and side-by-side comparisons; mobile and the `/btw` panel keep the column width.

## Rules

- **One view per file**, one reference per view. Two references to the same file share one snapshot; a second view means a second file.
- **The snapshot is immutable.** The turn end saves the file; a later edit to the same file never changes an earlier reply, so write a new file when the meaning changes.
- **Reference the file you validated.** A reference to a missing file shows a small "missing" card instead of the view.
- **Do not paste the fragment into the reply.** The reply carries the reference block only; a fenced copy is shown as source code.
- **Accessibility:** semantic elements, `aria-label` on icon-only controls, visible focus, 44 px touch targets, and `prefers-reduced-motion` for animation.
- **Size:** a fragment is limited to 1 MB. Inline data beyond that belongs in a summary or an aggregation, not the file.

## Export

```bash
node <skill-dir>/scripts/check-viz.mjs --export <session-dir>/latency.html <session-dir>/latency.standalone.html
```

The exported file is a standalone document with the shell stylesheet, the Tailwind runtime, the shell runtime and the host bridge inlined, for a user who wants to keep the view outside Pialo. Offer it only when asked.
