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

## Tweak controls

When the user should adjust the mockup itself, bind host controls instead of building a settings panel. Import `@pialo/viz/tweak` and create one `Tweak` per mockup container. The container's `aria-label` names the group in the host panel; when a visible label is not suitable, set `data-viz-tweak-title="Pricing card"` instead.

```html
<div class="viz-mockup w-[720px]" aria-label="Pricing card">
  <div class="card">...</div>
</div>
<script type="module">
  import { Tweak } from '@pialo/viz/tweak';

  const container = document.querySelector('[aria-label="Pricing card"]');
  const style = { radius: 12, accent: '#3b82f6', shadow: true, density: 'cozy' };
  const apply = () => {
    container.style.setProperty('--card-radius', `${style.radius}px`);
    container.style.setProperty('--card-accent', style.accent);
    container.dataset.shadow = String(style.shadow);
    container.dataset.density = style.density;
  };

  new Tweak({ container, onChange: apply })
    .addSlider(style, 'radius', { min: 0, max: 24, step: 1, unit: 'px', label: 'Radius', reference: '--card-radius' })
    .addColorPicker(style, 'accent', { label: 'Accent', reference: '--card-accent' })
    .addToggle(style, 'shadow', { label: 'Shadow', reference: 'data-shadow' })
    .addSelect(style, 'density', { label: 'Density', options: ['compact', 'cozy'], reference: 'data-density' });
  apply();
</script>
```

Rules:

- The container's `aria-label` becomes the group title in the host panel.
- Give every control a `reference`: the CSS custom property or `data-*` name it writes. The host sends it back with the change so the model knows which line to edit.
- Keep the target a plain object and write it to the DOM in `onChange`. The host preview updates the object, then calls `onChange`.
- Limits: 12 controls per container, 12 options per select, 64 containers per page, 16 KiB per registration. Initial values must match the control kind: a number inside `min`/`max`, a `#RGB`/`#RRGGBB`/`#RRGGBBAA` color, a boolean, or one of the select's options.
- Inside `.viz-carousel`, put each mockup container inside its `[data-variant]` element. Hidden variants keep their controls; the panel hides them while another variant is shown.

## Checks

- Every variant fills the same frame size, so switching does not jump.
- Icon-only controls have `aria-label` and a `[data-tooltip]`.
- Tweak targets start at realistic values and every control has a `reference`; containers carry `aria-label` or `data-viz-tweak-title`.
- Text meets 4.5:1 contrast against its own background in both themes.
- On a 360 px viewport the mockup scrolls inside its frame and the page does not scroll sideways.
