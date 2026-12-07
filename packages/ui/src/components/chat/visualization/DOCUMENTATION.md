# 可视化沙箱装配（`components/chat/visualization`）

## Ownership

本模块拥有沙箱 iframe 的**文档装配、分层 CSP、主题负载与宿主侧通信桥**：

- `visualizationCsp.ts`：分层 CSP 字符串；离线/在线两种模式的唯一来源。
- `visualizationTheme.ts`：把 Pialo `Theme` 转成 iframe 的 CSS 变量（含 OKLCH 派生的 `--viz-series-1..6`）。
- `visualizationBridge.ts`：两端协议——iframe 内的引导脚本（`buildVisualizationBootstrapScript`）、宿主侧的 `awaitVisualizationPort` / `connectVisualizationPort`、端口消息解析与出站消息构造。
- `visualizationDocument.ts`：按固定顺序拼出 `srcdoc` 与独立导出文档。

不在这里的：`VisualizationFrame` 组件、`useVisualizationDocument` / `useVisualizationTheme` 这两个含 effect 的 hook、快照解析与划词桥的接线（`packages/ui/src/components/chat/message/` 与 `packages/ui/src/hooks/`）、壳运行时与壳样式（`packages/ui/viz-runtime/`）、资产拉取（`packages/ui/src/lib/pi/visualize-assets.ts`）。

## Invariants

- **iframe 永远没有 `allow-same-origin`。** 组件固定 `sandbox="allow-scripts allow-forms"`；本模块假设文档处于不透明源，不读 cookie、不访问父窗口 DOM。
- **`<head>` 顺序固定**：charset → viewport → referrer → `x-dns-prefetch-control` → CSP → `importmap` → 主题层 → 壳样式 → `text/tailwindcss` → `sandboxStorageMarkup` → 引导脚本 → `tailwind-browser.js` → 壳运行时。CSP 必须先于任何可执行内容；引导脚本必须先于壳运行时和片段里的脚本，才能先注册捕获监听并删除自己。
- **引导脚本先取原生引用，再使用。** 它在初始化时捕获 `Event.prototype.isTrusted`、`MessageEvent.prototype.{source,data,ports}` 的 getter、`stopImmediatePropagation`、父窗口 `postMessage`、`MessagePort`、`URL`、`MutationObserver`。之后即使 `body` 里的不可信脚本改写这些全局，握手与消息读取仍走初始化时的引用。
- **握手在捕获阶段完成且只接受一次。** `message` 监听用 `capture: true`，要求 `isTrusted === true`、`source === parent`、`data.nonce === nonce`、`ports[0] instanceof MessagePort`，随后 `stopImmediatePropagation` 并注销监听。伪造的 `MessageEvent`（`isTrusted === false`）一律忽略。
- **`nonce` 不留在 DOM 里。** 引导脚本初始化结束时删除自己的 `<script>` 节点，源码里的 `nonce` 随之消失；随后立即向父窗口发 `pialo-visualization-ready`，不等待 `window.load`，慢字体或图片不阻塞握手。
- **端口建立前的出站消息排队。** 尺寸、选区和滚动消息先进闭包队列，端口就绪后按序冲刷；不会因为宿主尚未接手而丢失首屏高度。
- **CSP 全模式锁死**：`connect-src blob: data:`、`frame-src 'none'`、`object-src 'none'`、`base-uri 'none'`、`form-action 'none'`；离线模式没有 `'unsafe-eval'` 和任何外部域名；在线模式只列 7 个白名单 CDN，绝不出现通配 `https:`。`img-src` 永远不含通配符，本地图片已由服务端内联成 `data:`。
- **主题变量只允许 `--` 开头的名字**，值里的 `;{}<>` 在写入前被剥掉；热更新只替换 `#pialo-viz-theme` 的内容，不重载文档。
- **外链需要真实手势。** 只有 `isTrusted` 的点击且 `navigator.userActivation.isActive === true` 时才向宿主发 `open-link`；协议限 `http:`/`https:`/`mailto:`。宿主侧 `readVisualizationPortMessage` 再校验一次协议，`javascript:`、`file:`、`pialo-ui:` 一律丢弃。
- **高度与选区都有上限。** 端口消息拒绝非有限、非正、超过 `VISUALIZATION_MAX_HEIGHT`（20 000）的高度，拒绝超长选区与非法矩形；锚点校验失败时降级为“无锚点的选区”，不丢整条消息。
- **独立导出与 `srcdoc` 走不同装配。** 导出文档不带引导脚本、`importmap` 与握手（没有宿主可握手），用离线 CSP 内联壳样式、壳运行时和 `standalone-host-bridge`。

## Decisions

### Why the bootstrap is emitted as a script string rather than shipped in the shell runtime

壳运行时（`packages/ui/viz-runtime/`）是异步加载的模块脚本，执行时片段里的脚本可能已经运行；握手监听必须**先于任何不可信脚本**注册，并且要在解析期就删掉带 `nonce` 的源码。因此引导脚本是 `<head>` 里的第一个可执行内联脚本，由文档装配在服务端字符串模板里生成；壳运行时只负责交互件。

### Why the host listens for `pialo-visualization-ready` on `window` instead of polling the iframe

轮询需要定时器，而仓库禁止在 UI 代码里用 `setTimeout`/`requestAnimationFrame`；同时 `srcdoc` 加载时机不可预测。宿主在写入 `srcdoc` 之前注册一次捕获监听，iframe 在初始化末尾主动广播 ready，两者之间没有轮询窗口。`pialo-visualization-hello` 只用于宿主注册晚于 iframe 初始化的极端情况：`nonce` 匹配时 iframe 重发一次 ready，仍然不做定时重试。

### Why messages are parsed twice, once in the iframe and once on the host

iframe 侧的 `isTrusted` + `source` + `nonce` 检查证明消息来自父窗口而不是片段脚本；宿主侧的 Zod schema 证明消息内容符合协议（高度、矩形、链路协议）。任何一侧都不是另一侧的可信代理：片段脚本能构造任意 `data`，而父窗口也可能被旧版本代码驱动，所以两侧各自校验自己的输入。

### Why the selection anchor tolerates a bad anchor but not a bad rect

没有锚点的选区仍可用于“引用这段文字”的临时菜单；丢锚点只损失高亮回显，丢整条消息会让用户看不到菜单。矩形的负宽高或 `NaN` 会让浮层定位到屏幕外，这是不可降级的输入，因此整条消息被拒绝。

### Why the importmap always exists, even with no modules

固定 `<head>` 顺序让 CSP 与脚本的相对次序可测试、可审查；空的 `{"imports":{}}` 与“没有 importmap”对浏览器等价，但省掉了装配时的条件分支。第一阶段没有 `@pialo/viz/*` 模块，片段只使用内联脚本与壳运行时。

### Why the standalone export reuses the offline CSP instead of the online one

导出文件脱离 Pialo 服务和运行时鉴权，唯一可信的内容是文件自身。允许 CDN 会把“下载一个离线文件”变成“再次信任网络”；离线 CSP 让导出文件在没有网络时行为一致，也不会因为某个 CDN 挂了而变慢或失败。
