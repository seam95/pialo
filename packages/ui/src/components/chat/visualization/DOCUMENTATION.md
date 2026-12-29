# 可视化沙箱装配（`components/chat/visualization`）

## Ownership

本模块拥有沙箱 iframe 的**文档装配、分层 CSP、主题负载与宿主侧通信桥**：

- `visualizationCsp.ts`：分层 CSP 字符串；离线/在线两种模式的唯一来源。
- `visualizationTheme.ts`：把 Pialo `Theme` 转成 iframe 的 CSS 变量（含 OKLCH 派生的 `--viz-series-1..6`）。
- `visualizationBridge.ts`：两端协议——iframe 内的引导脚本（`buildVisualizationBootstrapScript`，含 `window.pialo.widgetState` / `setWidgetState`）、宿主侧的 `awaitVisualizationPort` / `connectVisualizationPort`、端口消息解析与出站消息构造（主题、引用、微件状态）。
- `visualizationDocument.ts`：按固定顺序拼出 `srcdoc` 与独立导出文档。
- `VisualizationFrame.tsx`：内联帧与全屏镜像的界面外壳；工具栏、骨架、提示卡、源码抽屉、宽窄切换、追问确认与独立下载。
- `FollowUpConfirmDialog.tsx`：沙箱追问的宿主确认框；标题截断到 250 字符，prompt 可编辑，取消与发送都由调用方决定。
- `TweakPanel.tsx` / `tweakDiff.ts`：宿主调参面板与结构化 diff。面板把 `tweak-register` 的控件渲染成原生滑块、取色器、开关与下拉框，未提交草稿由 `useVisualizationTweakStore` 按帧保存；`tweakDiff.ts` 产出带 `reference` 的 diff 和给模型的提示词。
- `visualizationFrameModel.ts`：帧的稳定标识 `${messageId}:viz:${refIndex}`、跨虚拟列表记忆高度（上限 500）与下载文件名清洗。

不在这里的：含 effect 的 `useVisualizationDocument` / `useVisualizationTheme` / `useVisualizationWideMode`（`packages/ui/src/hooks/`）、Markdown 围栏的 AST 标记（`packages/ui/src/components/chat/markdown/`）、快照解析（`packages/ui/src/lib/pi/visualize-client.ts`）、资产拉取（`packages/ui/src/lib/pi/visualize-assets.ts`）与壳运行时（`packages/ui/viz-runtime/`）。

## Invariants

