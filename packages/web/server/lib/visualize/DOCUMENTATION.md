# 可视化存储与解析（`server/lib/visualize`）

## Ownership

本模块负责会话托管的可视化片段：会话工作目录、不可变历史快照、分叉克隆和授权解析接口。

- `store.ts` 拥有磁盘布局、快照索引、按会话串行写队列、源文件安全校验和本地图片内联。
- `state-store.ts` 拥有微件持久化状态：`states/<sessionId>.json`、每条状态的 revision 与已消费 revision、活跃分支的待回灌上下文、分叉克隆与删除清理。
- `@pialo/contracts` 中的 `vizFragment.ts` 判定可嵌入的片段，`vizScriptCode.ts` 提取脚本实际使用的模块和代码，`vizScripts.ts` 负责脚本来源、自动补库和导出替换。
- `routes.ts` 拥有 `POST /api/pialo/sessions/:sessionId/visualizations/resolve` 与 `.../preview` 的入参校验、状态码与路由级 body parser。
- `ws-routes.ts` 拥有 `visualize.listStates` 与 `visualize.setState` 两个 WS RPC：参数校验、安全 id、错误码映射与 wire 形状。
- `assets-routes.ts` 拥有 `GET /api/viz-assets/:version/:asset`：解析资产根目录、校验版本与文件名、返回明文 JS/CSS 和不可变缓存头。
- `check-viz.test.ts` 归这里（Task 4 起），脚本测试不放进 `server/built-in-skills/`。
- `packages/web/scripts/build-viz-validator.mjs` 把 `@pialo/contracts` 的图表与脚本校验器编译成单个零依赖 `.mjs`，由 `build-server.mjs` 写入 `build/server/built-in-skills/visualize/scripts/chart-validator.generated.mjs`。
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
- **分叉只克隆被复制的那条分支。** 用户分叉用 `source.getBranch(entryId)` 构造只含当前分支 entry id 的恒等映射，分叉点之后和其他分支的快照与状态不进入新会话；五处分叉入口共用 `cloneForkVisualizations`，克隆失败只记 warn，不阻断分叉。
- **懒补写与固化共用一条队列。** `/resolve` 未命中索引时，索引复查、`captureSource` 和索引写入在同一次 `serialized` 块内完成；请求等待期间 `turn_end` 已经固化的快照优先，懒补写只返回它而不覆盖。 索引命中后只读 `snapshots/<sessionId>/<id>.html`，绝不再读工作副本；工作副本在第 2 轮被覆盖不影响第 1 轮。已固化过的 `${entryId}:${refIndex}` 在再次固化时直接跳过，所以迁移工作树时把整条分支传进来也不会用新内容覆盖旧快照。
- **同一会话的索引写入串行。** 每个会话一条 promise 队列，`index.json` 的读改写整体在队列内完成，并发 `turn_end` 不丢条目。队列空闲后从表里移除，长会话集合不会无限增长。
- **单条失败只影响这一条。** 一个引用失败（符号链接、越界、超限、非法 fragment）只让它的快照缺失，同一条消息里的其他引用照常固化。
- **源文件校验先于读取。** `lstat` 拒绝符号链接，`realpath` 必须落在 `sessions/<sessionId>/` 或授权项目目录内，读文件用 `O_NOFOLLOW`；打开后再在同一个句柄上 `stat`，复核是普通文件且不超过 1 MB，读取和校验因此看的是同一份文件。会话工作目录本身也要求两级都不是链接：`lstat` 不是符号链接，且 `realpath` 等于 `realpath(visualizations/) + sessions/<sessionId>`，否则受控根会跟着链接漂移到别处。越界与符号链接是 `forbidden`（路由回 403），超限、非 UTF-8、整页 HTML 是 `invalid`（回 200 的降级状态）。
- **只有助手消息能固化和解析快照。** `turn_end` 只取分支里的助手消息，`/resolve` 懒补写时也要求 `role === 'assistant'`；用户粘贴的围栏既不会落盘，也不会被当成引用。
- **预览不写快照与索引。** `previewSource` 与 `captureSource` 共用 `readSource` 的安全校验与哈希计算，但不写 `snapshots/<sessionId>/`、不改 `index.json`，也不读取消息；返回的 `snapshotId` 就是这段字节在正式固化时得到的 id。
- **预览只读会话工作目录。** `previewSource` 要求文件 `realpath` 落在 `sessions/<sessionId>/` 内，项目目录里的文件返回 `forbidden`；正式解析仍按会话工作目录加授权项目目录的规则，索引与已落盘消息仍是权威。
- **快照内容寻址。** 文件名是快照 HTML 的 `sha256` 前 16 位，同一份内容只写一次；克隆时按快照 id 复制文件，索引条目换成目标会话的 entry id。克隆到同一会话是空操作；某张快照文件缺失时只跳过这一条并记 warn，其余条目照常克隆。
- **图片内联遵守单页预算。** 复用 `fitRenderPageImages` 的 25 MiB 页面预算与 `inspectLocalImage` 的 10 MiB 单图上限；只有 `ready` 的图片读成 `data:` URI，其余记进 `hiddenImages` 并保留原始标记。`inspectLocalImage` 抛出的非预期 IO 错误（`ENOTDIR`、`ENAMETOOLONG` 等）只让这一张图变成 `unreadable`，不影响同一页的其他图片，也不把整次 `/resolve` 变成 503。读字节同样在 `O_NOFOLLOW` 句柄上 `stat` 后进行。
- **只改写图片属性的值。** 内联按 `renderPageImageMatches` 给出的匹配区间替换 `src`/`url()` 里的路径，正文、注释和代码块里出现的同一段路径保持原样。
- **资产目录按部署位置解析，并跳过没有资产的候选。** 先看 `PIALO_DIST_DIR/viz-assets/<version>`，不存在再看 `webPackagePaths.dist/viz-assets/<version>`：Electron 在 dev 与打包态都注入 `PIALO_DIST_DIR`，而 dev 的 `resources/web-dist` 里通常没有 viz 资产，逐目录探测让同一条路由在两种布局下都能取到文件。
- **资产路由只认当前版本与已知扩展名。** 版本号必须等于 `VIZ_ASSETS_VERSION`，文件名只允许 `*.js`/`*.css`，任何含 `/`、`..` 或以点开头的路径在拼接前就被拒绝。响应显式声明 `Content-Encoding: identity`，因为 Private Relay 以 `Accept-Encoding: identity` 转发，不能返回预压缩字节。
- **解析目录的权威来源是会话，不是请求体。** 存储用宿主给出的 `directoryOf(sessionId)` 解析会话目录，要求它与请求体的 `directory` 规范化后相同；会话已删除或没有项目目录时返回 `forbidden`，请求体无法把信任根换到别的目录。
- **片段里的模板内容是惰性的，且不会被误判结束。** `<template>` 按嵌套深度跳过，未闭合的模板直接判为非法；内部的 `script`/`style`/`textarea` 按原始文本处理，`svg`/`math` 里的同名标签不按原始文本处理（它们是外来内容，浏览器不会把后面的标记当作文本），模板里的 `</template>` 字符串不会提前结束模板；`title` 不再当作原始文本，片段里单独的 `<title>` 没有合法用途；注释按 HTML5 规则在 `-->`、`--!>`、`<!-->`、`<!--->` 处闭合；`meta` 与 `base` 和文档级标签一样被拒绝。
- **内联图片只取自会话工作目录或项目目录。** `inspectLocalImage` 对词法上位于项目外的绝对路径返回 `outsideWorkspace: true`，仍会通过签名与体积检查；`inlineImages` 只在该路径的 `realpath` 落在会话工作目录内时才继续读取，否则记进 `hiddenImages`（`outside-workspace`）并保留原始标记。
- **图片引用先解成本地路径再检查。** `file://` URL 过 `fileURLToPath`，带空格或中文的路径按解码后的路径检查；不是本地文件的 URL、不存在的路径、符号链接、目录（包括名字以 `.png` 结尾的目录）都在写文件前失败。`--export` 内联时走同一个转换。
- **注释里的脚本和图表不参与校验。** `check-viz.mjs` 与 UI 的 `exportModules.ts` 用同一套规则剥掉脚本之外的 HTML 注释，与 `vizFragment.ts` 一致：开标签大小写不敏感且 `script` 后面必须是词边界，`script`/`style`/`textarea` 整块保留，注释在 `<!-->`、`<!--->`、`-->`、`--!>` 处闭合。脚本里的 `<!--` 是数据；`<scripting>` 不会被当成脚本的开头。文档标签检测先移除惰性元素再剥注释，未闭合在脚本里的 `<!--` 吞不掉后面的 `<html>`。注释中的 `import`、`data-viz-chart` 或备用 fragment 不会被收集、计数或触发资产加载。
- **模块说明符由一个小型词法扫描器提取。** 它跳过字符串、模板字符串、注释与正则字面量；`export` 声明在行尾或分号结束，只有花括号深度为 0 的 `from` 后面才是说明符；识别 `import`/`export ... from`、`import "x"`、无空白的 `import"x"`、任意脚本里的动态 `import()` 以及 `export const load = () => import("x")`。UI 一侧只放行契约 `VIZ_MODULE_SPECIFIER` 列出的模块。`check-viz.mjs` 不能导入契约，收集所有 `@pialo/viz/<name>` 形状的说明符，再把白名单之外的报成错误；两份实现同步修改，`check-viz.test.ts` 与 `exportModules.test.ts` 用相同的片段各自约束。
- **图表校验覆盖 `<viz-chart>` 内所有 JSON 脚本。** 不再依赖 `data-viz-chart` 拼写正确；元素会读取任意 `script[type="application/json"]`，校验器按同一规则校验，`--export` 也会先跑一遍图表校验，非法 payload 不会写出文件。元素名大小写不敏感，且必须恰好是 `viz-chart`：`<VIZ-CHART>` 内的脚本照样校验，`<viz-chartography>` 里的不会被当成图表。
- **图表校验只有一份来源。** `check-viz.mjs --check` 用 `@pialo/contracts` 的 `validateChartConfig` 校验 `data-viz-chart` 负载和 `--chart-state` 外部配置；打包态读取脚本旁边的 `chart-validator.generated.mjs`，开发时从 `packages/contracts/dist/` 读取 `vizCharts.js` 和 `vizScripts.js`，两者都不在源码树留下生成文件。
- 服务端按本次请求的策略校验预览和历史快照。外部脚本限于共享契约列出的 HTTPS CDN。离线时显式外链、自动补充的 Chart.js 和 D3 都返回无效片段，切回在线后可再次打开原快照。
- `check-viz` 在校验和导出时读取 `--offline-only` 和环境锁 `PIALO_VISUALIZE_OFFLINE_ONLY`。校验不下载脚本。导出最多尝试 8 个，每个 2 MiB，总时限 8 秒。失败时保留原链接、在标准错误流提示联网，并只在 `script-src` 中追加所需的白名单来源。
- **校验脚本只接受已知可视化模块。** `@pialo/viz/*` 导入必须在白名单内（charts、四个 widgets 与 `tweak`），未知模块、`data-viz-chart` 缺少 `type="application/json"`、非法 JSON 都在写文件前失败。`Tweak` 不挂在全局，脚本里写了 `new Tweak` 却没有 `import '@pialo/viz/tweak'` 时同样报错，字符串和注释里的这几个词不算。
- **生成校验器写入前断言没有残留模块语法。** `build-viz-validator.mjs` 在合并后检查 `import`/`export ... from`、动态 `import()` 和 `require()`；命中直接让构建失败，`build-server.test.mjs` 再导入产物调一次 `validateChartConfig({})`。
- **导出时内联的脚本与样式会被转义。** 壳运行时、Tailwind、桥脚本中的 `</script>`，以及壳 CSS 中的 `</style>`，在拼接前转义，避免资产内容提前闭合宿主标签。
- **导出 CSP 与 UI 的离线策略保持一致。** `script-src`/`style-src`/`img-src`/`font-src`/`media-src` 允许 `blob: data:`，`worker-src blob:`，`connect-src blob: data:`，没有外部域名。
- **`--export` 只内联真正导入的模块。** 导出文档的 `importmap` 把每个实际出现的 `@pialo/viz/*` 映射为 `data:` URL；未导入的模块不进入文件。显式设置 `PIALO_VIZ_ASSETS_DIR` 时只检查该目录，不静默回落到其他位置；未设置时依次探测 `PIALO_DIST_DIR/viz-assets`、dev 布局（脚本上方 4 层）的 `dist/viz-assets`、npm 包布局（脚本在 `build/server/built-in-skills/` 下，上方 5 层）的 `dist/viz-assets` 与 `Resources/web-dist/viz-assets`；目录或壳资产缺失时直接失败，不产出半离线文件。
- **导出 CSP 允许 `data:` 脚本。** 内联模块通过 `data:` URL 加载，`script-src` 必须同时允许 `'unsafe-inline'` 与 `data:`；其余指令保持离线锁（`connect-src blob: data:`、无外部域名）。
- **校验脚本只能依赖 `node:*` 与自身。** `check-viz.mjs` 在打包态从 `Resources/built-in-skills/visualize/scripts/` 运行，旁边没有 `node_modules`；任何裸导入都会在用户的机器上变成 `ERR_MODULE_NOT_FOUND`，而 dev、测试与类型检查都不会发现。新增依赖前先把它内联，或改用 `node:` 内置模块。
- **状态文件只由状态存储删除。** `states/<sessionId>.json` 的删除只发生在 `stateStore.removeSession`，`store.removeSession` 只删 `sessions/<id>` 与 `snapshots/<id>`；宿主删除会话时两个都调用，`store` 不再绕过状态存储的队列直删文件。写入走每会话串行队列，`revision` 在文件内单调递增（所有条目共用一个计数器），原子替换整份文件。每个条目另有 `modelRevision`，只在 `modelContent` 的 JSON 真正变化时前进。读取时 `ENOENT` 是空状态，损坏或不符合 schema 的文件记 warn 并按空状态处理，下一次写入重建；非 `ENOENT` 的 IO 错误抛 `io`，请求失败而不是落成空成功。单个条目的 `state` 仍要再经 `validateVisualizationStatePayload` 复核，非法条目被跳过而不影响同一文件里的其他条目。
- **`consumedRevision` 只前进，且只按注入时的精确 `modelRevision`。** `markContextConsumed` 只在 `consumedRevision < 注入 modelRevision <= 当前 modelRevision` 时更新；回合运行期间新写入的更高 `modelRevision` 保持未消费，下一轮继续注入。分叉克隆把副本的 `consumedRevision` 设成 `modelRevision`，克隆出来的历史状态不会被当成新改动再喂给模型。
- **待回灌上下文只取活跃分支。** `pendingModelContext` 要求 `entryId` 在当前分支的 entry 集合内、`modelContent` 非 `null`、`modelRevision > consumedRevision`；已被 `/tree` 切走的分支、只改了 `privateContent` 的条目和从未写入 `modelContent` 的条目都不进入提示词。条目按 `modelRevision` 从新到旧累计，总预算 32 KiB；放不下的条目计入 `omitted`，提示词头部说明还有多少条被省略，不会静默吞掉。
- **状态写入要求会话可写，且复查在队列内。** `setState` 先在入口校验会话 id、entry id、`refIndex` 与 16 KiB 载荷，进入该会话的串行队列后再问 `canWriteSession`；删除会话也排在同一条队列里，所以排队等待的写入不会在删除之后重建状态文件。宿主用磁盘目录索引解析会话，已删除、只读子代理与子智能体 transcript 都解析不到目录，写入被拒。`visualize.setState` 把拒绝映射为 `SESSION_NOT_FOUND`，从不落盘。
- **删除会话清理快照与工作副本。** `removeSession` 删除 `sessions/<id>` 与 `snapshots/<id>`；状态文件由 `stateStore.removeSession` 删除。迁移目录时不删除快照，因为快照记录的是当时的源路径，与工作副本位置无关。删除本身排在该会话的写入队列里执行，等在途的固化和懒补写结束后才 `rm`，否则 `writeIndex` 会在删除之后把 `snapshots/<id>/index.json` 重新建出来。子代理 fork 克隆到 `snapshots/<childSessionId>/` 的快照由 `subagents remove` 一并清理。
- **队列的清理只由 `serialized` 自己在「队尾」时做。** `removeSession` 外层不再无条件 `queues.delete`，否则删除期间迟到的固化会把在途 tail 丢掉、后续写入不再排在它后面。

