# `@pialo/contracts`

Pure TypeScript protocol and domain contract package shared by `@pialo/ui`, `@pialo/web`, and `@pialo/electron`.

## Scope and Exports

Entry point: `src/index.ts`, re-exporting the runtime-agnostic modules:

| Module | Contents |
|---|---|
| `src/piProtocol.ts` | Type-only mirrors of `@earendil-works/pi-agent-core` and `@earendil-works/pi-ai` shapes plus wire models (`WireModel`, `ModelRef`, `RefreshedModels`, `SessionState`, `SessionCompletion`, `PiEvent`, `SessionEventPayload`, `SessionStats`, `SessionQueueState`, `SessionSummary`, `ExtUiRequest`/`ExtUiResponse`, `RefImage`, `WireImage`, `WireAgentMessage`, `TranscriptMessage`, `WireBashExecution`). `WireNestedToolCall`/`WireNestedCallsSummary` mirror the nested calls a tool made (`nestedCalls` on `WireToolResultMessage`), and `tool_execution_*` events carry an optional `parentToolCallId`. |
| `src/piEcosystem.ts` | MCP 服务器视图与操作结果、项目资源信任摘要、包和技能目录、会话树、命令，以及子智能体和后台命令快照。`BackgroundCommandLogIssue`、`BackgroundCommandOutputOptions`、`BackgroundCommandOutputPage` 与 `BackgroundCommandOutputResult` 定义 `backgroundCommand.output` 的按行分页契约，新增字段保持可选以兼容旧宿主与旧客户端。`WireBackgroundCommand.directory` 可选，用于兼容旧宿主；支持该字段的宿主发送命令启动时的规范化目录。子智能体摘要可选包含 `model`、`thinking`（最近一次执行解析后的模型与思考级别）、`name`、`stoppedBy`、`toolUses`、`durationMs`、`contextMode` 和 `worktree`；执行摘要可选包含 `stoppedBy`、`toolUses` 和 `durationMs`。`SubagentProgress` 描述实时快照，可选的 `activity` 携带子智能体流式活动状态（阶段、回合数、空闲时长、思考与正文字符数、草稿预览、最近一次纠偏送达时间），可选的 `steps` 携带带时间戳的近期步骤；两者都只在宿主提供实时流事件时出现。新增字段保持可选，以兼容旧客户端和历史记录。`McpServerView.target` 是绑定工具授权的指纹，展示命令或 URL 用可选的 `targetLabel`。
| `src/domain.ts` | 通用线协议类型、provider 认证和登录状态、自定义端点、模型与宿主设置、会话状态、连接欢迎帧及会话创建选项。`HostDefaultModelSetting` 和 `HostDefaultModelUpdate` 描述全局默认模型及思考级别。`HostPiSettings` 和 `HostPiSettingsUpdate` 描述 Pi 核心设置（transport、队列投递模式、compaction、retry、按模型思考等级、shell 路径、npm 命令与 Code Mode 开关）。 |
| `src/errors.ts` | 类型化错误码 `WS_ERROR_CODES`、`WsErrorCode`、`isWsErrorCode` 和 `WireError`。 |
| `src/sessionTodos.ts` | 会话级 Todo 列表的领域类型：条目状态 `SESSION_TODO_STATUSES`、条目 `SessionTodoItem`、作用域 `SessionTodoScope`、快照 `SessionTodosSnapshot` 与变更推送 `SessionTodosChangedPush`。条目只有 `content`、`status`、`activeForm` 三个字段，`revision` 是服务端内存快照的修订号，冷会话从分支懒派生后从 `0` 开始。 |
| `src/planMode.ts` | Plan 模式与计划评审的领域契约：`DEFAULT_PLAN_MODE_DIRECTORY`（`"docs/plans"`）、`PLAN_MODE_DIRECTORY_MAX_LENGTH`（`200`）、纯路径归一化校验 `normalizePlanModeDirectory`、`SessionPlanState`、`PlanVersion`、`PlanReviewSnapshot`、`PlanApproveResult` 及 5 个 `session.plan*` 方法的参数类型。主会话状态严格为 `off` / `planning` / `approved`，评审与审批请求均携带预期版本与 `expectedLeafId`，停止评审必须指定 `reviewId`，推送仅含元数据不含批准正文。 |
| `src/sessionContextBreakdown.ts` | 会话上下文拆解的领域类型：`SessionContextBreakdownScope` 与 `SessionContextBreakdown`，按 `used` / `free` / `deferred` 三类输出各上下文分类（系统提示词、系统工具、活跃及延迟 MCP 工具、MCP 说明、指令文件、技能索引、对话消息与剩余空间）的 token 用量及下钻列表（指令文件、MCP 工具、MCP 说明、技能）。`ContextBreakdownMessageSplit` 把 `messages` 分类拆成工具输出、助手正文与调用、推理思考、用户输入与附件四项，并用 `ContextBreakdownToolFootprint` 列出消耗最大的工具；`ContextBreakdownEvent`（`compaction` / `branch_summary` / `model_switch`）记录分支生命周期事件。两项均为可选字段，旧宿主省略时客户端按缺失处理。 |
| `src/wsProtocol.ts` | 协议常量、131 个 RPC 方法、22 个服务端推送频道、双向帧类型及 `isWsMethodName`。Pi WebSocket 路径为 `/api/pi/ws`。`visualize.listStates` / `visualize.setState` 携带 `VisualizationWidgetStatePayload` 并返回 `VisualizationStateRecord`，`visualize.stateChanged` 推送同一条记录。`session.create` 接受可选 `planMode?: boolean`，`session.planGet` / `session.planSetMode` / `session.planReview` / `session.planReviewStop` / `session.planApprove` 与 `session.planChanged` 共享 `SessionPlanState`。 |
| `src/vizFragment.ts`、`src/vizScriptCode.ts`、`src/vizScripts.ts` | 校验片段边界，识别活动脚本，限定 7 个 HTTPS CDN，按需补充带完整性校验的 Chart.js 和 D3。导出按脚本位置替换成功下载的内容，只返回仍需联网的来源。 |
| `src/visualization.ts` | 可视化引用与交互协议：围栏语言 `VISUALIZATION_FENCE_LANGUAGE`、`VISUALIZATION_MAX_BYTES`、`VISUALIZATION_MAX_TITLE_LENGTH`、`VISUALIZATION_STATE_MAX_BYTES`、Tweak 上限常量、`VIZ_ASSETS_VERSION`、共享模块白名单 `SUPPORTED_VIZ_MODULES` 与严格说明符 `VIZ_MODULE_SPECIFIER`、`VisualizationRef` / `ExtractedVisualizationRef` / `VisualizationResolveResponse`、微件状态 `VisualizationWidgetStatePayload` / `VisualizationStateRecord`、Tweak `TweakControlDefinition` / `TweakTargetSnapshot` / `TweakRegistrationMessage` / `TweakDiffEntry`，以及三个提取、解析函数与两个校验器。 |
| `src/vizCharts.ts` | 标准图表配置契约：13 类 `StandardChartType`、`ChartData`（对象数组或 `columns + rows` 元组）、`ValueFormat`、`ChartColors`、`References`、`Uncertainty`、`ComparisonChartConfig`、`validateChartConfig(value: WireJson)` 与 `expandChartRows(data)`。`SingleChartConfig` 的 `bar.valueLabels` 与 `waterfall.totalLabel` 只对各自类型开放。`src/vizChart{Shared,Data,Fields,Bindings}.ts` 是内部实现，公共入口只有 `vizCharts.ts`。 |
| `src/pure.ts` | Side-effect-free predicates and normalizers (`SESSION_TITLE_MAX_LENGTH`, `sameModel`, `isRefImage`, `isSessionWorking`, `canMarkCompletionUnread`, `assistantToolCallsAreExecutable`, `normalizeSessionTitle`, `resolveForkTitle`, `isRetriedAttempt`, `base64EncodedLength`, `skillImportSlug` with `SKILL_IMPORT_SLUG_MAX_LENGTH`). |

