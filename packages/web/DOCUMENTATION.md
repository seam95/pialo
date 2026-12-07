# Web package configuration

## Ownership

This package owns the browser build, Vite plugins, development launchers and web test configuration. Browser bootstrap belongs to `src/DOCUMENTATION.md`, server contracts to `server/DOCUMENTATION.md`, and CLI contracts to `bin/lib/DOCUMENTATION.md`.

## Invariants

- `type-check:server` checks all converted server and CLI implementations under
  the separate no-emit strict configuration. JavaScript dependencies supply
  inferred shapes without being checked. A paired handwritten declaration
  must be removed when its implementation becomes TypeScript.
- `lint:server` enforces TypeScript and Pialo rules on every converted
  implementation without accepting the JavaScript backlog. Conversion workers
  follow [the server conversion brief](server/DOCUMENTATION.md#converting-a-folder-to-typescript).

- `build:server` emits JavaScript, declarations and inline-source maps into
  `build/{server,bin}`, then runs `scripts/one-byte-source.mjs` over
  `build/server`. V8 keeps every loaded script's source for the life of the
  process, and one character above U+00FF makes it hold the whole file as
  UTF-16; the rewriter escapes wide characters in strings, template text,
  regular expressions, identifiers and comments, keeps tagged-template text
  untouched, and shifts the source map's generated columns with the rewrite. A
  file it cannot rewrite is left unchanged and named in the build log. The UI
  build owns `dist` and cannot erase server output. `build` and `prepack` run
  the server build; development and tests read sources.
- `build` 的顺序固定为 `build:server` → 主 `vite build` → `vite build -c vite.viz-assets.config.ts`：主构建会清空 `dist`，可视化资产必须最后写入 `dist/viz-assets/<VIZ_ASSETS_VERSION>/`。`vite.viz-assets.config.ts` 的每个入口都必须是零相对 `import` 的单文件（`shell-runtime.js`、`shell.css`、`tailwind-browser.js`、`standalone-host-bridge.js`），构建在 `generateBundle` 阶段对 `chunk-*.js`、跨入口导入、相对导入和超出预算的 `shell-runtime.js` 直接报错。
- 开发服务器在首次请求 `/api/viz-assets/` 时按同一份配置构建并缓存到该 dev 进程。中间件排在 `/api` 代理之前，所以开发实例不需要先跑生产构建就能看到真实的壳产物。
- The server compiler program is checked before type-checking or deleting the
  previous build. Only implementation sources physically inside this package
  may participate; dependency declarations can remain external.
- Local and remote `tr-dev` deployment resolves the installed executable from
  the package's `bin.pialo`, including when stopping the previous layout.
- Runtime JSON, text and CJS siblings are copied beside their emitted importers,
  including built-in extensions and built-in skills. Tests and test-support
  files are excluded from the copied directories too, so a script test never
  ships inside a skill.
  Paired handwritten declarations remain source-side; the 2 declaration-only
  tracker and source-control contracts are copied for emitted type references.

- Theme hot updates publish through the runtime listener and return no Vite modules, which prevents a full-page reload. Invalid or incomplete JSON preserves the last valid theme until a valid save.
- Each development server uses its own dependency cache. Module matching uses the checkout's real path because Vite module ids resolve symlinks.
- The React transform cache key covers module identity, source, Babel setup, relevant resolved Vite settings and compiler dependency versions. Unreadable dependency versions disable caching because an upgrade must invalidate its output.
- Shared cache entries replace only generated checkout-root paths. Modules whose own source names the checkout root bypass caching, and root replacement includes a trailing separator to preserve sibling paths.
- Chunk-module comparisons normalize path separators because Rollup ids use forward slashes on Windows too.
- ASCII rewriting preserves regular-expression semantics, including surrogate pairs and already escaped characters. Tagged-template raw text stays unchanged because a tag can observe the escape itself. Source-map builds bypass rewriting because their maps would also need replacement.
- The custom manifest in `index.html` remains authoritative. The service worker uses a classic bundle for iOS Safari/PWA reliability. The share renderer needs no offline precache because it is read only when a page is shared.
- Test aliases match the application's shared-UI aliases so mock factories can resolve real exports. The `@/` alias is anchored so scoped dependencies remain resolvable.
- Test workers leave capacity for loopback handshakes and Git subprocesses. Git operations need a timeout above Vitest's default because subprocess round trips vary with machine load.
- UI fixtures that import Vite assets execute through Vitest because Bun's raw TypeScript loader cannot load those assets.
- Tests use isolated configuration and loopback binds. Inherited enterprise policy, pinned endpoints and agent-discovery switches cannot determine a test's result; cases that need those settings provide them explicitly.
- The development launcher removes names recorded in `PIALO_INJECTED_ENV`, including inline replacements, so an app-owned password, desktop runtime or asset path cannot leak into the dev instance. Removing that record from the launch environment preserves inherited values. With the inherited bind removed, the server defaults to loopback; the Vite UI has a separate allowed loopback origin.

## Decisions

### Why declarations are generated separately from the source contracts

The handwritten `.d.ts` files still type source consumers such as VS Code.
They stay in place and never overwrite inferred declarations in `build`.
`preserveSymlinks` keeps inferred dependency names portable with Bun's isolated
install layout. JavaScript checking stays disabled during the build-only step.

### Why locale imports are sliced and not bundled whole

The startup English dictionary imports feature dictionaries that contain every locale. Resolving each dictionary import to its own locale avoids retaining all translations at startup; an unrecognized export shape stays whole so optimization cannot discard required strings.

### Why chunks use selective ASCII rewriting and not universal escaping

Wide characters can double V8's retained source-text storage for a mostly Latin chunk. ASCII rewriting applies only when its escaped output costs less than the two-byte representation; mostly non-Latin dictionaries keep their smaller original representation.

### Why the desktop graph is preloaded and not left to dynamic imports

The packaged entry waits for the local server's runtime configuration before its dynamic app import can run. Protocol-gated preloads fetch that graph during the wait while keeping network clients, including phones, from downloading the desktop app.

### Why React transforms persist on disk and not only in Vite memory

The React Compiler dominates cold development startup, and its output depends on source and compiler configuration. Repository-relative keys and a root placeholder let worktrees reuse that output across restarts without retaining another checkout's paths.

### Why shared pages use a separate bundle and not the app's chunks

The relay viewer executes shared pages without network access. A separate build replaces app-only modules and inlines all chunks and styles into a self-contained renderer; React's mode matches the JSX transform because production React has no `jsxDEV` export.

### Why runtime helpers have their own chunk and not an arbitrary vendor

Every dynamic import needs Vite's preload helper. Co-locating it with a large lazy vendor makes that vendor part of eager bootstrap.

### Why styles stay with their importers and not vendor groups

An eager stylesheet grouped with a lazy engine makes that whole vendor eager. Keeping styles with their importers preserves lazy loading of the KaTeX engine.

### Why vendor identity uses the last package segment and not the first

Bun's isolated install nests the real package below `.bun/.../node_modules/`. Reading the first segment groups all dependencies together and pulls lazy dependencies into one eager chunk.

### Why language and diff modules split by usage and not package

Shiki languages and themes, CodeMirror legacy modes and highlight themes load individually, so package-wide chunks download unused registries. The eager diff parser also stays separate from the lazy highlighting renderer to preserve its small import graph.

### Why visualization assets build in a second Vite pass and not in the main build

主构建按路由切分应用 bundle，而 iframe 需要四个可独立拉取、内部不引用其他文件的资产；`data:` `importmap` 无法解析相对路径，入口一旦共享模块就会生成 `chunk-*.js`。独立配置让每个入口单独打包、固定文件名、由同一个构建脚本校验，主应用 bundle 也不会因此带上 `@floating-ui/dom` 或图标子集。

### Why the dev middleware builds on demand and does not require `dist`

开发服务器把 `/api` 代理给服务端，服务端只读 `dist`。如果没有中间件，开发者必须先跑一次完整构建才能看到任何可视化；中间件在首次请求时调用同一份配置，失败时清空缓存的 promise 以便下一次请求重试，并把构建错误写进 Vite 日志而不是让页面拿到半成品。

### Why visualization assets build in a second Vite pass and not in the main build

主构建按路由切分应用 bundle，而 iframe 需要四个可独立拉取、内部不引用其他文件的资产；`data:` `importmap` 无法解析相对路径，入口一旦共享模块就会生成 `chunk-*.js`。独立配置让每个入口单独打包、固定文件名、由同一个构建脚本校验，主应用 bundle 也不会因此带上 `@floating-ui/dom` 或图标子集。

### Why the dev middleware builds on demand and does not require `dist`

开发服务器把 `/api` 代理给服务端，服务端只读 `dist`。如果没有中间件，开发者必须先跑一次完整构建才能看到任何可视化；中间件在首次请求时调用同一份配置，失败时清空缓存的 promise 以便下一次请求重试，并把构建错误写进 Vite 日志而不是让页面拿到半成品。

### Why diagnostic output lives outside the package and not beside production assets

Electron copies this package into its ASAR, so diagnostic assets inside it enlarge the shipped app. Diagnostic builds identify work through maps and probes; production builds supply timing measurements, and an unmatched store transform fails the diagnostic build so notification counts cannot silently read zero.