## Decisions

### Why the state file keeps one revision counter for every entry

`revision` 是“这条会话的微件状态改到第几版”，不是单条控件的版本号。前端按 `revision` 丢弃旧推送、服务端用同一条数值比较已消费版本，共用一个计数器让所有条目落在同一时间线上；每条各自从 1 开始会让克隆、回灌和跨窗口同步需要额外的比较键。

### Why there are both `revision` and `modelRevision`

`revision` 覆盖整份状态（包括只改 `privateContent` 的写入），前端靠它丢弃乱序推送；`modelRevision` 只在 `modelContent` 的 JSON 变化时前进，回灌与 `consumedRevision` 只认它。只改滚动位置或折叠状态时，`revision` 前进但 `modelRevision` 不动，模型不会因为一次纯界面操作收到重复的参考数据。

### Why the state write is checked against the disk directory index

状态写入必须拒绝已删除会话与只读子代理，但宿主在启动时还没有 session manager。用 `disk.directoryOf(sessionId)` 判定：它先查 live 生命周期表，再查磁盘目录里的 transcript header，子智能体与已删会话都不在其中。这样校验不依赖会话附着顺序，也不会因为一个延迟创建的 manager 把写入放到错误的会话上。

### Why the prompt hand-back consumes the injected model revision instead of the current one