`validateChartConfig` 是 13 类图表、对比图与 `check-viz.mjs` 的唯一校验来源。它接受共享的 `WireJson`（JSON 解析结果）并返回 `{ ok: true, data }` 或 `{ ok: false, errors }`，错误路径精确到 `config.data.rows[3]`、`config.data.columns[1]`、`config.charts[2].id`。通过校验的配置才会进入 `@pialo/viz/charts`，因此运行时不需要重复处理非法边界。`expandChartRows` 把两种数据写法统一成行记录，`null` 原样保留为缺口，`0` 仍是实测零值。

`skillImportSlug` is the folder name an imported skill is written under: case and punctuation fold into one name, so `PDF Tools` and `pdf-tools` collide. The host refuses a target that already exists, and the settings import panel marks candidates that share a slug before the run, so both sides read one rule.

`src/visualization.ts` 是 ```` ```pialo-visualize ```` 围栏含义的唯一来源，宿主快照写入、解析路由与渲染端共用它。微件状态有三份实现：这里的状态校验器（宿主侧的 `readVisualizationPortMessage` 与 `state-store.ts` 直接复用）、沙箱引导脚本里的 `stateProblemOf`（不能 import contracts）、独立导出桥 `standalone-host-bridge.ts` 的 `stateProblemOf` / `checkOf` 与 `WIDGET_STATE_MAX_BYTES`。Tweak 有两份：这里的 `validateTweakRegistration` 与 `tweak.ts` 的控件上限。三份状态实现必须人工保持一致：循环引用检测、UTF-8 字节上限、顶层必须是对象、拒绝图片附件、任意层级的 `__proto__`/`constructor`/`prototype` 键一律拒绝；控件上限与色值规则只在 `tweak.ts` 与 `validateTweakRegistration` 各写一次，修改时同时改这两处与 `visualizationBootstrap.ts`。`parseVisualizationRefBlock` 读取一段围栏正文，只接受绝对 `path`（POSIX、盘符或 UNC）、上限 120 字符的可选 `title`，以及取值为 `regular` 或 `wide` 的可选 `mode`，其余一律返回 `null`。`extractVisualizationRefs` 按块级读取的方式扫描 Markdown，只给读者可见的顶层代码围栏编号：位于引用块、列表项、缩进代码块、更长围栏内或被 `literal` 标记的围栏不算引用，也不占用编号，因此宿主与渲染端数出的是同一批块。`extractVisualizationRefsFromBlocks` 按持久化的每个 `text` 块分别提取并延续编号，使助手消息有多个文本块、或最后一段围栏尚未闭合时 `refIndex` 仍然稳定。缩进小于列表内容缩进的围栏或引用行都会结束列表上下文，之后的围栏按读者看到的顶层代码块计数。

`SUPPORTED_VIZ_MODULES` 是 Vite 资产入口、`check-viz.mjs` 白名单与沙箱 `importmap` 共用的六个公开模块名；`VIZ_MODULE_SPECIFIER` 由它生成，只匹配 `@pialo/viz/<name>` 的完整说明符，`@pialo/viz/-bad`、多段子路径和大小写变体都不通过。

手写校验器而不是引入 `zod`：这个包没有运行时依赖，浏览器主包、CLI 安装和宿主都通过它加载，一旦引入校验库，所有消费方都要为几个字段付出一份运行时。

`validateVisualizationStatePayload(input)` 是沙箱 `setWidgetState` 与 WS `visualize.setState` 共用的唯一校验来源。它接受 `unknown`，返回 `{ ok: true, data }` 或 `{ ok: false, errors }`：`modelContent` 与 `privateContent` 两个键必须出现（显式 `null` 表示清空一个半边），值必须是有限数字、字符串、布尔、`null`、数组或普通对象；`NaN`、`Infinity`、`undefined`、函数、`Symbol`、循环引用、非普通对象（`Date`、`Map`）与带 `type: "image"` 的图片附件一律拒绝，整份载荷按 JSON 字节数不得超过 `VISUALIZATION_STATE_MAX_BYTES`（16 KiB）。返回的 `data` 是重新构造的普通对象，调用方拿到的是可信载荷而不是原始输入。`__proto__`、`constructor`、`prototype` 三个键在任意层级都被拒绝，重建时用 `Object.defineProperty` 写入，`{"__proto__":{...}}` 既不能改写返回对象的原型，也不会让键下的数据静默消失。

`validateTweakRegistration(input)` 校验沙箱 `Tweak` 上报的控件表：单页最多 64 个容器、单容器最多 12 个控件、单选择框最多 12 个唯一选项，载荷按 JSON 字节数不得超过 `VISUALIZATION_TWEAK_MAX_BYTES`（16 KiB）。控件 id 与可选 `reference` 只允许 `[A-Za-z0-9_.:-]`（首字符可以是 `-`，以便写 CSS 自定义属性名），长度不超过 64；控件 id 在整个注册内跨容器唯一，宿主面板与提交 diff 都按 id 寻址控件，重复 id 会让不同分组互相覆盖；色值只接受 `#RGB`、`#RRGGBB`、`#RRGGBBAA`；`range` 的值必须是有限数字且落在 `min`/`max` 内，`step` 必须为正，`toggle` 的值必须是布尔，`select` 的值必须是它自己的选项之一。