- **iframe 永远没有 `allow-same-origin`。** 组件固定 `sandbox="allow-scripts allow-forms"`；本模块假设文档处于不透明源，不读 cookie、不访问父窗口 DOM。
- **`<head>` 顺序固定**：charset → viewport → referrer → `x-dns-prefetch-control` → CSP → `importmap` → 主题层 → 壳样式 → `text/tailwindcss` → `sandboxStorageMarkup` → 引导脚本 → `tailwind-browser.js` → 壳运行时 → 图表预导入（有 `@pialo/viz/charts` 模块时）。CSP 必须先于任何可执行内容；引导脚本必须先于壳运行时和片段里的脚本，才能先注册捕获监听并删除自己。
- **引导脚本先取原生引用，再使用。** 它在初始化时捕获 `Event.prototype.isTrusted`、`MessageEvent.prototype.{source,data,ports}` 的 getter、`stopImmediatePropagation`、父窗口 `postMessage`、`MessagePort` 及其 `prototype` 上的 `postMessage` / `start` / `addEventListener` / `close`、`Reflect.apply` / `Reflect.construct`、`Object.create`、`String.prototype.{trim,slice,replace}`、`RegExp.prototype.test`、`Element.prototype.getAttribute`、`Node.prototype.baseURI`、`URL.prototype.{protocol,href}`、`Highlight`、`CSS.highlights.{set,delete}`、`getSelection`、`Selection.prototype.toString`、`Uint8Array` 的 `byteLength` getter、`navigator.userActivation` 及其原型上的 `isActive` getter（浏览器把它定义在 `UserActivation.prototype`，脚本只认这一种形态，不读实例自有属性）。之后的每次调用都经 `Reflect.apply` 打到这些引用上，不用 `fn.call`（它自身要查可被改写的 `Function.prototype.call`），也不在端口实例上做属性查找：`body` 里的脚本一定早于宿主转交端口执行，重写 `MessagePort.prototype` 就能截获端口。
- **握手在捕获阶段完成，监听常驻。** `message` 监听用 `capture: true`，要求 `isTrusted === true`、`source === parent`、`data.nonce === nonce`、`ports[0] instanceof MessagePort`，随后 `stopImmediatePropagation`。端口建立后不注销监听：后续匹配 `nonce` 的 `hello` / `port` 仍被拦截，页面脚本永远拿不到 `nonce`。再次收到 `hello` 时重发 `ready`，随后到达的新端口替换旧端口，覆盖宿主 cleanup 竞态与重试。伪造的 `MessageEvent`（`isTrusted === false`）一律忽略。
- **`nonce` 不留在 DOM 里。** 引导脚本初始化结束时删除自己的 `<script>` 节点，源码里的 `nonce` 随之消失；随后立即向父窗口发 `pialo-visualization-ready`，不等待 `window.load`，慢字体或图片不阻塞握手。
- **端口建立前的出站消息排队。** 尺寸、选区和滚动消息先进预捕获的 `Object.create(null)` 链表节点，端口就绪后按序冲刷；队列不经过 `Array.prototype`，页面脚本篡改 `push` / `Symbol.iterator` 也拿不到闭包队列。`pendingWrites` 与 `pendingFollowUps` 同样是无原型对象，请求 ID 只读自己的键。
- **CSP 全模式锁死**：`connect-src blob: data:`、`frame-src 'none'`、`object-src 'none'`、`base-uri 'none'`、`form-action 'none'`；离线模式没有 `'unsafe-eval'` 和任何外部域名；在线模式只列 7 个白名单 CDN，绝不出现通配 `https:`。`img-src` 永远不含通配符，本地图片已由服务端内联成 `data:`。
- **主题变量只允许 `--` 开头的名字**，值里的 `;{}<>` 在写入前被剥掉；热更新只替换 `#pialo-viz-theme` 的内容，不重载文档。替换完成后派发 `pialo:set_globals`，图表与微件据此重新读取宿主变量。生成的声明块以 `@layer pialo{:root{…}}` 完整闭合。
- **`Highlight` 接收展开的 `Range` 参数。** `paint` 用预捕获的 `Reflect.construct(Highlight, ranges)` 构造注册项，不经过数组展开（`Array.prototype[Symbol.iterator]` 在 body 脚本之后不可信）；`window.Highlight` 或 `CSS.highlights` 缺失时静默跳过，不中断选区与引用流程。
- **外链需要真实手势。** 只有 `isTrusted` 的点击且 `navigator.userActivation.isActive === true` 时才向宿主发 `open-link`；协议限 `http:`/`https:`/`mailto:`。宿主侧 `readVisualizationPortMessage` 再校验一次协议，`javascript:`、`file:`、`pialo-ui:` 一律丢弃。
- **高度与选区都有上限。** 端口消息拒绝非有限、非正、超过 `VISUALIZATION_MAX_HEIGHT`（20 000）的高度，拒绝超长选区与非法矩形；锚点校验失败时降级为“无锚点的选区”，不丢整条消息。
- **独立导出与 `srcdoc` 走不同装配。** 导出文档不带引导脚本与握手（没有宿主可握手），用离线 CSP 内联壳样式、`text/tailwindcss` 样式表与 `tailwind-browser.js`、壳运行时、`standalone-host-bridge`，以及片段实际导入（或含 `<viz-chart>` 元素时补上）的 `@pialo/viz/*` 模块。模块经 `runtimeFetch` 拉取后写成 `data:` URL，放进导出文档自己的 `importmap`；CSP 的 `script-src` 因此同时允许 `'unsafe-inline'` 与 `data:`。模型按技能用 Tailwind 类名写的片段在下载后必须与聊天里长得一样，内置模块断网也可交互。
- **内联帧才登记划词引用。** 只有非 `readOnly` 的内联帧持有 `[data-html-render]`、`pageQuoteBridge` 注册、`rememberedHeights` 与 `[data-chat-viewport]` 的 `data-has-wide-viz` 计数；全屏 `<Dialog>` 里的 iframe 是镜像，使用独立 `MessagePort`，关闭时不会注销内联注册。镜像不复用内联端口，也不注册 `pageQuoteBridge` / `Tweak` 分组；它的端口只接收主题、微件状态与调参预览。引导脚本按可选 `number` 在 iframe 内挂载 `.tr-chat-quote-capsule` 编号胶囊，点击下划线或胶囊通过 `pageQuoteBridge.notifyPageMarkClick` 把视口坐标交给宿主打开 `ChatQuoteMarkPopover`。
- **非只读镜像可写。** 镜像透传同一份 `onWidgetStateWrite` 与 `onFollowUp`，全屏下交互微件能持久化状态，追问仍走同一个确认框；只读帧两侧都不注册写入回调。
- **预览请求带上引用块的标题与宽窄。** `/preview` 没有消息可读元数据，客户端把引用块里的 `title`、`mode` 放进请求体，`resolveKey` 在预览态也区分二者；否则预览期标题会回退成文件名、`wide` 失效，正式解析到达后又跳变。
- **`entryId` 决定正式解析，流式中闭合的引用块先预览。** 有 `entryId` 时调用 `/resolve`，`entryId` 取 `message.info.entryID`（由 `turn_end.entryId` 回填），绝不向服务端发送前端合成的 `pi:...` ID；没有 `entryId` 且围栏已闭合时调用 `/preview`，只接受 `ready` 响应并渲染 iframe，`missing`、`invalid`、`disabled`、403 和网络错误都保持骨架，不进入提示卡。正式响应到达后替换预览；快照、资产版本和离线策略都相同时沿用现有 `srcDoc`。围栏未闭合时两者都不发。
- **`refIndex` 只由契约决定。** 帧收到的 `refIndex` 来自 `@pialo/contracts` 对未过滤完整 `message.parts` 的逐块计数；帧不解析 Markdown，也不相信围栏 `meta` 里的任何索引。
- **宽画布跟随聊天视口。** `.viz-wide-container` 与放开 `.message-content-text` 裁切的规则共用 `@container chat-viewport (min-width: 52rem)` 且要求根节点没有 `data-chat-width="wider"|"full"`；外扩上限为 `min(64rem, calc(100cqi - 3rem))`，`/btw`、子代理侧栏和窄屏自然回落列宽。`.message-content-text:has(.viz-wide-container)` 在该条件下必须同时放开双轴 `overflow: visible !important` 并配 `display: flow-root`。
- **工具条只在卡片上方那一行被指向时出现，且不带标题。** 宽窄、源码、全屏、下载与 Tweak 按钮位于卡片上方独立预留的一行（高度与工具条相同，加载中也为空行占位）。这一行是独立的 `group/toolbar` 热区，只在细指针下响应 hover：指针进入该行后延迟 150ms 淡入，离开后延迟 400ms 淡出，停在卡片内容上不会显示；减少动态效果时无过渡和延迟。工具条内出现 `:focus-visible`、桌面端 Tweak 弹出层展开（只认 Tweak 触发按钮的 `[data-tweak-trigger][aria-expanded="true"]`）时立即出现。粗指针设备在行尾常驻一个 `⋯` 按钮（`aria-expanded` 与 `aria-controls` 指向工具条），点开把 `data-open` 置为 `true` 才显示整排操作；收起时工具条在粗指针下 `display: none`，不占行尾位置，也不依赖 hover。工具条只放图标，不放标题。这一行不覆盖 iframe 内容。
- **内联帧与全屏镜像保持透明无框，视口高度层不带边框和内边距。** 只有加载骨架与提示/错误卡保留卡片边框和背景；正常渲染的 iframe 直接透出宿主背景，`[data-visualization-viewport]` 只承载测量高度，使内嵌 iframe 的实际高度严格等于上报内容高度。
- **iframe 高度可随内容回缩且不在溢出内容上振荡。** `measure()` 在 `document.body` 尚未解析时不提前上报，避免加载期把高度压成 120px；计算内容高度时把未裁剪 `body` 的溢出底边（`body.scrollHeight` 经 `bodyRect.top` 与缩放换算）纳入 `contentHeight`，仅在 `root.scrollHeight > root.clientHeight` 时提升到 `root.scrollHeight` 并锚定对应的内容高度，避免根元素 `scrollHeight` 被视口托底导致无法回缩，也避免溢出元素触发扩高与回缩之间的振荡。
- **握手失败会降级。** 端口 8 秒内未建立时中止该次握手（注销 window 上的捕获监听，避免迟到的 ready 把端口交给无人持有的 `port1`）、进入错误卡并允许重试；骨架不会永久挂起。
- **自导航按每帧的 `load` 次数识别。** 一个装配好的 iframe 只应有一个自身装载，第二个及以后的 `load` 说明帧换了文档，宿主用新的 `key` 以同一份快照重建帧。判定抽成纯函数 `loadMeansNavigation(loads)`，不绑定 ready 的先后：实测同一个 Chromium 轻量文档是 `load → ready`，带壳文档（18 KB 样式加 287 KB Tailwind）在 Electron dev 窗口里是 `ready → load`。状态更新走 `queueMicrotask`（`load` 可能在提交阶段同步触发），重建次数按每份快照上限 2 次封顶。
- **跨源自导航在桌面端由 Electron 先拦，浏览器端只能事后恢复。** 桌面主进程的 `will-frame-navigate`（`preview-frame-navigation.mjs`）对不透明源子帧只放行 `about:` / `data:` / `blob:`，任何 http(s) 目标一律 `preventDefault`，请求不出进程也不会产生 `load`（实测：`http://localhost:5499/leak?d=1` 在 14 秒内没有到达本地服务器）。Web 与移动端没有这层网：`navigate-to` 已被浏览器弃用，`sandbox="allow-scripts allow-forms"` 也不阻止帧导航自己，所以不透明源帧自导航到 http(s) 无法被 CSP 或宿主阻止，宿主侧只能在导航之后恢复。
  重建路径实测（Electron dev，目标 `data:text/html,<h1>navigated</h1>`，每次装载 1.2 秒后再导航）：第二个 `load` 后 `frameKey` 从 0 升到 1、再升到 2，每次重建后 `phase` 回到 `ready`、`connected` 恢复、`revealPageAnchor` 仍返回 `true`。第三次导航时已达 `MAX_SNAPSHOT_REBUILDS`（2），不再重建：帧停在被导航到的文档上，组件仍报 `ready`（`connected` 保持 `true`），此后需要重新打开会话才能回到快照。整个过程没有循环：事件在最后一次 `load` 之后停止，`renders` 与 `frameKey` 不再变化。
