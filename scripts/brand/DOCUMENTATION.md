# Brand assets

## Ownership

`scripts/brand` owns every drawing of the Pialo logo. `logo-source.mjs` cuts the empty margin off the app-icon artwork (`pialo-icon-source.png`, a rounded tile on transparency) and renders it at every size; it also renders the menu-bar mark from `tray-icon-source.png`, the D-and-chevron mark without the tile. `mark.mjs` holds that mark as the one-colour vector used for the in-app `pialo` icon. `raster.mjs` builds the `.ico` container and the pixel cube Canary still uses; `generate.mjs` writes each file where its runtime reads it. `bun run brand:generate` rewrites all of them; `bun run brand:generate --check` fails when a generated text file was edited by hand. `geometry.mjs` keeps the Canary drawings and the small file-type glyph.

One picture covers every release surface:

| Placement | Where it shows |
|---|---|
| App icon: one picture layer in the Icon Composer document (`packages/electron/resources/icons/AppIcon.icon`) | macOS Dock and Finder |
| The same tile | Windows and Linux, phone home screens and PWA |
| The same tile as an image | Every splash, About, sign-in and empty state, and the README |
| The mark without its tile at 18 and 36 px, as template images | macOS menu bar. Status dots are template images too |

Pialo Canary, the nightly build, has its own icons in `packages/electron/resources/icons-canary`, drawn by `canary.mjs` from the retired cube: the cube on a blue tile with a yellow canary at its side. Its Icon Composer document `AppIcon.icon` is the master and is edited in Icon Composer; the Windows and Linux icon, the `.ico` (blue pixel cubes below 32 px, each with a round pixel chick kept as text in `raster.mjs`), the menu bar templates (the cube glyph with the canary redrawn per pixel, kept as text in `canary.mjs`) and `Assets.car`/`icon.icns` come from it.

`packages/electron/tray.mjs` 根据未读状态选择静态菜单栏图标。`PialoLogo.tsx` 从 Web 的 public 目录加载图标，并负责加载时的动画。

## Invariants

- `generate.mjs` writes every release logo file from `pialo-icon-source.png` through `logo-source.mjs`. The macOS menu bar is the exception: it uses the single-colour `tray-icon-source.png`, because macOS draws it as a template image and discards colour. Canary's drawings still come from `geometry.mjs`, and its `AppIcon.icon` is the editable source for the other Canary files.
- The web `index.html`, Electron splash in `early-startup.mjs`, headless server page in `static-routes-runtime.ts` and `PialoLogo.tsx` show the same picture. In the HTML documents, the generator rewrites the region between `<!-- brand:flat-logo:start -->` and `<!-- brand:flat-logo:end -->` with an `<image>` that carries the picture.
- The logo is a picture, not a `currentColor` drawing: the tile brings its own light background on every theme.
- Text outputs without image bytes are checked by `generate.test.mjs`; image bytes and the SVGs that embed them are not, because they depend on the libvips build.
- On macOS with Xcode 26 the generator also compiles `Assets.car` and `icon.icns` with `actool`, renders `dev-icon.png` with Icon Composer's `ictool` and writes every Canary icon.

## Decisions

### Why one script and not exported files

The logo used to live in about forty hand-exported files and six inline drawings that had to be kept in step by hand. A redesign touched all of them. With the picture as one source, the next change is one file and one run, and a test catches a text file edited on its own.

### Why the menu bar has its own source

The menu bar shows a template image, so macOS keeps only its alpha and applies its own colour. The app tile's near-white face would come through as a solid bright block in a dark menu bar. `tray-icon-source.png` is the mark without the tile: one flat mark, transparent elsewhere. Keeping it beside the app artwork means the menu bar never inherits the tile by accident.

### Why the app icon is one picture and not layers

The supplied artwork is a rendered mark with its own bevel and shading. Splitting it into separate layers would change the approved look, and one picture keeps the Dock, the taskbar and the web icon identical. The trade-off: macOS Clear and Tinted apply to the whole picture rather than to separate layers.

### Why the source picture is already transparent

The artwork arrives as a transparent PNG of the mark. It is placed once on the rounded light tile and saved as a PNG with the tile's own alpha, so `logo-source.mjs` reads the shape from the file. The earlier source carried a grey backdrop and the module cut the tile out by brightness; on a JPEG-derived edge the threshold fell inside the tile's soft shadow, and the mask came out with a ragged fringe. The alpha is exact, so the fringe cannot return.

### Why the small Windows sizes are downscaled and not redrawn

The retired cube had a pixel-exact redraw below 32 px. The new artwork is a single picture, so every `.ico` size is a filtered downscale from the 1024 master; 16 to 24 px are softer than the old pixel art. A hand-tuned small version would be a second drawing to keep in step, so the generator does not invent one.

### Why the macOS dev icon is rendered by ictool and not drawn

The release Dock icon is glass rendered by the system. A flat drawing next to it looked like a different app. `ictool` renders the real document the way the Dock does, and the tape goes on top.

### Why Canary's icon is a picture and not geometry

Its bird and glass were drawn in Icon Composer, and the look that was approved is the one Icon Composer renders. Redrawing it as vector art would change it. The other Canary files are cut from that rendering, so a change to the document is one edit and one run, like the release icons.

### Why Canary's Windows and Linux cube is drawn flat and not cut from the document

The cube cut out of the rendered document carried its glass: a thin pale edge line under the black outline and glass on the top face. On a taskbar it did not match the tile's clean edge. `canary.mjs` draws the cube without a tile in the Canary blues (`CANARY_NO_TILE`) and takes only the bird from the document, so the icon differs from the app icon in colour, shape and bird.