`session.state` 和 `session.stateList` 可通过 `turnStartedAt` 返回当前回合起点。后台工作延续当前回合时，记录可处于 `idle` 并保留这个字段。开始时间与 `lastActivityAt` 使用同一宿主时钟。`session.stateList` 可同时返回快照生成时间 `serverTime`，供客户端换算已运行时长。两个字段均为可选，兼容旧客户端和宿主。

`session.todosGet` 是工作状态面板使用的只读方法，按 `SessionTodoScope`（宿主为会话解析的目录加会话 ID）返回一个会话的 Todo 列表。列表由模型调用的 `TodoWrite` 工具整份替换，全部条目完成时清空为 `[]`。服务端每次改变列表后在 `session.todosChanged` 上推送 `SessionTodosChangedPush`，客户端按修订号丢弃较旧的快照；重连后的权威读取可以覆盖更高的本地修订号。

`session.contextBreakdown` 是工作状态面板和 Context 侧边栏共用的只读方法，按 `SessionContextBreakdownScope` 返回当前分支的上下文窗口拆解与各明细列表。已产生过有效模型回复的分支，以实测上下文总量为准并用静态区块差值推算 `messages`；刚压缩后尚未有新回复的分支标记 `compacted: true`、`measured: false` 并保留静态区块占比。`systemPromptSections`、`systemTools`、`cacheWaste` 与 `trendSteps` 是后加的可选字段，旧宿主不返回时客户端按未采集处理。