- **端口跨 `<React.Activity>` 保活。** 隐藏只移除消息监听，不关闭已握手端口；iframe 仍在文档中时重新显示只重新挂载监听并补发主题、引用标记、微件状态和待处理定位。
- **微件状态在沙箱内先校验再乐观更新。** `setWidgetState` 只接受 `{ modelContent, privateContent }` 对象，值必须是有限数字、字符串、布尔、`null`、数组或普通对象，拒绝 `undefined`、`NaN`、`Infinity`、函数、Symbol、图片附件与循环引用，序列化后不超过 16 KiB；合法调用先更新 `window.pialo.widgetState` 并派发 `pialo:set_globals`（`detail` 仍只带主题变量），再经端口发 `widget-state-write`。宿主确认后 resolve `true` 并把它记为最后确认状态；拒绝或 30 秒未确认时，只有页面当前状态仍是这次写入的值才回滚到最后确认状态并再次派发 `pialo:set_globals`，随后 reject。较旧的失败不会覆盖较新的乐观值、已确认状态或宿主推送。
- **宿主下发状态是幂等重放。** `widget-state` 消息用宿主记录替换沙箱状态并派发 `pialo:set_globals`；冷启动握手后宿主最多等 300 ms 让会话状态列表就绪，再发第一份快照，之后每次记录变化都会重放。全屏镜像用自己的端口收到同一份快照，关闭它不会触发 `tweak-dispose` 或引用注销。
- **调参草稿不随帧卸载消失。** `useVisualizationTweakStore` 按 `runtimeKey + vizKey` 保存分组、已调值与活动变体；内联帧在挂载时经 `useVisualizationTweakSession` `observe`，全屏镜像只读快照、不调该 hook，卸载只减挂载计数。软容量 32，超出时按最久未使用驱逐 `mounted === 0` 的条目，挂载中的帧永不驱逐。
- **预览是受控重放。** 每次 `edits` 变化都经端口发完整的 `tweak-preview`；沙箱把值写回目标并调用 `onChange`。打开全屏镜像时同一份 preview 重放给镜像端口；镜像不注册 `tweak-*`，所以关闭它不会移除内联帧的分组。
- **面板是非模态的。** 桌面端用 `Popover.Root modal={false}`，没有遮罩，画布可以继续交互；关闭只靠触发按钮、Esc 或面板外的 DOM 焦点（iframe 内的 `pointerdown` 不冒泡到父文档，`focusout` 的 `relatedTarget` 为 null，这两点由测试固定，库升级若改变其一就会变红）。移动端用 `MobileOverlayPanel` 底部 Sheet。桌面触发按钮与同行按钮一样包在 `ButtonTooltip` 里，不再只有原生 `title`。
- **调参面板只作用于可见分组。** 面板渲染、改动计数、Reset 与 Apply 都只看 `visible === true` 的分组；隐藏变体里的草稿不会在另一变体里被提交或清除。Reset 把可见控件的草稿写回初始值而不是删键：只要隐藏分组还有草稿，预览就不为空，而沙箱对部分预览只更新出现的控件，删键会让画布停在旧值。等于初始值的草稿不算改动，Apply 仍禁用，提交的 diff 也不含它们。范围控件旁显示当前值与 `unit`（`tabular-nums`）。
- **面板收起或可见分组变空时释放对比。** “按住对比原版”只在面板开着且至少有一个可见分组时生效；关闭面板、无可见分组或应用改动都会把 `comparingOriginal` 复位，避免草稿被一段看不见的对比状态挡住。
- **应用改动先关面板。** “发送改动”由帧打开 `FollowUpConfirmDialog`，面板在宿主接受请求（`sent`）或静默取消（`cancelled`）时关闭，确认框不会叠在调参面板上；追问冷却期内宿主返回 `rejected`，面板保持打开让用户看到什么都没发生，而不是悄悄消失。
- **草稿只认自己的键。** `edits` 是普通对象，`tweakDiff.ts` 用 `Object.hasOwn` 读取，`constructor`、`toString` 这类继承属性名不会被当成用户改过的值；控件 id 仍由契约层的安全标识符校验。
- **应用改动复用追问确认流。** `formatTweakDiffPrompt` 生成标题、带 `reference` 的逐项变更和 diff 数组；面板的“发送改动”走 `useVisualizationFollowUp`，用户确认后才以 `followUp` 提交。只读帧把发送按钮设为 `disabled`，并在控件上禁用编辑。
- **Tweak 消息由桥转发，宿主再校验一次。** 沙箱 `tweak-register` / `tweak-update` / `tweak-dispose` 经端口到达；宿主用 `validateTweakRegistration` 校验注册载荷，非法载荷整条丢弃，`tweak-preview` 由宿主发回沙箱。
- **追问必须经过用户手势和宿主确认。** 沙箱 `sendFollowUpMessage` 先检查 `navigator.userActivation.isActive`，再经端口发 `follow-up`；宿主同一帧只保留一个待确认请求，成功发送或用户取消后 3 秒内拒绝新的请求（`canStartFollowUp`）。取消返回 `cancelled`，冷却/超限返回 `rejected`，真实发送失败返回 `failed`，只有 `failed` 弹一次错误；沙箱只拿到 `sent` 布尔值。会话切走只停止确认流，已经发出的请求仍会到达助手，界面不能显示成“未发送”。
- **追问的用户气泡只显示 prompt。** 确认后经 `piClient.sendMessage` 以 `delivery: 'followUp'` 提交，`displayText` 与 `text` 都是用户编辑后的 prompt；可选的 `context` 只进入模型正文，带非指令声明头且 `<` 转义成 `\u003c`。流式期由服务端 `session.followUp` 排队，空闲期直接起回合。
- **只读视图只读。** `readOnly` 的内联帧与镜像不注册 `onWidgetStateWrite` 与 `onFollowUp`；沙箱发出写入时宿主回 `ok: false`，`setWidgetState` 回滚并 reject，页面看到的是失败而不是静默丢弃。

