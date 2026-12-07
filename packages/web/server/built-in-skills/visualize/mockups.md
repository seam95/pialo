# Mockups

Use for UI prototypes: settings screens, empty states, onboarding, a component in three states.

## Steps

1. **Make it a mockup, not a screenshot.** Build the layout with HTML and Tailwind utilities so it reflows. Do not paste an image of a UI.

2. **Mark the frame.** Wrap the prototype in `<div class="viz-mockup ...">` with a device width: `w-[360px]` for a phone, `w-[720px]` for a panel. The frame centers it and scrolls inside the mockup, never on the page.

3. **Use realistic content.** Real labels, real numbers, real empty and long states. `Lorem ipsum` hides the overflow bugs the reader wants to see.

4. **Show the variants** in a carousel when the request is about states or options:
   ```html
   <div class="viz-carousel">
     <div data-variant="Default">...</div>
     <div data-variant="Empty">...</div>
     <div data-variant="Loading">...</div>
   </div>
   ```
   Each variant is a complete screen. Variants stay in the DOM when hidden, so form state survives switching.

5. **Make it clickable** when the request is about flow: `[role="tab"]` for a tab strip, `[data-tooltip]` for icon-only buttons, and real focusable `<button>` elements.

6. **Ask for a decision** at the end of the reply: which variant, which layout, what to change. A prototype is a question, not a delivery.

## Checks

- Every variant fills the same frame size, so switching does not jump.
- Icon-only controls have `aria-label` and a `[data-tooltip]`.
- Text meets 4.5:1 contrast against its own background in both themes.
- On a 360 px viewport the mockup scrolls inside its frame and the page does not scroll sideways.
