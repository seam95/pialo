# Icon System

Pialo uses an SVG sprite-based icon system backed by Remix Icon (`@remixicon/react`) and explicitly registered custom/brand glyphs. Icons are rendered via a single hidden SVG sprite injected into the DOM, referenced by `<use href="#tr-icon-name"/>`.

## Usage

```tsx
import { Icon } from "@/components/icon/Icon";

<Icon name="arrow-down-s" className="h-4 w-4" />
<Icon name="loader-4" className="size-4 animate-spin" />
```

## Icon Names

Icons use kebab-case names. Standard names (such as `arrow-down-s`, `settings-3`, `delete-bin`, `star-fill`) resolve directly to `@remixicon/react` exports (`RiArrowDownSLine`, `RiSettings3Line`, `RiDeleteBinLine`, `RiStarFill`). Non-matching names and solid variants (such as `arrow-up-right`, `blocks`, `gauge`, `mouse-pointer-2`, `pen-tool`, `redo-2`, `stop`, `stop-large`) map explicitly via `REMIX_ICON_ALIASES` in `scripts/generate-icon-sprite.mjs` so existing call sites keep working without churn.

## Adding a New Icon

1. Use `<Icon name="new-icon-name" />` with a Remix Icon name (or an alias in `REMIX_ICON_ALIASES`), or declare a shared literal as `const icon: IconName = "new-icon-name"`.
2. Run `bun run icons:generate` to regenerate the sprite.
3. The script scans JSX names, typed icon constants and records, and direct `#tr-*` sprite references under `packages/ui/src`.

Custom product glyphs and icons absent from `@remixicon/react` live in `scripts/icons/brand-glyphs.mjs` and `scripts/generate-icon-sprite.mjs`. They share the `24x24` viewBox, `currentColor`, and `<path>` elements only (avoiding `<rect>` and `<circle>` so button SVG rules never clear their fill). The marks of the apps "Open In" opens a project in (`app-*`) live in `scripts/icons/open-in-apps.mjs`, each taken from the app's real logo geometry with its source noted beside it; a new app gets its mark the same way, never a redrawn one.

## Sizing

The `Icon` component does not have a `size` prop. Use Tailwind classes instead:

```tsx
<Icon name="arrow-down-s" className="h-4 w-4" />   {/* 16px */}
<Icon name="arrow-down-s" className="size-5" />      {/* 20px */}
<Icon name="arrow-down-s" className="h-6 w-6" />     {/* 24px */}
```

## Type Safety

```tsx
import type { IconName } from "@/components/icon/icons";

const icon: IconName = "arrow-down-s"; // type-checked
```

## Architecture

- `sprite.ts` — Auto-generated Remix Icon + brand SVG sprite data, regenerated with `bun run icons:generate`
- `Icon.tsx` — The `<Icon>` component, injects sprite on first mount
- `icons.ts` — TypeScript type `IconName`
- `scripts/generate-icon-sprite.mjs` — Sprite generator and `REMIX_ICON_ALIASES` override map
- `scripts/icons/brand-glyphs.mjs` — Custom Pialo line/solid glyphs absent from `@remixicon/react`

The sprite is injected as a hidden `<svg id="pialo-icon-sprite">` element containing `<symbol>` elements. Each `<Icon>` renders `<svg><use href="#tr-{name}"/></svg>`.