## Decisions

### Why the bootstrap is emitted as a script string rather than shipped in the shell runtime

壳运行时（`packages/ui/viz-runtime/`）是异步加载的模块脚本，执行时片段里的脚本可能已经运行；握手监听必须**先于任何不可信脚本**注册，并且要在解析期就删掉带 `nonce` 的源码。因此引导脚本是 `<head>` 里的第一个可执行内联脚本，由文档装配在服务端字符串模板里生成；壳运行时只负责交互件。

### Why the bootstrap keeps its handshake listener after the port arrives

一期在拿到端口后注销了 `message` 监听，但宿主 cleanup 可能在发出 `port2` 之后才丢弃 `port1`。此时 iframe 已经注销监听，下一次 `connect()` 重发的 `hello` 无人应答，正常卡片会挂到 8 秒超时；页面脚本还能收到带 `nonce` 的 `hello` 并伪造 `ready` 骗取新端口。监听常驻并继续 `stopImmediatePropagation` 后，`nonce` 不再进入页面的监听器；`hello` 仍可重新走一次 `ready`→`port`，新端口替换旧端口，重试和竞态都能恢复。

### Why the pre-handshake queue is a null-prototype linked list

页面脚本在宿主回传端口前同步执行。旧实现用 `queue.push`，篡改 `Array.prototype.push` 就能拿到闭包里的数组引用并塞入伪造的 `open-link` / `follow-up`。链表节点由预捕获的 `Object.create(null)` 创建，入队只写自有属性，冲刷只顺着 `next` 走；页面既拿不到节点，也无法通过 `Array.prototype` 影响队列。`pendingWrites` / `pendingFollowUps` 使用同一种无原型对象，避免 `Object.prototype` 上同名键被误当成待处理请求。