用户可能在模型运行期间继续调筛选或选变体，`modelRevision` 会在 `before_agent_start` 之后继续增长。如果 `turn_end` 直接消费当前最高版本，这段运行期间的新状态就永远不会出现在下一轮提示词里。消费注入时记录的快照，把新版本留给下一轮，二者都不会丢。

### Why a streaming preview reads only the session work directory

`/resolve` 的懒补写要拿已落盘的助手消息核对引用，流式中的消息还没写入 transcript，所以不能直接复用。预览没有消息可证明，只能信任本来就要给这个会话渲染的会话工作目录：模型按技能把片段写在 `sessions/<sessionId>/` 下，预览只接受 `realpath` 落在这一目录内的文件，其他路径一律 `forbidden`；项目目录里的片段照旧等回合结束由正式解析读取。被否掉的做法是给 `/resolve` 加一个跳过消息核对的模式，那会把索引的权威来源和未命中的读路径搅在一起。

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

### Why an asset change must raise `VIZ_ASSETS_VERSION`

资产路由对每个响应发 `Cache-Control: public, max-age=31536000, immutable`：这是让浏览器一年内不再请求同一 URL 的承诺，前提是「URL 相同就意味着字节相同」。`charts.js`、`shell.css`、`tweak.js` 的内容会随每次修复变化，但 URL 只由版本号决定；如果不升版本，老用户在同一地址继续命中旧缓存，图表修复和微件兜底色都到不了他们那里，而新安装的用户看到的是新版本，同一个版本号因此对应两份内容。所以规则是：**任何 `dist/viz-assets/<version>/` 下的字节变化，都必须同时把 `VIZ_ASSETS_VERSION` 升一位**；`check-viz.mjs` 里的同名常量必须同步，离线导出用它拼资产 URL。