`session.contextRequest` 按 `SessionContextRequestScope` 返回某个步骤实际发给模型的请求快照：`stepId` 省略或为 `"current"` 表示下一次请求，历史助手步骤投影其父条目，历史压缩步骤投影压缩条目本身。分支上不存在的 `stepId` 返回 `ENTRY_NOT_FOUND`，客户端据此回到 `"current"`。快照里的工具 Schema 统一放在 `toolSchemas` 字典，条目只带 `toolName`，同一工具在多个步骤出现时不重复传输。契约字段全部向后兼容：新增错误码只扩展 `WS_ERROR_CODES`，已有方法的结果结构只增加可选字段。

`messageBreakdown` 只在未压缩且 `messages` 大于零时出现，四项之和严格等于 `messages` 分类的 token 数；`topTools` 最多 5 项，按估算消耗降序。`events` 取当前分支最近 30 条压缩、分支总结和模型切换记录，摘要截断到 160 字符，时间戳是 `Date.parse` 后的毫秒数（无法解析时为 `0`），会话初始化时的首条 `model_change` 不产生事件。

`session.getStats` 接受可选的 `directory`：宿主用它在历史会话尚未附着时按目录附着后再统计。`SessionStats.tokens.reasoning` 可选，只有模型或工具上报过推理用量时才出现。

`compaction_end` 的 `result` 携带宿主写出的摘要 `summary`；成功落盘时事件顶层还携带可选的持久化条目 ID `entryId`，供实时时间线与历史记录复用同一消息 ID。旧宿主省略 `entryId` 时前端按临时记录兼容合并。

发送提示词时可以附带 `PromptDisplay`。实时用户消息和历史消息使用同一结构。`contextParts` 保留用户附加的结构化上下文。会话引用只存标签需要的字段，引用全文随模型输入发送。图片名称按对应消息中保留的图片顺序排列。`textAttachmentPaths` 按 `textAttachmentNames` 的顺序记录原文件路径，普通文本附件对应 `null`。没有路径时省略整个字段。`session.navigateTree` 和 `session.prompt` 可携带预期叶节点；宿主核对分支后才执行，`null` 表示空根。提示词允许其后追加的模型、思考级别和会话标题记录，其他分支变更返回错误。

`session.steer` 接受可选的 `submitted: true`。宿主仍按 steering 规则交付已提交的消息，队列快照只公布待用户处理的条目。`session.removeQueued` 的索引指向快照中对应的队列。旧客户端省略该字段时，宿主继续公开该条目。

