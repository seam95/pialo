# Brand assets

## Ownership

`scripts/brand` owns every drawing of the Pialo logo. `mark.mjs` is the single vector source for the D-and-chevron mark and brand accent palette (terracotta `#b35017` light / `#da7c47` dark): it builds the one-colour in-app `pialo` sprite glyph, the borderless dual-tone splash markup, the adaptive `prefers-color-scheme` `favicon.svg`, the light and dark rounded tiles, the monochrome menu-bar mark, and the generated `packages/ui/src/components/ui/pialoMark.ts` module. `logo-source.mjs` rasterises the vector tiles, menu-bar templates, and macOS Icon Composer appearance layers with `sharp`. `raster.mjs` builds the `.ico` container and the pixel cube Canary still uses; `generate.mjs` writes each file where its runtime reads it. `bun run brand:generate` rewrites all of them; `bun run brand:generate --check` fails when any generated text output (including `pialoMark.ts`, `favicon.svg`, app SVGs, `AppIcon.icon/icon.json`, and the three inline splash blocks) drifts from `mark.mjs`. `geometry.mjs` keeps the Canary drawings and the small file-type glyph.

One vector mark covers every release surface:

| Placement | Where it shows |
|---|---|
| Dual-appearance layered Icon Composer document (`packages/electron/resources/icons/AppIcon.icon`) | macOS Dock and Finder (warm paper tile / deep warm-ink tile with terracotta chevron) |
| Vector-rasterised rounded tiles (`logo-light-*` / `logo-dark-*`, `icon.ico`, PWA icons) | Windows and Linux, phone home screens, PWA, and README light/dark badges |
| Borderless dual-tone vector (`PialoLogo.tsx` and inline splash SVGs) | Every splash, About, sign-in, headless landing page, and empty state (`currentColor` arc + `--primary-base` / `--splash-accent` chevron) |
| Adaptive vector `favicon.svg` | Browser tabs, switching between light and dark tiles via `prefers-color-scheme` |
| Monochrome vector mark without tile at 18 and 36 px, as template images | macOS menu bar |

Pialo Canary, the nightly build, has its own icons in `packages/electron/resources/icons-canary`, drawn by `canary.mjs` from the retired cube: the cube on a blue tile with a yellow canary at its side. Its Icon Composer document `AppIcon.icon` is the master and is edited in Icon Composer; the Windows and Linux icon, the `.ico` (blue pixel cubes below 32 px, each with a round pixel chick kept as text in `raster.mjs`), the menu bar templates (the cube glyph with the canary redrawn per pixel, kept as text in `canary.mjs`) and `Assets.car`/`icon.icns` come from it.

`packages/electron/tray.mjs` 根据未读状态选择静态菜单栏图标。`PialoLogo.tsx` 直接渲染同步生成的矢量路径并负责加载时的脉冲动画。

## Invariants

- `generate.mjs` writes every release logo file from `mark.mjs` through `logo-source.mjs`. Canary's drawings still come from `geometry.mjs`, and its `AppIcon.icon` is the editable source for the other Canary files.
- The web `index.html`, Electron splash in `early-startup.mjs`, headless server page in `static-routes-runtime.ts` and `PialoLogo.tsx` render the exact same borderless dual-tone vector geometry so the splash hands off to React without shifting or flashing a light tile on dark backgrounds. In the HTML documents, the generator rewrites the region between `<!-- brand:flat-logo:start -->` and `<!-- brand:flat-logo:end -->`.
- Text outputs (`icon.json`, `pialoMark.ts`, `favicon.svg`, `app-icon.svg`, `icon-win.svg`, and the three inline splash regions) are deterministic and checked by `generate.test.mjs` and `bun run brand:generate --check`; raster bytes depend on the libvips build and are verified structurally by `generate.test.mjs`.
- On macOS with Xcode 26 the generator also compiles `Assets.car` and `icon.icns` with `actool`, renders `dev-icon.png` with Icon Composer's `ictool` and writes every Canary icon.

## Decisions

### Why one vector source instead of supplied PNG artwork

The previous release pipeline cropped a single light-backed PNG tile (`pialo-icon-source.png`) into every placement, which left dark themes with an unadapted light square in splash screens, empty states and `logo-dark-*` assets, and embedded base64 PNGs inside `favicon.svg` and HTML splash documents. Driving every surface from `mark.mjs` keeps light and dark tiles, macOS Icon Composer layers, adaptive favicons, inline splashes, and `PialoLogo.tsx` geometrically identical while letting each surface carry the right theme colors and accent.

### Why the menu bar uses a monochrome vector without the tile

The menu bar shows a template image, so macOS keeps only its alpha and applies its own colour. Rendering the bare mark from `mark.mjs` in solid black on transparency produces crisp 18px and 36px edges without inheriting the tile backdrop.

### Why AppIcon.icon uses two appearance-tinted layers instead of one flat tile

Splitting the D-shaped arc (`mark-d.png`) and chevron (`mark-chevron.png`) into white masks with `fill-specializations` lets Icon Composer and `actool` render native macOS light, dark, clear and tinted appearances from the same terracotta palette instead of freezing one light tile across every appearance.

### Why the small Windows sizes are downscaled from the vector master

Every `.ico` size is rasterised from the 1024px vector master rather than maintaining a separate hand-tuned pixel drawing below 32 px.

### Why the macOS dev icon is rendered by ictool and not drawn

The release Dock icon is glass rendered by the system. A flat drawing next to it looked like a different app. `ictool` renders the real Dark rendition of `AppIcon.icon` the way the Dock does, and the dev tape goes on top.

### Why Canary's icon is a picture and not geometry

Its bird and glass were drawn in Icon Composer, and the look that was approved is the one Icon Composer renders. Redrawing it as vector art would change it. The other Canary files are cut from that rendering, so a change to the document is one edit and one run, like the release icons.

### Why Canary's Windows and Linux cube is drawn flat and not cut from the document

The cube cut out of the rendered document carried its glass: a thin pale edge line under the black outline and glass on the top face. On a taskbar it did not match the tile's clean edge. `canary.mjs` draws the cube without a tile in the Canary blues (`CANARY_NO_TILE`) and takes only the bird from the document, so the icon differs from the app icon in colour, shape and bird.
