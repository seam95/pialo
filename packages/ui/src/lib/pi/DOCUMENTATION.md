# Frontend Pi Client Layer (`packages/ui/src/lib/pi`)

Owns the browser and Electron renderer boundary to Pialo's in-process Pi host over `/api/pi/ws` and `/api/pi/images/`.

## Architectural Boundary

Enforced by `tools/oxlint/pialo/rules/pi-client-boundaries.ts`:

- Files inside `lib/pi/` must not import from `components/`, `stores/`, `sync/`, `hooks/`, `apps/`, or `contexts/`.
- Modules outside `lib/pi/` must talk through `piClient` (`client.ts`) or `host-api.ts`; they must not import `ws-client.ts`, `ws-schemas.ts`, or `event-batcher.ts`, nor open raw `WebSocket` connections directly.

## Module Map

| File | Responsibility |
|---|---|
| `ws-client.ts` | `PiWsClient` and `PiWsError`: manages `/api/pi/ws` lifecycle, URL token refresh, exponential backoff reconnect (`lib/timing/pi-timers.ts`), 64-frame / 16 MiB pending queue guard, 60 s request timeout, `ack` emission, `safeReplay` reconnect recovery, and validated push forwarding across all `WS_CHANNELS`. |
| `ws-schemas.ts` | 用 Zod 校验服务端推送帧和 RPC 返回值，包括 Pi 默认模型与全局 Pi 设置的变更通知、`host.piSettingsGet`/`host.piSettingsSet` 结果、`session.contextBreakdown`（`ws-schemas-session-context-breakdown.ts`）、可视化微件状态（`ws-schemas-visualize.ts`）和嵌套工具调用数据。 |
| `event-batcher.ts` | `createPiSessionEventBatcher`: coalesces `pi.event` pushes (32 ms window / 128-frame threshold) and flushes in-order slices grouped by `sessionId`. |
| `events.ts` | Internal UI `SyncEvent` union (`SessionPatch`, `MessagePatch`, `ToolTransition`, `hostTurnStart`) and ID extractors. |
| `model.ts` | UI domain types (`Session`, `Message`, `Part`, `ToolPart`, `Model`, `Provider`, `FormRequest`, `PermissionRequest`) and pure helpers (`partIds`, `findCatalogModel`, `isIncompleteAssistantTurn`). |
| `projection.ts` | Stateless wire-to-UI projection: converts `TranscriptMessage[]` into `ProjectedRecord[]`, omits internal `role: "custom"` reminders whose `display` is `false` while projecting wake/completion host events (`subagent-completion`, `side-sessions-event`, `background-command-completion`) with stable cross-live/disk ids and structured `pialoHostEvent` metadata, reattaches `toolResult` messages by `toolCallId`, maps `RefImage` blocks to `FilePart`, maps a tool result's `nestedCalls` into the same `metadata.toolCalls` shape `executeToolCalls` reads, merges a tool result's `details.patch`, `details.files` and `details.filediff` into the tool metadata so tool rows and turn cards read reported diff counts, and projects session summaries, models, and inbox items. A summary's `archivedAt` becomes `time.archived` and its `state` becomes the `completion` receipt; a cancelled turn yields no receipt. |
| `session-summary-cache.ts` | `SessionSummaryCache`: the session records this client has read, projected from the summaries the list and the RPCs return, and kept in step with `session.created`, `session.deleted`, `session.state` and title pushes, so a cached record never carries a receipt the host has already acknowledged. The archive stamp reaches the cache only through a list, so a caller that upserts a re-read record keeps the stamp the store tracks (`withTrackedArchive`, `stores/DOCUMENTATION.md`). |
| `client.ts` | Singleton `piClient` (`PiClient`): composes `PiWsClient`, `SessionSummaryCache`, provider catalog cache, `runtimeFs` bridge, health probing based on live WS state, and core session RPCs. |
| `client-types.ts` | Shared API error types, health probe states, directory availability, and not-found error helpers. |
| `client-visualize.ts` | 可视化微件状态的客户端：`listVisualizationStates` / `setVisualizationState` 走 `visualize.listStates` / `visualize.setState`，`subscribeVisualizeStateChanged` 只转发 `visualize.stateChanged` 推送，供 `useVisualizationStateStore` 按 `runtimeKey` 隔离缓存。 |
| `ws-schemas-visualize.ts` | `visualize.stateChanged` 推送与两个 RPC 结果共用的微件状态记录 schema。 |
| `client-plan.ts` | Plan 模式与计划评审客户端：透传 `session.planGet` / `session.planSetMode` / `session.planReview` / `session.planReviewStop` / `session.planApprove` 并转发 `session.planChanged` 推送，供 `usePlanModeStore` 按 `runtimeKey` 隔离缓存。 |
| `ws-schemas-plan.ts` | `session.planChanged` 推送与 5 个 Plan RPC 结果共用的 Zod schema。 |
| `client-send.ts` | `sendPiMessage`（含 `delivery: 'followUp'` 的 `session.followUp` 提交、`displayText` 与合成 context）and `sendPiCommand`: image attachment preparation and 12 MiB budget enforcement, text attachment contents carried into the model input as `File: <name>` blocks, context/skill assembly, leading `/skill:` command ordering, model/thinking switching, and `prompt` / `steer` / `followUp` delivery. |
| `client-ecosystem.ts` | Ecosystem RPCs (MCP, project trust, skills, packages, session tree, fork, slash commands, subagents/background commands, message pagination, 30 s provider catalog cache) and explicit failure stubs for unsupported legacy operations (`stageRevert`). `moveSession` moved to `client.ts` and now calls `session.move`. Skill import covers both sources: `import.scanSkills` for installed tools and `import.scanGithubSkills` for a public repository, plus `import.checkSkillUpdates` and `import.updateSkillFromSource` for tracked GitHub origins. |
| `host-api.ts` | Thin settings-facing facade for provider login/logout, custom endpoints CRUD/probing, model context settings, host environment variables, cache warming mode, `host.piSettingsGet`/`host.piSettingsSet`, subagent promotion, queued subsession notes (`listSubsessionQueuedNotes` / `parseSubsessionQueuedNotesPush`), session deletion preview and confirmation, and agent definitions. `listAgentDefinitions` and `saveAgentDefinition` live here because `client.ts` is at the 800-line gate; a save that lost the file to an edit on disk answers `{ ok: false, reason: "conflict" }` instead of throwing, and every other host error is thrown as usual. |
| `tool-name.ts` | `normalizeToolName`: trims, lowercases, strips trailing `:N` dedupe suffix, and keeps the last `.`-delimited segment. |
| `tools.ts` | Tool name constants, Zod input/metadata parsers, diff and nested `execute`/`codemode` call extractors, descriptions, and directory-change inference. |
| `image-url.ts` | Strict `/api/pi/images/<session>/<sha256>` validation, runtime-scoped LRU `PiImageCache` (32 entries / 64 MiB, ref-counted `retain`/`release` object URLs), authenticated `fetchPiImageBlob` (20 MiB cap, MIME whitelist, aborts on runtime switch), and `useResolvedPiImageSrc`. |
| `image-attachment.ts` | Outgoing image resize (1568 px), stepped JPEG compression (`[0.86, 0.72, 0.6, 0.48, 0.36]`), 4.5 MiB single-image cap, and 12 MiB per-request budget check. |
| `visualize-assets.ts` | 通过 `runtimeFetch` 拉取 `/api/viz-assets/<version>/` 的四个壳资产（`shell.css`、`shell-runtime.js`、`tailwind-browser.js`、`standalone-host-bridge.js`）与按裸模块名索取的 `@pialo/viz/*` 模块，按 `runtimeKey + version` 缓存 promise，并把模块源码编码成 `data:text/javascript;base64,` URL 供 `importmap` 使用。导出时单独拉取通过白名单的外部脚本，跳过实例鉴权，禁止重定向和发送凭据。 |
| `visualize-client.ts` | `resolveVisualization`：用 `runtimeFetch` 向 `/api/pialo/sessions/<sessionId>/visualizations/resolve` 发送 `{ directory, entryId, refIndex, path }`，在边界用 Zod 区分 `ready` 与 `missing`/`invalid`/`disabled`；非 2xx 抛出带服务端 `error` 的异常，绝不把失败伪装成空快照。 |