### Why widget state rollbacks target the last confirmed state

两次 `setWidgetState` 并行时，较旧写入的失败或超时不能把页面回滚到它开始时的快照：那会覆盖较新的乐观值，也会覆盖之后到达的宿主推送。沙箱因此保存一份“最后确认状态”：宿主回 `ok: true` 或推送 `widget-state` 时更新。失败或超时只在页面当前状态仍是这次写入的值时才回滚，且回滚到“最后确认状态”而不是“上一个本地乐观值”——否则两次都失败时页面会停在第一次的乐观值上，并向页面广播这个从未被保存的值。其余失败只 reject。

### Why the highlight entry is constructed with `Reflect.construct`

CSS Custom Highlight API 的构造函数只接受展开的 `Range` 参数，传数组会抛 `TypeError`。直接用 `...ranges` 又会走 `Array.prototype[Symbol.iterator]`，而 body 脚本可以改写它。预捕获的 `Reflect.construct(Highlight, ranges)` 既传变长参数，也不经过数组迭代器；`Highlight` / `CSS.highlights` 缺失时直接跳过。

### Why the host listens for `pialo-visualization-ready` on `window` instead of polling the iframe

轮询需要定时器，而仓库禁止在 UI 代码里用 `setTimeout`/`requestAnimationFrame`；同时 `srcdoc` 加载时机不可预测。宿主在写入 `srcdoc` 之前注册一次捕获监听，iframe 在初始化末尾主动广播 ready，两者之间没有轮询窗口。`pialo-visualization-hello` 只用于宿主注册晚于 iframe 初始化的极端情况：`nonce` 匹配时 iframe 重发一次 ready，仍然不做定时重试。

### Why messages are parsed twice, once in the iframe and once on the host

iframe 侧的 `isTrusted` + `source` + `nonce` 检查证明消息来自父窗口而不是片段脚本；宿主侧的 Zod schema 证明消息内容符合协议（高度、矩形、链路协议）。任何一侧都不是另一侧的可信代理：片段脚本能构造任意 `data`，而父窗口也可能被旧版本代码驱动，所以两侧各自校验自己的输入。

### Why the selection anchor tolerates a bad anchor but not a bad rect

没有锚点的选区仍可用于“引用这段文字”的临时菜单；丢锚点只损失高亮回显，丢整条消息会让用户看不到菜单。矩形的负宽高或 `NaN` 会让浮层定位到屏幕外，这是不可降级的输入，因此整条消息被拒绝。

### Why the importmap always exists, even with no modules

固定 `<head>` 顺序让 CSP 与脚本的相对次序可测试、可审查；空的 `{"imports":{}}` 与“没有 importmap”对浏览器等价，但省掉了装配时的条件分支。第一阶段没有 `@pialo/viz/*` 模块，片段只使用内联脚本与壳运行时。

### Why tweak drafts live in a module store and not in the frame component

`LegendList` 会卸载滚出视口的消息行，虚拟列表重挂载后组件状态归零。调参值放在 `runtimeKey + vizKey` 索引的 store 里，卸载只减引用计数；全屏镜像与内联帧读同一份草稿，开关弹窗不会产生第二套值。软容量驱逐跳过挂载中的条目，避免“挂载 → 被驱逐 → 下一帧重建”的循环。

### Why the compare button sends an empty preview instead of a second value set