`SUBAGENTS_PLUGIN_ID`、`SUBSESSIONS_PLUGIN_ID` 和 `TOOL_SEARCH_PLUGIN_ID` 是由 `pi-trust.json` 管理开关的三个内置插件 ID，同时用作 `packages.list` 返回条目的 `path` 与 `id`。`WireExtensionEntry.scope` 区分用户级与项目级扩展；`packageSource` 标出扩展归属的已安装包，有值时前端把该扩展汇总到包卡片下，不提供独立开关。两者均为可选，旧宿主省略时前端按路径归入用户级。

`subsession.listQueuedNotes` 返回某个父会话尚未注入上下文的子会话备注列表及自动唤醒暂停原因（`wake_cap` 或 `stopped`）；备注写入、投递确认、解绑或暂停状态变化时，宿主通过 `subsession.queuedNotesChanged` 推送完整 `SubsessionQueuedNotesSnapshot`。备注可选携带 `SubsessionContextUsage`（包含已用 tokens、窗口上限、百分比、可选自动压缩阈值和离线兜底标记 `stale`）。

`referenceLines`、`referenceBands` 与 `annotations` 只允许出现在 `line`、`area`、`bar`、`sparkline`、`scatter` 这些笛卡尔家族；其他家族返回错误，避免配置了却静默不绘制。

桑基图的 `source`/`target` 行必须构成 DAG，带环的配置在校验层拒绝（图表运行时直接抛错）。单图最多 2,000 行，高度 120 到 800 px；列名不能为空、重复或使用 `__proto__` / `constructor` / `prototype`；对象行必须与首行使用同一组键，缺失值用 `null` 表示而不是省略键。`ComparisonChartConfig` 接受 2 到 3 张普通图表，每张必须有稳定且唯一的 `id`。

## Hard Boundaries

- `session_model_changed` 是会话的 Pi 推送事件，携带宿主确认的模型和思考级别。

Enforced statically by `tools/oxlint/pialo/rules/contracts-boundaries.ts` and `tsconfig.json` (`types: []`, `lib: ["ES2023"]`):

- No `node:*` built-in imports.
- No imports (not even `import type`) from `@earendil-works/pi-coding-agent`.
- Imports from `@earendil-works/pi-*` must be type-only (`import type` / `export type`), never value imports.
- No imports from any other `@pialo/*` workspace package.
- No relative imports escaping `packages/contracts/src/`; internal relative imports require `.js` specifiers (`pialo/server-js-specifiers`).
- `src/vizCharts.ts` 及其实现模块只依赖 `domain.ts` 的类型，不引入任何运行时库。

Runtime `dependencies` stay empty so browser bundles and published CLI installs never pull server or Node dependencies through contracts.

## Decisions

### Why chart configs use a hand-written parser and the shared `WireJson`

图表配置从模型生成的 JSON 进入，字段组合多、错误必须指到具体行列。`zod` 会把一份运行时依赖带进零依赖契约包，也会让 `check-viz.mjs` 无法在打包态独立运行。手写解析器同时产出通过校验的 `ChartConfig`，调用方拿到的是已解析数据而不是待断言的 JSON。

参数类型用共享的 `WireJson` 而不是 `unknown`：所有调用方都已经过 `JSON.parse`，命名联合保留了输入边界的真实形状，也让这个函数在仓库的输入解析规则下保持可审查。

### Why object rows must repeat the first row's keys

列集合是图表绑定的依据。允许行之间缺键会让“字段不存在”和“观测值为空”混在一起，而图表必须区分两者：`null` 是缺口，缺失键是数据错误。要求同一组键让 `expandChartRows` 的结果稳定，也让错误能定位到具体行。

### Why comparison children need explicit ids

对比图是 2 到 3 个独立坐标系的组合。子图 `id` 是它们在一份配置里的稳定身份，重复或缺失会让主题重绘、后续状态挂载无法区分是哪一张图；要求显式 `id` 比在运行时按数组下标生成更可靠。

## Packaging and Version Parity

- Exports `.` via `types` (`./dist/index.d.ts`), `pialo-source` (`./src/index.ts`), and `default` (`./dist/index.js`).
- Published publicly alongside `@pialo/web` with identical versions; `@pialo/contracts` must always publish before `@pialo/web`.

## Validation

```bash
bun run --cwd packages/contracts build
bun run --cwd packages/contracts type-check
bun run --cwd packages/contracts lint
bun run --cwd packages/contracts test
```