## Key Invariants

- 文本附件以 `File: <名字>` 段进入模型输入。实时消息和历史记录都按 `inputDisplay.textAttachmentNames` 恢复标签。`textAttachmentPaths` 同一位置有路径时，点击标签打开磁盘上的原文件，避免把给模型的路径说明当作正文预览。普通文本附件从对应段提取内容，编码成 `data:text/plain;base64,...` 供预览。找不到对应段时保留标签，预览地址按当前路径打开原文件。`file:` 引用由宿主读取。

- `stopSubagent` carries the `executionId` the caller saw. The store sends it and refreshes the list even when the host rejects a stale id, so a card for an earlier run cannot stop the run that replaced it.

- 发送时一并提交原始正文和结构化引用。`user-projection.ts` 用这些数据还原气泡里的正文和引用标签。标签用发送时的标题或摘录，模型输入保留完整引用内容。缺少显示数据的旧记录按原有回读规则处理。
- 会话摘要和模型变更事件都保留宿主的思考级别。变更会更新同步记录和客户端摘要缓存。
  发送、重试和压缩使用同一套模型与思考级别设置逻辑。

1. **Reconnect and `safeReplay`**:
   - If `server.welcome` reports a changed `hostInstanceId` or incompatible `protocolVersion !== 1`, all pending requests reject with `HOST_CHANGED` and `onHostChanged` resets per-session state.
   - On same-host reconnect with `welcome.safeReplay === true`, the client sends `{ resume: [...pendingIds] }` and replays pending frames so the server's `RequestReplayCache` can return retained results without re-executing mutations.
   - If the host does not advertise `safeReplay` (or replies with `REQUEST_REPLAY_UNRETAINED`), pending requests fail immediately without re-sending and `onReconcile("REQUEST_REPLAY_UNRETAINED")` triggers authoritative state reload.