沙箱只认识一份“当前预览”。按住对比时发空预览，`Tweak` 按初始值还原并调用 `onChange`；松开后重新发送草稿。若对比走另一套标记，模型侧脚本和页面脚本都要多一个状态位，而用户真正要的只是“暂时看原样”。

### Why the follow-up confirmation lives in the host and not in the page

页面脚本可以先检查手势，但无法证明自己属于用户正在看的会话，也无法阻止自动脚本在点击后刷屏提问。宿主知道当前激活会话、是否只读、是否已有待确认请求，并在用户确认后用自己的发送通道提交；页面只拿到一个布尔结果。确认框放在宿主也让 prompt 以普通文本编辑，不需要页面自己实现一套可访问的对话框。

### Why the widget state lives in the sandbox and only the host persists it

页面脚本在点击、筛选和选择变化时立即需要新的状态值，等一次 WebSocket 往返会让控件回跳。沙箱先改 `window.pialo.widgetState` 并派发 `pialo:set_globals`，宿主只负责确认持久化；失败时回滚到上一份值并再派发一次，所以页面看到的最终状态与服务端一致，而不是两个来源各说各话。

### Why the first state snapshot waits at most 300 ms

状态列表与会话帧同时加载，握手通常先完成。如果立即发一份空状态，页面会在几毫秒后收到真实状态并重绘，用户会看到一次闪烁；无限等待又会让一个慢请求拖住首屏。300 ms 覆盖正常本地读取，超时后先发当时的值，状态到达后由记录变化的 effect 再重放一次。

### Why the inline frame keeps its port across Activity instead of re-handshaking

`<React.Activity>` 隐藏会话时运行 effect cleanup，但 iframe 不重新加载，因而不会再发 `pialo-visualization-ready`。如果 cleanup 关闭端口，切回会话后桥接就永久失联。组件把 `MessagePort` 与 iframe 元素绑定缓存，cleanup 只解绑监听；只有 iframe 真正离开文档（元素 `isConnected === false`）或 `srcDoc`/iframe 被替换时才关闭旧端口。重新显示时重挂监听并补发主题与引用标记，通信不需要第二次握手。

### Why the fullscreen mirror gets its own port and no quote registration

镜像 iframe 有自己的 `contentWindow`，所以必须用自己的握手换端口，并复用内联帧文档里的 `nonce`（同一份 `srcdoc` 广播的是同一个 `nonce`，镜像另生成一个就永远握不上手）。但它不是消息行的一部分，没有可归属的 `partId` 锚点。若它注册 `pageQuoteBridge`，关闭弹窗时会注销内联帧的注册，或让同一条引用指向一个已消失的页面。因此镜像复用内联帧的写状态与追问回调，但不注册引用与 `Tweak` 分组，内联帧独占引用注册。

### Why the wide canvas is a container query and not a message-column class

聊天列始终停在 48rem；只有可视化向外扩，不能让正文、代码块和导航条一起变宽。容器查询读取聊天视口宽度，因此 `/btw`、子代理侧栏和手机自然不满足 `52rem`，无需按会话类型分支。根节点已有 `wider`/`full` 聊天宽度时也不外扩，避免和用户选择的列宽叠加。

### Why the wide canvas releases both overflow axes on the same container query

`AssistantMessageBody` 给 `.message-content-text` 挂了 `overflow-hidden`。如果只覆盖 `overflow-x: visible` 而保留 `overflow-y: hidden`，CSS 规范会把 `overflow-x` 强制算成 `auto`，让正文容器变成与列宽相等的横向滚动容器；宽画布的负 `margin-inline` 会把左侧标题拉进负坐标不可滚区域直接切掉，右侧溢出则会撑出一条横向滚动条。改为在 unlayered 的 `@container chat-viewport (min-width: 52rem)` 下同时设置 `overflow: visible !important` 与 `display: flow-root`（保持 BFC 外边距隔离），既压过 Tailwind `.overflow-hidden` 和触屏下 `mobile.css` 的 `!important` 覆盖，又避免旧的 `@media (min-width: 768px)` 在界面缩放调小时与 `52rem` 阈值脱节。

### Why the resolve request carries no title or mode

`/visualizations/resolve` 的正常答案是 `turn_end` 固化下来的不可变快照，标题与宽窄以快照记录为准；请求里的 `title`/`mode` 只在懒补写快照时作为元数据使用。客户端签名只传 `path` 与 `refIndex`，防止后续回合的工作文件覆写历史消息的展示元数据。

### Why the download button is busy-locked while the export is assembled

一次导出要经 `runtimeFetch` 拉取模块、编码 `data:` URL 并组装整份文档；双击会并行写两个文件，失败时也会弹两次提示。按钮在导出期间禁用，另用一个 ref 在同一 tick 内拦住第二次点击，保证一次点击只写一个文件。

### Why module collection ignores strings and comments

片段里的示例字符串经常包含 `import '@pialo/viz/...'` 的字面量。用正则直接扫全文会让 UI 去请求一个不存在的模块，整帧变成错误卡；导出也会多内联无用的 700 KB 资产。收集器先剥掉脚本之外的 HTML 注释，再用词法扫描器跳过字符串、模板字符串、注释和正则字面量，只认真实的静态与动态导入。

