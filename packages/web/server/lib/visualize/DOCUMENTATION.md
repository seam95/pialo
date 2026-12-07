# 可视化存储与解析（`server/lib/visualize`）

## Ownership

本模块负责会话托管的可视化片段：会话工作目录、不可变历史快照、分叉克隆和授权解析接口。

- `store.ts` 拥有磁盘布局、快照索引、按会话串行写队列、源文件安全校验和本地图片内联。
- `fragment-validator.ts` 判定一段 HTML 是否是可嵌入的片段。
- `routes.ts` 拥有 `POST /api/pialo/sessions/:sessionId/visualizations/resolve` 的入参校验、状态码与路由级 body parser。
- `assets-routes.ts` 拥有 `GET /api/viz-assets/:version/:asset`：解析资产根目录、校验版本与文件名、返回明文 JS/CSS 和不可变缓存头。
- `check-viz.test.ts` 归这里（Task 4 起），脚本测试不放进 `server/built-in-skills/`。
- 网络策略（离线锁）在 `../security/visualize-policy.ts`；模型可见的技能文档与触发提示词在 `server/built-in-skills/visualize/` 与 `../pi/extensions/visualize.ts`；快照在什么时候触发、把哪条消息算作一轮，由 `../pi/` 的宿主层决定。

## 磁盘布局

```text
<dataDir>/visualizations/
├── sessions/<sessionId>/<file>.html       模型可增量编辑的工作副本
├── snapshots/<sessionId>/index.json       "${entryId}:${refIndex}" -> SnapshotRecord
├── snapshots/<sessionId>/<sha256前16位>.html
└── states/<sessionId>.json                三期：微件持久化状态
```

路径里没有日期分段，所以跨午夜继续编辑同一文件仍落在同一个位置。

## Invariants

- **会话 id 与 entry id 先过白名单。** `VISUALIZATION_SAFE_ID` 不允许 `..`、前导或结尾的点，拼接路径因此不会逃出 `visualizations/`。不合法的会话 id 直接抛 `VisualizationStoreError`，不落盘。
- **快照是历史消息的唯一来源。** 索引命中后只读 `snapshots/<sessionId>/<id>.html`，绝不再读工作副本；工作副本在第 2 轮被覆盖不影响第 1 轮。已固化过的 `${entryId}:${refIndex}` 在再次固化时直接跳过，所以迁移工作树时把整条分支传进来也不会用新内容覆盖旧快照。
- **同一会话的索引写入串行。** 每个会话一条 promise 队列，`index.json` 的读改写整体在队列内完成，并发 `turn_end` 不丢条目。队列空闲后从表里移除，长会话集合不会无限增长。
- **单条失败只影响这一条。** 一个引用失败（符号链接、越界、超限、非法 fragment）只让它的快照缺失，同一条消息里的其他引用照常固化。
- **源文件校验先于读取。** `lstat` 拒绝符号链接，`realpath` 必须落在 `sessions/<sessionId>/` 或授权项目目录内，读文件用 `O_NOFOLLOW`，读取后再按实际字节数复核 1 MB 上限。会话工作目录本身也要求两级都不是链接：`lstat` 不是符号链接，且 `realpath` 等于 `realpath(visualizations/) + sessions/<sessionId>`，否则受控根会跟着链接漂移到别处。越界与符号链接是 `forbidden`（路由回 403），超限、非 UTF-8、整页 HTML 是 `invalid`（回 200 的降级状态）。
- **只有助手消息能固化和解析快照。** `turn_end` 只取分支里的助手消息，`/resolve` 懒补写时也要求 `role === 'assistant'`；用户粘贴的围栏既不会落盘，也不会被当成引用。
- **快照内容寻址。** 文件名是快照 HTML 的 `sha256` 前 16 位，同一份内容只写一次；克隆时按快照 id 复制文件，索引条目换成目标会话的 entry id。
- **图片内联遵守单页预算。** 复用 `fitRenderPageImages` 的 25 MiB 页面预算与 `inspectLocalImage` 的 10 MiB 单图上限；只有 `ready` 的图片读成 `data:` URI，其余记进 `hiddenImages` 并保留原始标记。
- **资产目录按部署位置解析，并跳过没有资产的候选。** 先看 `PIALO_DIST_DIR/viz-assets/<version>`，不存在再看 `webPackagePaths.dist/viz-assets/<version>`：Electron 在 dev 与打包态都注入 `PIALO_DIST_DIR`，而 dev 的 `resources/web-dist` 里通常没有 viz 资产，逐目录探测让同一条路由在两种布局下都能取到文件。
- **资产路由只认当前版本与已知扩展名。** 版本号必须等于 `VIZ_ASSETS_VERSION`，文件名只允许 `*.js`/`*.css`，任何含 `/`、`..` 或以点开头的路径在拼接前就被拒绝。响应显式声明 `Content-Encoding: identity`，因为 Private Relay 以 `Accept-Encoding: identity` 转发，不能返回预压缩字节。
- **校验脚本只能依赖 `node:*` 与自身。** `check-viz.mjs` 在打包态从 `Resources/built-in-skills/visualize/scripts/` 运行，旁边没有 `node_modules`；任何裸导入都会在用户的机器上变成 `ERR_MODULE_NOT_FOUND`，而 dev、测试与类型检查都不会发现。新增依赖前先把它内联，或改用 `node:` 内置模块。
- **删除会话清理三个目录。** `removeSession` 删除 `sessions/<id>`、`snapshots/<id>` 与 `states/<id>.json`；迁移目录时不删除快照，因为快照记录的是当时的源路径，与工作副本位置无关。删除本身排在该会话的写入队列里执行，等在途的固化和懒补写结束后才 `rm`，否则 `writeIndex` 会在删除之后把 `snapshots/<id>/index.json` 重新建出来。子代理 fork 克隆到 `snapshots/<childSessionId>/` 的快照由 `subagents remove` 一并清理。 队列的清理只由 `serialized` 自己在「队尾」时做；`removeSession` 外层不再无条件 `queues.delete`，否则删除期间迟到的固化会把在途 tail 丢掉、后续写入不再排在它后面。