2. **推送帧经过校验后转发给订阅方**。
   - `parseServerFrame` 根据频道校验数据。`handleFrame` 转发 `catalog.changed`、`host.defaultsChanged` 和 `host.piSettingsChanged` 等事件，并处理 `server.welcome` 对连接状态的影响。
3. **Health reflects live transport**:
   - `piClient.probeHealth` and `checkHealth` report real WS readiness (with bounded wait while connecting) rather than returning hardcoded healthy stubs.
4. **Message identity is stable across live and persisted transcripts**:
   - `projection.ts` derives a user or assistant message id from `sessionID`, `timestamp` and `role`, never from `entryId`: live Pi events carry no entry id.
   - A history record carries its disk entry as `entryID`. Fork and transcript navigation send `entryID`; message lists, deduplication and pagination keys use `id`. 历史投影出的压缩与分支总结记录同时把持久化条目 ID 写入 `id` 与 `entryID`，与不带 `entryID` 的实时临时压缩占位区分开。
   - 实时和历史助手消息都可带 Pi 测量的 `durationMs` 与宿主记录的 `firstTokenMs`。投影把 `durationMs` 与请求开始时间相加写到 `time.responseCompleted`（工具调用步骤）或 `time.completed`（最终回复），并把在时间窗内的 `firstTokenMs` 与开始时间相加写到 `time.firstToken`，供轮次统计计算平均首次输出与两项速度。
   - 对非 `pending` 的消息或已有后续块的 `text`/`reasoning` 块，投影也会补写 `time.end`（取 `responseEnd` 或请求开始时间），让工具执行期间与历史回放都能准确识别已结束的块；同时保持 `start === message.timestamp`，避免历史回放误算实时响应速度。
   - 成功和失败的工具结果都以 Pi 记录的结果时间为结束时间，工具开始时间用结果时间减去工具时长计算。投影同时把合法的 `durationMs`（包括真实的 0）原样写到 `ToolPart.reportedDurationMs`，缺失或非法值写 `null`。结果时间戳在并行批次中会相同，因此轮次统计只用这个实测值估算工具耗时，不改动其他消费者依赖的 `state.time`。
   - 会话消息页的摘要可以确认宿主正在等待哪个工具调用。投影将对应的无结果调用恢复为运行中，让重载后的聊天仍可显示和提交待答页面。消息页已有工具结果时，投影采用该结果。