注释剥离与共享契约 `vizFragment.ts` 用同一套 HTML5 规则：`<!-->`、`<!--->` 是完整注释，注释在 `-->`、`--!>` 中先出现的一处结束，开标签大小写不敏感且 `script` 后面必须是词边界，所以 `<scripting>` 不会被当成脚本的开头。`script`、`style`、`textarea` 整块保留，`<style>a<!--b</style>` 里的 `<!--` 吞不掉后面脚本的开头。

### Why the module scanner is a hand-written lexer

导出装配跑在渲染进程里，那里没有 JS 解析器；`check-viz.mjs` 在用户机器上只能 `import 'node:*'`。共享契约 `vizScriptCode.ts` 识别静态与动态导入、模板表达式和全局库引用，构建时把它编译进校验器。命令行另保留内置模块校验逻辑，`check-viz.test.ts` 和 `exportModules.test.ts` 用相同的片段约束两端行为。

扫描规则按模块脚本的常见写法定：`export` 声明在行尾或分号结束，无分号的 `export const x = 1` 的下一行就是新的语句；花括号里的 `from` 是一个名字，例如 `export { run as from }`，只有深度为 0 的 `from` 后面才是说明符；`/` 的前面是运算符、左括号或 `return`、`if` 这类关键字时开始一个正则字面量，否则是除号，误判的正则最多吞到行尾；`export const load = () => import("x")` 里的动态导入交给外层继续识别。

`exportModules.ts` 用契约的 `VIZ_MODULE_SPECIFIER` 放行说明符，`visualize-assets.ts` 再用同一份契约校验并按 `VIZ_MODULE_ASSET` 取文件名。未发布的模块不进入 `importmap`，片段里那一段脚本在浏览器中解析说明符失败，聊天与导出本身不受影响。

### Why the standalone export inlines only the modules the fragment imports

下载文件要能直接双击打开，因此模块不能依赖 `/api/viz-assets/`；把全部模块都内联又会让每个文件多带上百 KB 的无用代码。`collectUsedVizSpecifiers` 只扫描 `<script type="module">` 中的真实静态与动态导入，忽略注释和普通字符串，导出时按这份清单从版本目录拉取并转成 `data:` URL。`srcdoc` 装配复用同一份清单，聊天内与下载后的模块集合因此一致。

### Why a `<viz-chart>` element pre-imports the charts module

模型照文档写 `<viz-chart>` 加一段 JSON 时最容易漏掉 import；漏了元素就不会升级，页面只剩空白。`collectUsedVizSpecifiers` 因此把剥掉注释后出现的 `<viz-chart>` 开标签视为对 `@pialo/viz/charts` 的导入，装配层在壳运行时之后追加 `<script type="module" data-pialo-charts>` 预导入，`check-viz --export` 做同样的补全。被否掉的做法是让壳运行时用动态 `import()` 加载：`vite.viz-assets.config.ts` 会拒绝任何带动态导入的产物，而且壳运行时不该知道片段里有哪些模块。

### Why a streaming frame previews and then swaps in the settled snapshot

等 `turn_end` 让一张 20 KB 的卡片在整段回复期间只显示骨架，而模型写完文件、校验通过时用户已经可以看它。`/preview` 用会话工作目录里的当前文件先渲染，只接受 `ready`，不写快照也不进索引；`turn_end` 后 `/resolve` 的正式快照到达时比较 `snapshotId`、资产版本和网络策略，三者相同就沿用现有 `srcDoc`，避免相同内容被打回骨架再加载一次。被否掉的做法一是在前端合成 `pi:` 开头的 id 去调 `/resolve`，服务端无法拿已落盘消息核对引用；二是让 `/resolve` 在预览里放宽权限，那会把索引的权威性搅乱。

### 为什么导出只放行未能嵌入的脚本来源

聊天、下载和命令行共用同一份脚本清单。在线时显式引用优先，脚本中使用的 Chart.js 4 和 D3 7 在正文前按需补齐。离线模式拒绝这些依赖。下载优先把外部脚本编码为数据 URL，保留标签顺序与完整性校验。每次最多尝试 8 个脚本，每个上限 2 MiB，合计等待 8 秒。加载失败、超限或依赖其他模块时保留链接并提示需要联网。仅在导出文件的 `script-src` 中追加仍需联网的白名单来源，其他指令沿用离线策略。

### Why the follow-up cooldown also counts a cancel

用户取消后再点一次发送，与连续点发送一样会让助手收到一串重复追问。冷却从“用户决定结束这次确认”开始计，而不是只从真正发出开始；但 `active` 变化或组件卸载造成的静默关闭不算，否则切走再切回会无谓地挡住下一次追问。

### Why the bubble text and the model prompt are separate fields

模型需要英文、稳定的指令与参考数据；聊天气泡属于界面，必须跟随用户语言。`displayText` 只进入 `piClient.sendMessage` 的气泡字段，`prompt`/`context` 进入模型上下文，两者不会因为翻译而改变注入内容。用户编辑确认框里的文字时，`displayText` 被清空，气泡重新以编辑后的文本为准。

### Why reference data is capped in UTF-8 bytes

`JSON.stringify` 的长度按 UTF-16 代码单元计，中文、emoji 与转义序列的字节数都不同；服务端与沙箱按 UTF-8 字节校验同一份上限，才不会出现宿主接受、服务端拒绝或反之。超限在打开确认框前拒绝，避免用户确认一份注定失败的数据。