## Decisions

### Why the resolve route mounts its own JSON body parser

`core-routes.ts` 只给白名单 `/api/*` 路径挂全局 body parser。新路由不在名单里，不挂 `express.json` 时 `req.body` 永远是 `undefined`，所有请求都会以 400 结束。路由级 `express.json({ limit: '64kb' })` 与参数体量匹配，也不会把别处的请求体限制改掉。

### Why a snapshot miss checks the message again before capturing

索引是快照的权威来源，但首次展示发生在快照存在之前。这时必须证明“这条 entry id 的消息确实引用了这个路径”，否则任何持有会话令牌的请求都可以让服务端读取工作目录里的任意文件。因此未命中时重新读持久化消息、按未过滤的 `text` 块顺序取 `refs[refIndex]` 并与请求路径逐字比较，一致才走捕获；不一致是 403。

### Why the index is flat per session and not per day

按日期分目录会让同一份工作文件在午夜之后出现在新路径上，模型引用旧路径时解析失败。扁平目录让路径在整段会话里稳定，快照另有目录存放，两者互不影响。

### Why a corrupt index reads as empty

快照文件名只有哈希，没有元数据，索引是唯一的映射来源。读到损坏的索引时保留文件不动、按空索引处理并在日志里留一条 warn，下一次写入会用当时已知的条目重建；把读失败伪装成“没有可视化”只影响那一个会话的展示，删除会话会把目录整体清掉。

### Why the store takes the Pi host's message reader

`resolveForMessage` 需要在未命中快照时核对持久化消息。把读取器作为依赖传入，而不是让存储模块自己打开 transcript，使存储只处理自己的目录与索引，也让测试用一个内存映射替换真实 transcript。

### Why the asset route whitelists the version and the file name

版本目录名和文件名都来自 URL。用正则要求版本是 `x.y.z`、文件名是字母数字开头且以 `.js`/`.css` 结尾，路径拼接就无法逃出资产根目录，也不需要 `realpath` 或额外的符号链接检查；版本与当前 `VIZ_ASSETS_VERSION` 不一致时返回 404，旧客户端不会拿到另一个版本的代码。

### Why the assets are served from `dist` and not from the UI package sources

源文件是 TypeScript 与未压缩 CSS，而 iframe 需要零相对导入的打包产物（`data:` `importmap` 无法解析相对模块路径）。产物体积和内容由 `vite.viz-assets.config.ts` 固定，路由只负责按部署目录读取，不在请求期做转换。

### Why the resolve route reaches the store through a getter

Pi 宿主在服务重启或工作树迁移重建时整体替换，存储也随之新建。路由在启动时注册一次，读取时取当前宿主的存储；否则重启后的请求会继续用旧宿主绑定的读取器与队列。