5. **开头的 `/skill:` 命令保持在第一位**：
   - Pi 只在文本开头展开 `/skill:<name>`。`sendPiMessage` 把会话引用和其他上下文放到命令之后，并让同名技能不再进入行内技能提示。
- 用户从队列条目上点击发送时，客户端标记该 steering 请求已提交。消息可以立即显示在会话中，输入框队列由宿主单独更新。

6. **Codemode 子调用只有一种展示结构**：
   - 带 `parentToolCallId` 的 `tool_execution_*` 事件更新父工具行，不插入新的顶层工具行。回合结束时 `turn_end` 的 `nestedCalls` 和重开会话时 `projectPiTranscript` 读取的 `toolResult.nestedCalls` 都映射到同一个 `metadata.toolCalls`，所以运行中、回合结束和历史回放的子调用列表一致。
7. **Pi 设置的读取与保存绑定运行时实例**：
   - `usePiSettingsStore` 在发起 `load()`/`update()` 时捕获 `captureRuntimeInstance()` 与内部代际；实例切换后返回的旧结果和旧推送帧直接丢弃。读取失败显示错误态而不伪造默认值，保存失败保留已加载的权威快照。
   - 设置存储只注册一次推送订阅。读取或保存时不能退订再订阅，因为退订后重新加入会在当前推送分发中被再次访问，同一条 `server.welcome` 会不断触发读取并阻塞渲染线程。

8. **后台回执沿用子智能体卡片**：
   - `subagent_send` 被 `isSubagentTool` 识别为子智能体工具。带 `background: true`、`childSessionId` 和 `executionId` 的转后台或续跑回执使用同一张卡片，保留详情入口和停止按钮。

9. **可视化壳资产按运行时实例缓存，失败不落缓存**：
   - 缓存键是 `${getRuntimeKey()}::<version>`；切换运行时或升级 `VIZ_ASSETS_VERSION` 都得到新的键，旧实例的资产不会被新实例复用。
   - 拉取失败（非 2xx、网络错误）从缓存里移除，下一次调用重新请求；绝不用空的壳资产冒充成功，否则 iframe 会静默加载一个没有样式和运行时的文档。
   - `signal` 只取消当前等待：共享请求继续完成并填充缓存，后续调用不必重新下载；已经 aborted 的调用立即以 `AbortError` 拒绝。
   - 空的 `specifiers` 不发起任何请求（第一阶段没有 `@pialo/viz/*` 模块），只有合法裸模块名才会拼成 `<name>.js`；其他形式直接抛错，不把任意字符串变成资产路径。
   - 模块内容按字节 base64 编码，`importmap` 只接受 `data:` URL，因此壳运行时必须本身零相对导入（构建期强制）。
- 可视化解析请求只接受持久化 `entryId` 与契约计算出的 `refIndex`；缺少任一输入就不发请求，响应形状在客户端再校验一次，服务端的 `missing`/`invalid`/`disabled` 与传输失败保持不同状态。

- `moveSession(sessionId, directory, sourceDirectory?)` 走 `session.move` 并返回 `{ sessionId, from, to }`。源目录可以已经不在磁盘上：宿主用它定位记录后迁回目标目录，客户端不重复校验源路径。
- `backgroundCommandOutput(sessionId, commandId, options?)` 透传可选的按行分页参数（`beforeLine`、`fromLine`、`limit`、`maxBytes`、`ifTotalBytesChanged`），响应中的 `page` 保持可选，旧宿主省略时退回替换式尾部展示。

- `session.directoryChanged` 可以携带 `worktree` 描述符。同步层在派发 `session.patched` 与 `adoptSessionMove` 之前先把该工作树写进 `availableWorktreesByProject`，因此 `isSessionAdmitted(to)` 立即可用，当前会话不会被清空，侧边栏图标也不会等到下一次拓扑刷新。没有内联描述符的外部迁移由拓扑订阅触发的对账补齐。