### Why the assets are served from `dist` and not from the UI package sources

源文件是 TypeScript 与未压缩 CSS，而 iframe 需要零相对导入的打包产物（`data:` `importmap` 无法解析相对模块路径）。产物体积和内容由 `vite.viz-assets.config.ts` 固定，路由只负责按部署目录读取，不在请求期做转换。

### Why the chart validator is generated at build time and read from contracts in dev

`check-viz.mjs` 在用户机器上从 `Resources/built-in-skills/visualize/scripts/` 运行，旁边没有 `node_modules`，不能 `import "@pialo/contracts"`。构建阶段把零依赖校验器编译成一个 `.mjs` 放到它旁边；dev 态没有这份产物，脚本从 `packages/contracts/dist` 读取同一份实现。两份来源都是同一段代码，避免校验规则在脚本与运行时之间漂移。

### Why the export fails when the assets are missing

导出的单文件承诺“脱离服务离线可交互”。缺少 `shell.css`、壳运行时或 Tailwind 时仍写文件，会把一个看起来成功、实际样式或交互缺失的页面交给用户；失败并说明去哪里找资产，比静默降级更安全。

### Why the export importmap carries only imported modules

把全部 `@pialo/viz/*` 都内联会让每个导出文件固定多出数百 KB（charts 一项就接近 700 KB），而绝大多数片段只用一个模块。按 `<script type="module">` 中真实出现的静态/动态导入生成 `importmap`，既保持零公网请求，也让文件大小与内容一致。

### Why inlining stops at the session and project directories

`inspectLocalImage` 允许显式的项目外绝对路径，是因为聊天的 markdown 图片要先由消息引用、再经用户授权换取按路径绑定的 raw grant。可视化片段没有这一步：它是模型写出的 HTML，`/resolve` 是带会话令牌的普通请求。若照搬“项目外路径也算合法”，模型只需写一个 `<img src="/Users/<user>/Pictures/x.png">`，服务端就会把宿主机任意图片读成 `data:` 返回，不需要篡改目录、也不需要用符号链接。代价是片段要引用工作目录之外的图片时必须先复制进会话目录或项目；这比把宿主机文件读能力交给一段模型输出更可接受。

### Why the resolve route reaches the store through a getter

Pi 宿主在服务重启或工作树迁移重建时整体替换，存储也随之新建。路由在启动时注册一次，读取时取当前宿主的存储；否则重启后的请求会继续用旧宿主绑定的读取器与队列。
