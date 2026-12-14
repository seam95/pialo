# File Type Icons Sprite

This directory keeps the source file-type SVG icons and the generated sprite used by the UI.

## Runtime behavior

- The UI resolves an icon id in `packages/ui/src/lib/fileTypeIcons.ts`.
- Valid icon ids are loaded from `packages/ui/src/lib/fileTypeIconIds.ts`.
- `packages/ui/src/components/icons/FileTypeIcon.tsx` renders the icon with `<use href="...#icon-id" />`.
- `sprite.svg` 通过资源地址（`?url`）打包，并在运行时调用 `readBundledTextAsset`（位于 `lib/runtime-fetch.ts`，直接从应用自身源站读取，绕过运行时 fetch 桥）按需加载为文本。相比 `?raw` 同时把 0.92 MB 文本留在模块源码和字符串值两份内存中，文本按需读取只在内存中保留一份。索引为空（例如打包端对缺失静态资源返回 200 HTML 回退页）时视作失败并允许重试。`ensureFileTypeSymbol(iconId)` 按需挂载对应 `<symbol>` 及其引用的 `<use>` 符号和渐变/滤镜定义，根节点仍为 `tr-file-type-icon-sprite-root`。
- Mounting one symbol per icon keeps a chat-only window at the icons it shows: the whole sprite is 2,086 symbols and about 5,800 SVG nodes, which the window used to hold before the first message.
- Vite emits `sprite.svg` as a static asset URL for the `?url` import.

The sprite generator rewrites internal SVG ids per icon (gradients, clip paths, filters) so ids do not collide after packing all icons into one file.

## Build step

- No special step is required for normal `dev`/`build`.
- Regenerate the sprite only when icon source files in this folder change:

```bash
bun run icons:sprite
```

The command regenerates both `sprite.svg` and `packages/ui/src/lib/fileTypeIconIds.ts`.
Both generated files are committed and consumed automatically by app builds.

If you only run `bun run dev`, `bun run build`, `bun run lint`, or `bun run type-check`, no extra sprite step is needed unless the source icon files changed.
