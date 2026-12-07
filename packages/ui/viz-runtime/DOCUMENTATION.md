# iframe 壳运行时（`packages/ui/viz-runtime`）

## Ownership

本模块是**在沙箱 iframe 内执行**的运行时代码，不属于 React 应用，也不在 `src/` 之下。

- `shell-runtime.ts`：`[data-tooltip]` 工具提示、`.nav[role="tablist"]` 标签页、`.viz-carousel` 变体轮播、`[data-lucide]` 图标替换、浮层越界修正。
- `shell.css`：iframe 的基础排版、滚动条、工具提示、标签、轮播、mockup 与 `.tr-*` 组件样式。
- `standalone-host-bridge.ts`：独立导出（单文件 HTML）里代替宿主存在的最小桥；在 iframe 中什么都不做。
- 构建入口、CSP、`data:` `importmap`、`MessagePort` 握手与文档装配属于 `packages/ui/src/components/chat/visualization/` 和 `packages/ui/src/lib/pi/visualize-assets.ts`；本目录只提供被装配进 `srcdoc` 的字节。

## Invariants

- **不引入 React、不访问网络、不依赖宿主存储。** 代码在 `sandbox="allow-scripts allow-forms"` 且不带 `allow-same-origin` 的文档里执行，网络被 CSP 锁成 `connect-src blob: data:`。
- **不用定时器和动画帧。** 仓库的 `pialo/no-timers` 覆盖 `packages/**`；选中、延迟与节流都不在这里做，事件处理和 `MutationObserver` 足够。
- **`standalone-host-bridge.ts` 必须保持为无 `import`/`export` 的经典脚本。** 构建产物会被直接放进独立导出文档的 `<script>`（不是 `type="module"`），出现任何模块语法都会让导出的文件语法错误。
- **`shell.css` 的组件规则全部在 `@layer pialo`；`@layer base` 只放 `:root` 回退变量。** 装配时主题样式先于壳样式进入同一个 `pialo` 层，回退必须留在更低的层，否则会覆盖注入的主题；独立导出没有注入主题，只靠这里的回退。
- **轮播升级幂等。** 已带 `data-viz-carousel-ready` 的节点不再插入工具栏；切换变体只切 `hidden`，从不摘除节点，表单状态在变体之间存活。
- **图标只替换精选子集。** 未知的 `data-lucide` 名字保持原占位节点不动；已是 SVG 的节点不重复替换。
- **构建产物单文件。** 每个入口不产生 `chunk-*.js`，也不保留相对 `import`：`data:` `importmap` 无法解析相对路径。`vite.viz-assets.config.ts` 在 `generateBundle` 阶段直接报错。

## Decisions

### Why the runtime is a versioned static asset and not inline source in the host bundle

同一个壳要装进多个 `srcdoc`，宿主按 `runtimeKey + version` 拉取一次并缓存；把源码直接编进主应用 bundle 会让每个前端路由都携带它，而且无法在服务端单独升级。版本目录同时保证 `Cache-Control: immutable` 下的旧缓存不会被新构建悄悄覆盖。

### Why the shell keeps its own CSS file and not Tailwind-in-JS

模型片段可以用 Tailwind 工具类，但壳自己的组件（工具提示、标签、轮播、`.tr-*`）必须在不运行 Tailwind 的独立导出里也成立。壳样式是静态 CSS，随版本一起产出；Tailwind 浏览器编译器只负责片段里的工具类。

### Why only a curated Lucide subset ships

`lucide` 的全量注册表是数百 KB。壳只内置工具提示、轮播和常见操作需要的十几个图标，其余图标由模型直接写内联 SVG；这样每个 `srcdoc` 的体积与解析成本可控。

### Why the carousel hides variants instead of unmounting them

变体是“同一屏幕的不同状态”，模型可能在变体里保留输入框、选中项和滚动位置。摘除节点会重置这些状态，因此轮播只切 `hidden`，并用下拉框和前后按钮驱动同一个索引。

### Why the dev server builds the assets on demand

开发时没有主 `vite build` 产出 `dist/viz-assets`，而模型片段的展示依赖真实产物（尤其是 `tailwind-browser.js` 与打包后的 `shell-runtime.js`）。`vite.config.ts` 的中间件在第一次请求 `/api/viz-assets/` 时按同一份 `vite.viz-assets.config.ts` 构建并缓存结果，改动壳源码后重启 dev server 即可，不需要记得单独跑一次构建。