### Why a repeated tweak group id falls back to a generated one

`groupId` 是宿主面板移除分组、回放预览的键。两个容器共用同一个 `id` 时，后注册的会覆盖前一个的预览与 dispose 目标。页面作者给容器起了重复 id，生成 `group-N` 只改变宿主侧标识，不触碰页面 DOM，既保留作者意图又避免互相干扰；契约层同时拒绝一份注册里的重复 id，让问题在注册时暴露。

### Why the host API is frozen before the fragment runs

片段与宿主共享同一个 window；页面脚本可以无意或恶意地改写 `window.pialo` 或 `pialo.tweak` 的方法，让后续每次点击都走错路径。启动脚本在片段执行前冻结 API 并以不可配置属性发布，页面的写入静默失败（严格模式下抛错），宿主因此始终调用自己安装的那一份实现。

### Why `setWidgetState` requires a top-level object

页面可能把任意 JSON 值传给全局 API；顶层是数组、字符串或数字时，宿主没有稳定的 `modelContent` / `privateContent` 语义，写入后既不能合并也不能回灌。整个载荷必须是 `{ modelContent, privateContent }` 对象，非法调用在沙箱内 reject，页面看到的是明确失败而不是被宿主悄悄丢掉一半状态。

### Why `tweak-dispose` carries a `groupId`

同一页面可以有多个 `Tweak` 容器，每个容器有自己的分组与预览。只发“销毁”无法知道该移除哪一个分组；带上 `groupId` 后宿主只删除对应容器的控件与草稿，其他容器保持挂载状态。

### Why the tweak entry is a non-modal popover or sheet instead of a dialog

调参入口属于某一帧，不属于整个会话；把它放进帧工具栏，用户看到的就是“调整这个页面”。旧实现是全屏遮罩的 `<Dialog>`：拖滑块或按住对比时，遮罩盖住下面的画布，实时预览失去意义。桌面端改成锚定工具栏按钮的 `@base-ui/react/popover`（`modal={false}`，无遮罩，实心浮层加 1px hairline，宽 300px），开着面板也能直接点画布里的 `.viz-carousel` 切变体；窄屏改成限高 45vh 的底部 Sheet，复用移动端遮罩面板的关闭与回退行为。应用改动先收起面板再开确认框，避免两层弹窗叠加。

### Why the tweak panel resets the compare state when it closes

“按住对比原版”把预览换成空对象，松开才恢复。面板被外部关闭（点画布、Escape、切走）时指针松开事件可能不会到达按钮，草稿会停在“对比原版”的预览上。面板收起或可见分组变空时强制复位，预览立即回到已调值；用户下次打开看到的是自己的草稿，而不是一个无法解释的初始态。

### Why the follow-up cooldown is three seconds

确认框是模态的，用户连续点击只会产生重复的确认流程；三秒覆盖一次“打开、取消、再次点击”的操作时间，又不会让真正的第二次追问等太久。冷却从发送或取消开始计，静默关闭不计，原因见上一节。

### Why `resend` exists on the tweak bridge

`<React.Activity>` 隐藏再显示、iframe 重挂或宿主补发状态时，页面里的 `Tweak` 实例不会重新构造，但宿主的控件列表可能已经丢失。`tweak-resend` 让宿主请求每个容器重新注册一次（`publishQuiet('register')`），不改变页面草稿，也不触发新的 `onChange`；它只在桥接恢复时使用。

### Why the toolbar fades in on a reserved row above the card

工具条最初做成绝对定位浮层盖在卡片右上角，但原型卡片自己的顶栏按钮就在那里，鼠标移上去会把它们挡死。现在卡片上方始终留出一行与工具条同高的空间：没有就绪内容时是空行，就绪后放入工具条并默认 `opacity-0`。热区只取这一行，细指针 hover 进入 150ms 后淡入、离开 400ms 后淡出，指针停在很高的卡片内容上不会一直挂着；键盘聚焦与 Tweak 弹出层展开立即显示。粗指针没有 hover，行尾常驻一个 `⋯` 开关展开整排操作，收起时工具条在粗指针下 `display: none`，不占行尾位置也不依赖鼠标离开。延迟用 CSS 过渡实现，不引入计时器，减少动态效果时直接取消过渡。被否掉的做法：整卡 hover 会让工具条一直显示；常驻标题栏静止时多出一行文字和按钮；浮层覆盖会进入卡片自己的可点击区域。

### Why the visualization frame renders borderless and transparent instead of inside a bordered card

模型生成的图表、原型窗口与壳注入的轮播栏各自拥有边界与阴影，在聊天流或全屏弹窗里额外包一层无内边距的 `border border-edge bg-card` 外框会导致内容贴边、圆角裁角和同色框套框。同时样式表默认使用 `box-sizing: border-box`，把边框和测量高度放在同一个视口节点上还会让内嵌 iframe 矮 2 像素并锁存触控板纵向手势。去掉正常渲染态的外层卡片框后，iframe 直接透明融进聊天背景与弹窗留白区，视口层始终零边框、零内边距；仅在加载骨架与缺失/错误提示卡上保留卡片边框，区分系统状态与正文。
