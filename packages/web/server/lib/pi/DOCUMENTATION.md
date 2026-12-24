# Pi Host (`server/lib/pi`)

The in-process host for `@earendil-works/pi-coding-agent@1.11.0`. It owns the Pi
runtime, sessions, model and provider state, image references, and the
`/api/pi/ws` gateway. `server/lib/shared`, `server/lib/git` and `@pialo/contracts` are its only
shared layers; the deleted upstream runtime has no remaining dependency path.

## Module map

| Module | Responsibility |
|---|---|
| `host-env.ts` | Reads and writes `<PIALO_DATA_DIR>/pi-environment.json` (mode `0600`) and applies it to `process.env` before any Pi component exists. No Pi import. |
| `agents-md.ts` | `GET`/`PUT /api/behavior/agents-md`：按 `AGENTS.override.md`、`AGENTS.md`、`AGENTS.MD`、`CLAUDE.md`、`CLAUDE.MD` 顺序读写上下文文件。未传 `directory` 时读写 `getAgentDir()` 全局文件；传入 `directory` 时经 `resolveOptionalProjectDirectory` 校验并读写项目根目录文件，拒绝空目录参数以及指向项目目录之外的符号链接。写入携带 `expectedContent`，外部修改时返回 409 而不覆盖。 |
| `runtime-generation.ts` | Creates the single `ModelRuntime` offline (`PI_OFFLINE=1`, `allowModelNetwork: false`), refreshes catalogs single-flight with a 15 s budget, settles credential writes on shutdown. |
| `settings-view.ts` | The only place that calls `SettingsManager.create`. Provides the `all`/`enabled`/`none` package views and builds session settings whose `getImageAutoResize` is permanently `false`, whose cache-warming default is `streaming`, and whose `getCompactionReserveTokens` defaults to at least 20% of the model context window when neither global, project nor model-override `reserveTokens` is explicitly set. `readHostPiSettings`/`writeHostPiSettings`, `writeDefaultModelSetting` and `writeCacheWarming` share one in-process write queue, the `.pialo.lock` file lock and an atomic replace; a write re-reads the file under the lock and merges only its own keys, so external fields survive. Every session warmer follows the global `settings.json` through an mtime-stamped re-read, so a mode change applies to running chats without a restart. |
| `models-file.ts` | 宿主通过此模块修改 `getAgentDir()/models.json`。JSONC 编辑保留注释和 BOM，写入串行且原子执行。 |
| `agent-dir-watcher.ts` | 监听有效 Pi agent 目录。合并 `models.json` 和 `settings.json` 的写入事件，包含原子替换。格式错误的文件不会触发刷新。 |
| `provider-auth.ts` | Redacted provider status (login capability derived from each provider's own auth surface), OAuth/API-key login state machines with reply/cancel, a stable device id, and a read-only API-key lookup for other host services. Never touches `bun-oauth`. |
| `plain-text-theme.ts` | Pi's `Theme` with every style removed, for rendering Pi text without ANSI. |
| `trash.ts` | Moves a transcript to the OS trash through the injected implementation (Electron `shell.trashItem`) or the `trash` package. There is no `unlink` fallback. |
| `session-repair.ts` | Appends the missing `toolResult` for tail tool calls left open by a crash or a truncated response. |
| `session-deletion-batches.ts` | 会话删除的预览与批次：按谱系递归计算范围，签发绑定连接的预览版本，落盘批次，按孩子在先的顺序执行，恢复冻结范围，提供会话树锁。 |
| `session-deletion-routes.ts` | `session.delete` 与预览、确认、续删、取消批次四个 RPC，外加 `session.detachSubsessions` 归档前解绑。`session.delete` 遇到有子会话的会话要求确认；确认可带 `subsessionPolicy: 'delete' \| 'detach'`。 |
| `event-projection.ts` | Whitelists session events for the wire: strips both `structuredContent` copies (top level and `details`), keeps the compaction summary while shrinking its counters, sanitizes ANSI, and projects images. `turn_end` and completed `compaction_end` also carry the persisted `entryId` the host resolved, so a client addresses the persisted entry instead of a synthesized id. |
| `message-entry-ids.ts` | 记录 Pi `sessionManager.appendMessage` 与 `appendCompaction` 的返回值，维护每会话的映射；`turn_end` 与成功落盘的 `compaction_end` 用它在推送前取到持久化 `entryId`，未命中时倒序扫 `getBranch()` 回退，并给迁移目录前的补快照提供分支到捕获消息的映射。 |
| `wire-frame-budget.ts` | Measures the final serialized frame in UTF-8 bytes, truncates long strings to a budget, and reports when a structure cannot be reduced; session transcripts and subagent transcripts share its per-message and envelope budgets. |
| `bounded-settle.ts` | Waits on a group of shutdown tasks with one budget and reports `{ settled, timedOut, failed }` instead of swallowing overruns. |
| `image-store.ts` | Structural-sharing image projection with a SHA-256 reference, a 256 MiB base64 LRU, a live-session lookup, and bounded image serving. |
| `image-guard.ts` | Pi `context` hook that replaces images an Anthropic-family provider cannot accept (size, count, MIME, total budget). |
| `session-state.ts` | 管理权威会话状态、运行起点和已读回执，并原子写入 `session-lifecycle.json` 与 `session-receipts.json`。首次发布运行中状态时记录起点，后续状态更新沿用该起点。前台与后台工作均结束后清除起点。宿主重启时丢弃旧的运行起点。 |
| `session-lifecycle.ts` | Live/preparing/tearing-down tables, global and per-directory generations, disposal, and a 3 s bounded concurrent shutdown. |
| `session-summary-state.ts` | Stamps a `SessionSummary` with the Pialo state the transcript lacks: the lifecycle `state` and, from the archive index, `archivedAt`. `stampListedSessions` fails when the index is unreadable; `stampOpenedSession` omits the stamp instead. `readSessionArchive` adapts the archive store to the reader the disk takes: `load()` for readability, `getAll()` for the current index. |
| `session-disk.ts` | `SessionManager.create/open/list`, readline header validation, directory scoping, saved-model resolution (virtual-model-aware branch selection, provider rename mapping, and an `unavailableSavedModel` gate), repair on open, rename, and trash-based deletion. |
| `session-queue.ts` | Prompt/steer/follow-up with immediate acceptance, queue reconciliation, removal replay, and abort with queue restore. Each queued message carries its own internal `turnOrigin` (`user` or `agent`) so a programmatic prompt never overwrites the origin of a user message queued beside it. Steer reports `queued` unless Pi returned no disposition at all: an input handler that answers `handled` consumed the message, which is a delivery, so reporting it dropped would make clients resend it. A steer that arrives after the turn settled starts its own run, because nothing drains the steering lane while the agent is idle, and it still reports `queued` so the client does not resend it. The queue state reports each row's shown text (the display text, else the model text) so a client row carrying the same text keeps its attachments and send configuration; a removal finds the row by its expected text before falling back to the index, because a client may reorder its rows. The first prompt also claims a readable title and starts its generation in parallel. |
| `session-title.ts` | Title policy: the composer text becomes the immediate title with reference links and image chips removed, one model title starts with the first turn and reads the prompt text, and a manual rename always wins. Parses the model's JSON title and ignores thinking. |
| `session-manager.ts` | Public session facade: create/list/messages/state, queue operations, model and thinking changes, compact, stats, completion receipts, image source. Reads go through `session-reader.ts` and every write or run entry point attaches a cold session through `session-attacher.ts`. After a session is created, attached or reloaded it activates a loaded `codemode` tool unless `defaultTools` disables it. It also clones visualization snapshots and widget state for a forked copy, backfills them before a directory relocation, and removes them when the session is deleted. |
| `request-replay-cache.ts` | `(client, requestId)` idempotency with payload fingerprints and per-client plus global memory bounds. |
| `held-snapshots.ts` | Coalesces stream snapshots while a socket is buffered and flushes them behind a per-session barrier. |
| `socket-send.ts` | Outbound backpressure isolation over the `ws` socket captured from `handleUpgrade`; no private `_socket` access. |
| `ws-server.ts` | `/api/pi/ws`: upgrade auth and origin checks, zod frame validation, replay responses, welcome, pushes, ping/pong, and bounded close. |
| `server-wiring.ts` | Composes the host, routes the RPC methods, mounts image routes, attaches the WebSocket, and owns shutdown order. |
| `ws-method-schemas.ts` | Zod parameter schemas for the RPC methods `server-wiring.ts` parses, kept in their own module so the wiring file stays under the size limit. |
| `ws-session-methods.ts` | The RPC methods that carry a session id, in their own module so the wiring file stays under the size limit. |
| `host-routes.ts` | 处理模型、provider、自定义端点、宿主环境、缓存预热和全局会话默认模型的 RPC。 |
| `ecosystem-wiring.ts` | Dispatches the Stage 5 method families to the MCP, governance and session-resource route modules, and the visualize state RPCs to `visualize/ws-routes.ts`. |
| `web-ui-context.ts` | Pi extension UI bridge: select/confirm/input/editor dialogs, tool-call anchors, multi-client dismiss, timeout/abort handling, and headless safe stubs. |
| `tool-responses.ts` | Five-phase interactive tool mailbox: expected, waiting, accepted-uncommitted, superseded and stopped, with `turn_end` persistence confirmation and abort grace. |
| `ask-user-question.ts` | Built-in `ask_user_question` inline extension; isolates parallel calls in one assistant message and pre-registers the first interactive call. |
| `extensions/` | 内联 Pi 扩展：`pialo_schedule`、隐藏子智能体的 `subagents.ts`、可见子会话的 `subsessions.ts`，以及按设置开关撤下与恢复工具的 `tool-setting-gate.ts`。契约与不变式见 `extensions/DOCUMENTATION.md`。 |
| `extensions-host.ts` | Builds each session's `DefaultResourceLoader`: inline ask-user-question, MCP, tool search, skill catalog/carryover, subagents, subsessions and background commands; records loaded extensions. Also provides `buildStaticResourceLoader` (`noExtensions`, `noPromptTemplates`, `noThemes`) so cold `session.contextBreakdown` reads `AGENTS.md` and admitted skills without launching extensions or MCP servers. |
| `mcp-config.ts` | `mcp-grants.json` (`0600`, symlink-refusing), canonical entry fingerprints, target fingerprints, global/project switches and tool grants keyed by primary worktree storage directory. |
| `mcp-host.ts` | 内置 MCP 与 tool-search 工厂、服务启用与存在性门禁（写工具交互审批暂时屏蔽）、64 KiB 结果裁剪、OAuth 锁与脱敏日志尾部。`mcp` 始终作为可替换内置扩展注册，仅 `tool-search` 跟随资源开关。stdio 服务经 `LazyStdioTransport` 按需启动，HTTP 服务走 `StreamableHttpTransport`；`testServer` 探测成功后预热目录缓存，`/mcp reconnect` 与配置变更让缓存失效。 |
| `codemode-extension.ts` | Pi 的 codemode 扩展作为可替换内建插件，单独成模块以便由 `server-wiring.ts` 排到所有会改工具集的扩展之后。 |
| `mcp-routes.ts` | MCP status/config CRUD/revoke/reload/sign-in/sign-out/log RPCs and worktree-aware status fan-out. 更新或删除服务后失效该服务的目录缓存，重载先失效目录缓存再重载会话。 |
| `mcp-launch-config.ts` | stdio 服务的启动展开：`!command`、`${VAR}`、`$VAR`、`$$`、`$!` 与 `~` 的解析规则和上游一致；`resolveStdioStaticPlan` 只解析静态部分并算出配置指纹与缓存键，动态命令推迟到真正启动时才执行；`isLocalScriptMcpCommand` 将包运行器以及指向 `node_modules`/包安装目录的解释器调用识别为包命令（7 天 TTL），`isCwdDependentMcpConfig` 识别显式相对 `cwd` 或相对路径参数。 |
| `mcp-catalog-cache.ts` | 持久化的 MCP 工具目录缓存 `mcp-catalog-cache.json`（`0600`，拒符号链接）：本地命令 1 小时、包命令 7 天两层 TTL，256 条 LRU，按服务名或目录失效；文件里只有协议信息与工具定义，不写环境变量与命令输出。 |
| `mcp-lazy-stdio-transport.ts` | 继承 `StdioTransport` 的懒传输：缓存命中时用缓存的握手与工具列表应答上层而不起进程，第一次工具调用才唤醒真实子进程（single-flight），空闲 5 分钟后关闭子进程并回到休眠，上层客户端保持已连接。排队中被取消的请求不会再发给服务；唤醒握手被拒或超时会删掉缓存条目，下次走冷启动。 |
| `mcp-instance-registry.ts` | 按目录和服务名收集懒传输实例，派生服务状态：有实例已唤醒是 `connected`，有实例在唤醒是 `connecting`，有休眠实例是 `idle` 并保留工具列表，没有实例且最近一次启动失败是 `failed`。配置变更时代次加一，旧代次实例的回调一律忽略。 |
| `mcp-fake-stdio-server.ts` | 测试夹具：可脚本化的假 stdio 服务端，模拟握手、分页工具列表、慢调用、崩溃与无状态协议。 |
| `project-directory.ts` | Directory normalization (`normalizeDirectory`) and verified linked-worktree-to-primary-root resolution (`resolveProjectStorageDirectory`) shared by `project-trust.ts` and `mcp-config.ts`. |
| `project-trust.ts` | `pi-trust.json` (`0600`, symlink-refusing): `.pi/` resource trust, alias-skill trust/acknowledgements, pending-resource summary with its deferred snapshot, skill switches and disabled package sources. `builtin:mcp` always reads as enabled and `builtin:tool-search` reads its global state only; a global resource write clears the same id's project override. |
| `skills-governance.ts` | Skill admission across project (`.pi/skills` and ancestor `.agents/skills` up to the Git root), builtin, user (`<agentDir>/skills` and `~/.agents/skills`) and alias scopes, 2% catalog budget, `skill_search`, distinctive-term hints and compaction carryover. |
| `skills-store.ts` | Managed skill listing, markdown read/create/update/delete, 128 KiB bound, atomic writes behind validated roots. |
| `prompts-store.ts` | Prompt template listing and file operations under the user and project prompt roots, including package templates. |
| `catalog-resources.ts` | Builds skill and prompt candidates from the Pi package resolver and alias directories for the Settings catalog. |
| `external-skill-scan.ts` | Read-only scan of Claude Code and its plugins, Codex, Copilot, Gemini, `.agents` and project alias skill folders. Follows top-level linked skills and ignores links inside a skill. |
| `external-mcp-scan.ts` | Read-only scan of Claude Desktop, Claude Code, Cursor, Codex TOML and OpenCode MCP configurations, with redacted targets and risks. |
| `import-routes.ts` | Binds skill and MCP scans to their client and directory, rechecks source versions and project trust, stages skill copies under a managed root, creates MCP entries only, and refreshes the written scope. |
| `packages-catalog.ts` | Read-only package/extension/skill/prompt/theme catalog through `DefaultPackageManager.resolve()`, merged with the runtime extension cache keyed by canonical directory, falling back to the last load recorded for that extension path when the viewed directory has none, package and resource switches, install/remove/update and update checks. Internal `builtin:*` and `<inline:*` extensions never enter the cache or the list; disabled packages are read live so a switch applies without a restart. |
| `packages-identity.ts` | One package identity for npm versions, Git refs and local paths that share a repository through linked worktrees. |
| `session-tree.ts` | `session.getTree`, branch navigation with an optional expected leaf, fork at a completed entry (directory attach, title inheritance, unanswered-tool-call refusal, `session_before_fork`, the copy's `session_start`, and a `pialo:subsession-fork` boundary after `createBranchedSession`) and the real slash-command directory. |
| `agent-definitions.ts` | 角色定义：`<agentDir>/agents`、受信任项目的 `.agents/agents` 与 `.pi/agents`，YAML frontmatter 与旧纯 Markdown 文件，诊断、内容版本，以及 `agents.list` / `agents.save` / `agents.remove` 共用的读写锁。 |
| `delegation-wiring.ts` | 双插件装配：创建隐藏子智能体运行时、子会话运行时、共享开关控制器和两个扩展工厂。子会话运行时经 `subsession-dispatch.ts` 独立投递结算报告、经家族花名册与唤醒预算驱动父会话，并把 `session-interventions.ts` 的干预能力注入跨会话操作。`server-wiring.ts` 只提供会话、目录和运行时的访问回调。 |
| `delegation-config.ts` | 委派配置：按“调用值、角色值、父会话值”解析模型与 thinking，得出角色工具上限，并把它作为 `pialo:delegation-config` 条目随会话保存和读回。 |
| `delegation-slots.ts` | 隐藏执行槽：按根会话计数，队首等待者在释放时直接接槽，取消的等待者退出队列。 |
| `subagents-host.ts` | `Agent`, `subagent_result`, `subagent_send`, `subagent_list` and `subagent_stop`, one resolved role config per task, one execution record per run with its own ids and usage, resume into the same transcript, live progress, a bounded framed hand-back, stop attribution, four root-scoped slots, the `max_turns` limit, isolated transcripts under `<PIALO_DATA_DIR>/subagents/<parentId>/`, parent usage and cascade cleanup. A name addresses a child inside its direct parent; a stop carries the execution the caller saw. |
| `subsessions-host.ts` | 会话管理运行时：解析模型与 thinking，构建家族花名册与上下文水位，把子会话结算交给 `subsession-dispatch.ts` 独立投递，把跨会话查询与通信委托给 `session-management-ops.ts`，处理 `offer` 两步流、`briefOwed` 空壳、提案启动、`hand_off_to_session` 与 `subsessionNewTaskPrompt` 自动接受；`detachSubsession` 对在线与冷盘会话追加 `kind: 'detached'` 并广播 `session.lineageChanged`；转换入口要求双开关同时开启。 |
| `session-management-ops.ts` | 跨会话查询、通信与干预实现：解析同家族短名、`"parent"`、`"self"` 及同机任意会话，提供 `session_list` / `session_info`（元数据、五态与运行态字段）/ `session_read` / `session_search` / `session_send`（非家族目标需用户确认；`delivery: 'steer'` 仅限祖先向 managed 运行中后代，空闲退化为普通发送）、`session_stop`（叶子优先级联停止 managed 后代：取消 wait、写非指令注记、中止回合与隐藏子智能体，默认保留后台命令）与 `session_archive`（要求目标全子树空闲且无运行中后台命令，经注入的 archiveSessions 落盘并清理 dispatch 追踪）。 |
| `subsessions-tools.ts` | `start_session`、`hand_off_to_session`、`dismiss_task` 的参数 Schema、校验与结果信封；移交仅对非子会话注册；`<side-sessions-event>` 自动唤醒回合允许在当前项目以 `context: 'fresh'` 启动新会话（每次人工发言后上限 5 次），拒绝 `fork` 与其他非用户回合的 `user_asked`。`fresh` 简报至少 80 字符、`prompt + background` 不超过 32000 字符，`offer` 通过 `ToolResponseRegistry` 挂起并在返回前提交 details。 |
| `subsessions-family-tools.ts` | `session_list` / `session_info` / `session_read` / `session_search` / `session_send` / `session_stop` / `session_archive` 七个 `session_management` 命名空间工具（开启 `tool_search` 时 `exposure: 'deferred'`，关闭时降级 `direct`）的参数 Schema 与结果信封；工具描述与 `SUBSESSIONS_TOOL_DETAILS` 同源供插件目录复用。 |
| `session-wake-budget.ts` | 每会话自动唤醒预算：连续自动唤醒上限（父会话 30、Lead 50）、用户中止/出错后暂停并给出 `wake_cap` / `stopped` / `error` 原因，用户发言或手动 `subsession.resumeWake` 清零恢复；状态随 dispatch 文档持久化。 |
| `subsession-dispatch.ts` | 独立派发引擎：`<PIALO_DATA_DIR>/subsession-dispatch/state.json`（0600、临时文件原子替换、写链串行、损坏文件先备份再重建）；每个子会话一条跟踪记录（ownership、follow、唤醒偏好、游标、待发/挂起投递），按子会话独立投递，投递前 `deliveryId` 先落盘再发送并以 `parentBranchHasDelivery` 幂等去重；冷盘目标 `ensureAttached` 拉活、归档目标静默清理，后台守望在最后一条后台命令结束 30 秒宽限后补发 `background_ended`，协作子会话仅入队不唤醒。配合 `lead-report-batch.ts` 对 Lead 常规托管子会话汇报默认攒批并在异常/阻塞/超时看门狗到达时先冲批再立即唤醒；`hasPendingDeliveryForParent` 覆盖攒批队列以保护零 LLM 休眠压缩不抢跑。 |
| `lead-report-batch.ts` | Lead 常规汇报攒批控制器与纯格式化：按同父会话持久化 `batchedLeadReports`，同子会话同 `leafId` 去重，有其他活跃托管兄弟时按 20 分钟窗口、否则按 2 秒防抖合批投递。 |
| `subsession-report.ts` | 子会话结算报告的纯格式化：16,000 字符预算的头尾 60/40 裁切、插话块置顶、运行中工作与后台收尾段落、`needs_user` 去抖与投递状态判定。 |
| `subsession-watchdog.ts` | 确定性看门狗：60 秒扫描一次派发跟踪的子会话，静默 15 分钟发 `stalled`、回合超 30 分钟每 30 分钟发 `long_running`；活动变化重置节流锚，单次扫描每子会话至多一条通知；只向父会话投递 `<subsession-watchdog>` 通知，绝不主动终止子会话。 |
| `session-activity.ts` | Pi 事件流驱动的会话活动心跳：`turnStartedAt`、按 5 秒节流刷新的 `lastActivityAt`、活跃工具快照（名称、120 字符脱敏参数预览、起始时间），结算时清零；`sanitizeSensitiveText`/`sanitizeToolPreview` 是 token/secret/password/api key/authorization 值的统一脱敏出口。 |
| `own-work-probe.ts` | 子会话自身工作探针：汇总运行中的后台命令（120 字符预览+秒数）与运行中/排队的隐藏子智能体；`parentBranchHasDeliveryId` 在父分支上查找 custom_message 投递 id 供幂等去重。 |
| `session-interventions.ts` | 干预与观测装配工厂：把 sessionManager 的 `steer`/`abort`、后台命令快照与清理、隐藏子智能体停止与列表、归档落盘闭包装配成 `subsessions-host.ts` 消费的可选依赖；`ownWorkProbe` 复用同一后台/子智能体源。 |
| `subsession-roster.ts` | 跨目录家族花名册：从全量会话摘要沿谱系求家族根，跳过 `/btw`、已解绑与已归档会话，统一五态（运行中的后台命令也算 `working`），名册行追加回合时长、静默时长、活跃工具与后台命令数摘要，并附带实时或最近一次落盘的上下文占用比例和压缩线；花名册展示排除调用者自身，且只在回合入口的 `context` 钩子注入，不在工具循环 `toolResult` 后追加。 |
| `subsession-handback.ts` | 跨会话通信的纯格式化：默认最近 40 条（上限 500、支持 `before_entry_id` 严格游标翻页）、32 KiB UTF-8 页预算的 transcript 摘要（工具调用渲染为 120 字符脱敏参数预览、`toolResult` 渲染为单行状态+行数+末尾 240 字符脱敏摘要、按消息粒度裁切以保持翻页游标连续），以及会话列表、元数据快照（含运行态字段）、搜索摘录、`session_read` 与跨会话 `session_send` 的两空格非指令边框。 |
| `subsessions-routes.ts` | `subsession.listProposals` / `startProposal` / `dismissProposal` / `listQueuedNotes` / `resumeWake` RPC：校验参数、调用子会话运行时并推送 `subsession.proposalsChanged`。 |
| `subsession-proposals.ts` | `own_initiative` 提案存储：每个父会话一个 `<PIALO_DATA_DIR>/subsession-proposals/<id>.json`，0700/0600、拒符号链接、文件锁与原子写；单回合 3 张、队列 20 张 FIFO、7 天 TTL，`claimForStart` / `markStarted` / `dismiss` 提供 CAS 与幂等。 |
| `session-waits-store.ts` | 会话等待持久化：`<PIALO_DATA_DIR>/session-waits/state.json`（0600、临时文件原子替换、写链串行、损坏先备份 `.corrupt-<ts>` 再重建）；全局 200 条、单会话 20 条、单条 16 KiB；API 全异步，写盘成功才提交内存，失败回滚并拒写。 |
| `session-waits-worker.ts` | 等待脚本 worker：`worker_threads` + 桥接 RPC 20 次上限，主线程注入 `tools.now` 同步时钟；脚本体经 `(async (state, tools) => {...})` 包装运行，state 变更随结构化克隆回传。 |
| `session-waits-sandbox.ts` | 无模型脚本沙箱：静态黑名单（`process` / `require` / `import` / `fetch` / `globalThis` / `Function` / `eval` / `__proto__` / `constructor` 链，词边界）先行拒绝，再入 null 原型 vm 上下文（禁字符串生成与 WASM）；解释返回值——非空字符串或 `{ wake }` 结束等待（文本去 `<>` 压空白截 4000），空 state 折叠为 null。 |
| `session-waits-runtime.ts` | 会话等待运行时：单主定时器按最早 `nextCheckAt` 调度，tick 先自检设置开关（关闭即清空全部）；timer 等待到期直接投递，script 等待跑沙箱检查，唤醒经共享唤醒预算（超限转 `paused`），投递失败按 2s 指数退避至多 8 次；`subsession.resumeWake` 把 `paused` 等待拉回 `waiting` 并立即 tick；宿主重启时恢复已过期投递。 |
| `session-waits-host.ts` | 等待宿主装配：store + 只读会话桥（list/info/read 直通 + `gitStatus` 经全局 git 端口按 wait.directory 执行）+ 运行时 + `session_wait` 扩展工厂 + WS 路由；`attachSessionWaitsHost` 从 `sessionManager` 惰性拉起，publish 把 `session.waitsChanged` 推给 UI。 |
| `session-waits-routes.ts` | `session.listWaits` / `session.stopWait` RPC：zod 校验参数、调用运行时快照，`stopWait` 后向订阅者推送变更快照。 |
| `session-lead/brief-document.ts` | Lead 简报文档纯逻辑：自由区 + `<!-- pialo:strands -->` + `### <id>` 条线解析（手写标题归入自由区、条线内标题终止该条线），单条线 600 字符、整份 12,000 字符、9,000 警戒；find 唯一性原子编辑，任一 miss 或多次命中整体拒绝。 |
| `session-lead/brief-store.ts` | 简报持久化：`<PIALO_DATA_DIR>/leads/<id>.md` 与 `.entry.md`，0600、临时文件原子替换、按会话文件锁、拒符号链接；会话删除时清理。 |
| `session-lead/tools.ts` | `lead_brief` / `lead_digest` 工具：无参读取、brief/edits/strands 原子更新（返回文件路径与占用）、digest 3/8/5/3 行上限与可选 12 条结构化 `tasks`（依赖/耗时/证据/子会话 ID）且需非空简报、自动剔除已忽略建议；`before_agent_start` 按设置与 Lead 身份门控并按 `isModelApprovalEnabled` 附加 `leadGuidance`，`context` 钩子每对话段注入一次 entry 快照。 |
| `session-lead/model-approval.ts` | 可选的 Lead 托管子会话模型一次性审批（默认关闭）：批准后写入 `pialo.lead.approvedModels` 并在后续任务中复用，拒绝时附带原因中止创建。 |
| `session-lead/runtime.ts` | Lead 运行时：`pialo.lead` 元数据读写、`setEnabled`（子会话拒绝）、`handOverSession`、`dismissSuggestion`（50 条 FIFO）、`readBrief`、睡眠压缩与恢复、quiet 标志。 |
| `session-lead/handover.ts` | 移交事务：拒绝跨项目主仓库、已归档、Lead 自身、子会话与带活跃子会话目标；树锁内写谱系+镜像元数据+注册 dispatch+唤醒 Lead，任一步失败按序补偿回滚。 |
| `session-lead/sleep-compaction.ts` | 零模型睡眠压缩：缓存 TTL（Claude 5m、其余 60m）+30 秒调度，需可读非空简报与 token 阈值（200k 与 75% 窗口取小）；2 分钟令牌 + quiet 标志，`before_compact` 返回简报摘要（零 LLM），简报丢失强制 `cancel: true` 绝不回落付费摘要；回合开始取消定时器。 |
| `session-lead/routes.ts` | `lead.setEnabled` / `lead.readBrief` / `lead.dismissSuggestion` / `lead.handOverSession` 四个 RPC：zod 校验后转调运行时。 |
| `subsession-messages.ts` | 子会话首条消息模板、移交正文与提案启动备注的纯格式化函数。 |
| `session-fork-snapshot.ts` | 共享 fork 快照：按工具调用锚点截取父分支、过滤内部条目、补齐合成工具结果；可见子会话写 `pialo:subsession-fork` 边界，二次拷贝跳过该边界。`cloneForkVisualizations` 把一个 fork 的快照与微件状态一起克隆到新会话，是五处分叉入口共用的接线。 |
| `subagent-results.ts` | 读取在线或已落盘子智能体的终态报告，返回执行是否已结算；在 `turn_end` 按父会话实例、插件代次、工具调用号和报告正文确认读取后，按执行号取消待发完成通知。 |
| `subagent-activity.ts` | 子会话流事件的纯聚合器：把 `AgentSessionEvent` 归约成有界活动状态（阶段、回合数、思考与正文字符数、240 字草稿、最近 30 步），并返回每个事件该刷新条目、发布资源还是落盘等待的旗标；高频流事件全部安静。 |
| `subagent-handback.ts` | Pure formatters: the two-space report frame, failure and max-turn partial progress, the 8 KiB live snapshot, `<task-notification>`, and `<subsession-event>`. |
| `read-only-bash.ts` | 只读角色的 bash 命令校验器：fail-closed 的 POSIX 词法扫描（拒绝命令替换、参数展开、括号组与除 `2>&1`、`2>/dev/null` 外的全部重定向）叠加命令白名单、git 子命令白名单与限参辅助命令，git 与 GNU 工具的黑名单选项按前缀缩写匹配。 |
| `subagent-fork.ts` | 隐藏子智能体的 fork 包装：复用 `session-fork-snapshot.ts` 在派发 assistant 条目截取父分支，闭合同批悬空工具调用并写入 `pialo:subagent-fork` 边界。`displaySubagentTranscriptOf` 在详情、目标窗口和搜索里隐藏继承前缀。 |
| `subagent-worktree.ts` | Worktree lifecycle behind a small port: resolve the base commit, create or reuse a checkout, and settle it. A clean checkout is removed; changes, commits, ignored artifacts, probe failures and late writes keep it. A cold `active` record reads as `kept`. |
| `subagent-promotion.ts` | `subagent.promote`：把已结算的子智能体转成普通子会话。预留固定目标 ID，副本在暂存目录逐条写入并跳过 `pialo:delegation-config`、`pialo:subagent-*` 与 `pialo:session-lineage`；补齐悬空工具调用后写入 `pialo:subsession-fork` 边界，再保存谱系，写完一次 rename 落位。保留的工作树是副本的目标目录。 |
| `background-command-log-format.ts` | 后台命令日志纯格式化与 UTF-8 安全切片辅助（头尾选择、合并、问题提示与状态标题），供日志缓冲与存储复用。 |
| `background-command-log.ts` | 后台命令规范化日志缓冲：分流解码后统一将 CRLF 转为 LF、剥离 ANSI CSI/OSC、在未结束行内处理 `\r` 覆写并按 64 KiB 安全折行；保留 40 行 / 8 KiB 头部与 64 KiB 滚动尾部，提供传统 `4 KiB / 40 行` 预览、模型 `16 KiB / 200 行` 尾部或头尾拼接预览及按行分页读取。 |
| `background-command-log-store.ts` | 宿主私有临时日志存储：位于 `<dataDir>/background-command-logs/<instanceId>/`，`0700`/`0600` 与 `wx` 独占创建并拒符号链接；单条 64 MiB、单会话 256 MiB 配额与待写 4 MiB 放弃写盘保护，稀疏行索引流式按行读取，结算后 24 小时过期定时器与启动时已确认退出实例目录清理。 |
| `background-commands.ts` | `background_command` 的 start/list/output/stop：每会话 8 个活跃槽位，按完成顺序保留最近 20 条，接入规范化日志与惰性落盘，`start`/`output` 支持可选 `waitMs`（0-30,000 ms），截断时透出 `fullLogPath` 供 `read`/`grep` 查阅；一次结算，失败完成通知只带行列字节统计而不附原始日志。命令快照带启动时的规范化目录。 |
| `resources-routes.ts` | 会话资源快照、子智能体 transcript/stop，以及后台命令的按行分页 output/stop RPC。严格校验分页参数并拒绝未知字段，不向 UI 透出宿主机日志路径。stop 等待结算，超时返回 `SESSION_BUSY`。 |
| `governance-routes.ts` | Project trust, skills, packages and session-tree RPCs. Every package mutation publishes `catalog.changed` for its scope, except the two plugin switches that the delegation wiring already publishes. |
| `todos/`, `todos-routes.ts`, `todos-host.ts` | 会话级 Todo 列表：分支派生、`TodoWrite` 工具、面板的只读 RPC，以及把它们装配进宿主的对象。契约与不变式见 `todos/DOCUMENTATION.md`。 |
| `plan-mode/` | Plan 模式与计划评审：路径安全守卫、分支状态派生、静态规划指令与 `pialo-plan-mode` 扩展、子智能体只读收紧、手动 `reviewer` 评审协调器、三出口审批快照交接、`session.plan*` WS 路由及宿主装配。契约与不变式见 `plan-mode/DOCUMENTATION.md`。 |
| `context-breakdown.ts` | 从在线或重附着的 `AgentSession` 计算上下文窗口各分类（系统提示词、指令文件、技能索引、活跃与延迟系统工具、活跃与延迟 MCP 工具、取自 `mcp_servers` 与 `codemode` 两段的 MCP 服务说明、对话消息及剩余空间）的 token 用量与下钻明细，支撑 `session.contextBreakdown`。对话分类另按内容估算四类权重并用同一配平函数对齐权威 `messages` 总量，输出前 5 大工具；分支扫描产出压缩、分支总结、模型切换与缓存失效事件，以及供概览使用的轻量分步趋势 `trendSteps`。 |
| `context-cache-stats.ts` | 只读公开 `SessionEntry` 的分支扫描器：按上一步请求总量与 `cacheRead` 的差值识别缓存失效，记录缺失 Token、按模型缓存读取单价折算的成本、空闲时长与是否切模型。压缩、分支总结与 fork 边界只重置比较基线，保留“该供应商报过缓存”的锁存；fork 之后的统计丢弃父会话账单。 |
| `context-request.ts` | `session.contextRequest` 的投影器：按口径 A 选择目标叶节点与对比基线，用公开 `buildSessionProjection` 构建实际请求，把图片转成引用、剥离非模型字段、单字段限 64 KiB，并在超帧预算时依次清 `raw`、截留尾部条目。 |
| `session-context.ts` | 把上下文只读查询（`session.contextBreakdown` 与 `session.contextRequest`）从 `session-manager.ts` 收拢出来的读取器；`session.contextBreakdown` 对在线会话走内存，对冷会话直接只读磁盘分支与静态资源加载器（不触发附着），`session.contextRequest` 继续按需附着以获取完整原始请求快照。 |
| `session-usage.ts` | 按 `getSessionStats()` 相同的条目范围累加已上报的 `usage.reasoning`，供 `session.getStats` 补齐可选推理总量；没有任何上报时返回 `undefined`。`computeSessionStatsOfManager` 与 `computeContextUsageOfManager` 对没有附着的会话只用 `SessionManager` 算出同一份统计与上下文占用。 |
| `session-reader.ts` | 会话读取门面：`session.getMessages` 与 `session.getStats` 对在线会话走内存，对其余会话直接读磁盘 JSONL（不等待进行中的后台附着，仅在冷读缺失时兜底等待，且 `getMessages` 只对当前分页选中的消息执行图片投影、`getStats` 单次打开）；拆除进行中返回 `SESSION_BUSY`。 |
| `session-attacher.ts` | 按需附着：把写入与运行入口对冷会话的附着串行化，等待同一会话进行中的拆除，复用进行中的附着，目录缓存过期时回退磁盘发现。 |
| `session-directory-index.ts` | 会话目录的 LRU 索引（2048 条），供冷会话的提示词、图片回源和 Lead 谱系写入在不扫描磁盘的前提下定位会话目录。 |
| `session-idle-reaper.ts` | 空闲会话回收器：每 60 秒扫描一次，回收完全空闲超过 10 分钟的会话，或在已附着会话超过 3 个时回收空闲满 2 分钟的最旧会话；并发拆除有上限，定时器不阻止进程退出。 |

## Invariants

- `relocateSessionDirectory` closes both the requested source directory and its canonical realpath before tearing down a live session (abort, settle, dispose without clearing `stateStore`), then rewrites the JSONL header `cwd` through a temporary file with `datasync` and `rename`, verifies the destination header and message history, and only then removes the source file. If a live session has not written a JSONL transcript yet (`SESSION_NOT_FOUND`), relocation updates its destination directory directly instead of rejecting, and preserves and relocates `stateStore`. It appends one `custom` entry of type `pialo.session.directory-relocation` whose parent is the previous leaf, so the message branch stays connected. `listSessionsUnderRoots` reports sessions inside a checkout, including its subdirectories, without changing archive, metadata or title stores keyed by session id.

- 编辑历史消息时，导航和随后提示词各自校验预期叶节点。提示词允许叶节点之后的模型、思考级别与会话标题记录；其他记录或活跃回合阻止提交。树导航期间宿主拒绝并发输入和模型变更。

- 后台命令只发布启动、终态和清理三个变化点。日志写入内存尾部，不触发资源快照或状态写入。`truncated` 在写入同一数据块时置位，终态快照自带该标志。

1. **Environment before Pi.** `applyLoginShellEnvSnapshot()` runs first,
   `applyHostEnvironment()` runs immediately after it, and only then may a Pi
   value be constructed. No module calls `getAgentDir()` at module evaluation.
2. **The Pi environment file is separate.** `/api/environment*` owns
   `environment.json`; this host owns `pi-environment.json`. Neither writes the
   other. `PIALO_*`, `PATH`, `HOME`, `USERPROFILE`, `NODE_OPTIONS` and
   `PI_CODING_AGENT_DIR` are reserved and cannot be set by the file.
3. **One settings factory.** All Pi settings come from `createPiSettings` in
   `settings-view.ts`, enforced by `pialo/single-pi-settings-factory`. Session
   settings override image resizing and cache warming on the instance so a Pi
   `reload()` or `save()` cannot restore Pi's defaults.
4. **Directory is the scope.** Every session lookup is keyed by a directory
   normalized through `validateDirectoryPath()` (realpath). The host never
   carries a workspace id, so `/var` and `/private/var` name one directory.
5. **Images are references, not files.** The host never writes a copy of an
   image. A message image becomes `RefImage`; the base64 string is kept in a
   bounded LRU, and a cache miss rescans the live session. Deleting a session
   installs a tombstone, which makes the image 404 immediately. Image responses
   carry `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`
   and `Content-Security-Policy: sandbox; default-src 'none'`.
6. **Every socket is authenticated by the existing chain.** The gateway reuses
   `isOpaqueOriginRequest`, `isPasswordlessSocketOriginAllowed`,
   `uiAuthController.ensureSessionToken` and `isRequestOriginAllowed`. A URL
   token opens `/api/pi/ws` and `/api/pi/images/<session>/<sha256>` only.
7. **A replay is exactly one execution.** The fingerprint covers method, params
   and session id. Per-client limits are 512 live, 2048 tracked and 16 MiB; the
   global limits are 256 clients and 64 MiB. Evicted settled results stay
   tracked but unretained, so a retry reports `REQUEST_REPLAY_UNRETAINED` rather
   than running twice. A `safeReplay` welcome tells the client that IDs in its
   resume frame can only read retained results. An expired or evicted namespace
   returns `REQUEST_REPLAY_UNRETAINED` and the client refreshes authoritative state.
8. **Slow consumers cannot grow memory.** Every outbound frame is measured after
   serialization (UTF-8, escaping included) against 16 MiB: pushes shrink their
   long strings first and keep their identity, RPC replies shrink or return a
   typed small error, and a single transcript message is capped at 8 MiB while
   its tool-call group stays on one page. Outbound data over 256 MiB quarantines
   the socket, a `drain` listener or the 1 s reconciler closes it once empty, and
   a socket that never drains is terminated after 30 s. Held snapshots carry a
   32 MiB byte budget; exceeding it closes the connection with 1013 after a
   warning, so the client reconnects and re-reads. A socket with buffered frames
   cannot answer pings in time, so the heartbeat reads progress instead: a
   falling buffer or a drain resets its clock, and only 120 s without progress
   closes it with `1013`. A heartbeat timeout therefore means a socket with an
   empty buffer stopped answering.
9. **Shutdown is ordered and bounded.** Cancelling provider logins starts
   shutdown. The gateway stops accepting upgrades and terminates its sockets,
   including replaced connections, while MCP sign-ins, subagents and background
   commands shut down. MCP aborts probes in preparation and releases pending
   input. Subagents recheck cancellation after loader and session creation, and
   a POSIX background group that remains alive receives `SIGKILL`. Session
   shutdown uses a 3 s per-session budget. The host then settles credential
   writes and resets images. Pi waits for pending writes and absorbs their
   failures. The host reports deadline expiry and visible rejections. An isolated
   OAuth rotation test rereads `auth.json` after settlement.
10. **Deletion is recoverable.** A transcript is moved to the OS trash. When the
    trash fails the tombstone is removed and the session stays, so a failure
    never becomes a permanent delete.
11. **A saved model is never silently replaced.** When the model a transcript
    names is unavailable, the session attaches without a model, the summary
    reports `model: null`, and runs are refused until `session.setModel` picks
    one explicitly.
12. **Login capability is the provider's own.** `loginSupported` comes from the
    provider's `auth.oauth` / `auth.apiKey.login` surface, and
    `provider.loginStart` refuses a method the provider does not offer.
13. **An import is a copy from a verified source.** A scan stores the source
    path, version and base directory on the host. `import.runSkills` rechecks
    the client, directory, version, target absence and project trust before
    writing; the target folder comes from `skillImportSlug` in
    `@pialo/contracts`, which the settings UI also uses to mark candidates
    that would collide. The copy goes into a staging directory under the
    managed root, skips symlinks inside the skill, enforces the entry,
    attachment, total and file-count bounds, and is renamed into place only
    after every file passes. A failed item leaves the target untouched and the
    other items continue.
14. **An MCP import is create-only.** `import.runMcp` rechecks the scan client,
    directory, source version and project trust, then calls `addServer` for
    each candidate. A same-name target is skipped, project candidates with
    credentials or `auth` are failed, and the status returned to the client is
    the authoritative user or project projection.
15. **An MCP probe is temporary.** `mcp.testServer` reads one saved entry,
    rechecks its effective fingerprint, enable state, scope and project
    trust for project-scope entries, connects with a fresh client, lists tools,
    and closes the client and child process. It never opens OAuth, writes a tool
    grant or reuses a chat connection. A completed probe writes its outcome
    (`connected` with discovered tools, `needs-auth`, or `failed` with redacted
    error) into the in-memory status cache for its scope and publishes
    `mcp.status`; rejected preconditions and cancelled probes leave the cache
    untouched. Enabled servers without a recorded session connection or probe
    report `idle` rather than `connecting`. In live sessions, the host wraps
    the built-in `mcp` extension's `registerTool` surface so servers loaded from
    `mcp.json` record `connected` and their active tool names as soon as they
    register tools, since `mcp_servers_change` fires only for extension-registered
    servers. `publishMcpStatus` emits `{ directory: null, status }` before
    fanning out to active directories so the global MCP page receives updates.
16. **Package identity is the switch key.** npm versions, Git refs and local
    paths in linked worktrees resolve to one identity, so a disable written
    under an older source still applies. Enabling removes every stale key for
    the same identity. Update checks cache a successful result for five
    minutes per directory and `force` bypasses it; package changes clear it.
17. **Top-level resource switches reach the runtime.** `builtin:tool-search` and
    `extension:<path>` switches are stored in `pi-trust.json`; `builtin:mcp` has no
    switch and is always mounted. The extension host filters loaded extensions by
    the same scope rule the catalog uses, and the catalog lists every local file
    `DefaultPackageManager.resolve()` finds, disabled ones included, so Settings
    can show and re-enable them.
18. **An MCP entry follows its user base, project config lives in `.agents`, and config errors are per file.**
    Enabled user servers connect across all projects without per-project approval,
    and project entries from `<directory>/.agents/mcp.json`, plus the legacy
    `<directory>/.pi/mcp.json`, connect once the project's `.pi` resources
    are trusted (`piResourceTrust === 'granted'`). A project entry that only overrides fields inherits the user server, so the
    user global switch holds for both: the `mcp-grants.json` global override,
    else the user declaration's `enabled`, default on. A project entry with its
    own `command` or `url` is independent: `globalEnabled` is `true` and only
    the directory switch and its own declaration apply. A directory switch wins
    over the declaration's `enabled`; a project enable request is refused while
    the user base is off. Project overrides and tool grants in `mcp-grants.json`
    use `resolveProjectStorageDirectory`, so linked worktrees share the primary
    worktree's switches and grants while reading each checkout's own project config.
    A Settings create or edit writes `<directory>/.agents/mcp.json`. A project write
    also drops the same name from `.pi/mcp.json` when that file still defines it, so
    one server never has two definitions; the legacy entry is shadowed anyway, and
    leaving it behind would keep a stale copy that a later edit could resurrect.
    A project entry in
    `.agents` wins over the same name in `.pi`, and a remove clears the name from
    both files. `mcp.getConfig` returns the merged project view and names the
    `.agents` file as its path. `target` is the grant fingerprint, so a client
    that shows the entry reads `targetLabel` for the command or URL.
    `mcp.status` reports `globalEnabled`, and a client
    that reads a snapshot without it treats the global state as unknown instead
    of writing a project switch. `mcp.setServerEnabled` takes an explicit
    `global` or `project` scope, validates a global target against the user
    config and a project target against the directory's effective entries, fans
    out `mcp.status` and `catalog.changed` to active linked worktrees of the
    same primary checkout, and publishes `catalog.changed` for the written scope.
    `mcp.status` reports `configErrors` for each unreadable config and keeps the
    entries from the healthy file. Mutations and `mcp.getConfig` still refuse a
    broken target. A leading UTF-8 BOM is accepted. Legacy `approvals` entries
    in existing `mcp-grants.json` files are ignored cleanly on read.
19. **Managed documents are rooted and versioned.** `skills.*` and
    `prompts.*` writes resolve an id against the current candidate list, stay
    inside `<agentDir>/skills`, `<agentDir>/prompts`, `<directory>/.pi/skills`
    or `<directory>/.pi/prompts`, refuse symbolic links on the path, require
    the mtime returned by the read, and verify project trust before a project
    write. Package, alias and built-in entries are read-only. A successful
    write reloads the affected sessions and publishes `catalog.changed`.
20. **The global switch wins over project switches.** Global disabled ids and
    per-project overrides live in `pi-trust.json`. A user or built-in skill is
    enabled only while its global id is on and its override allows it, with
    `null` meaning inherit. A project override never reopens a globally closed
    skill: the settings list and session admission read that one rule from
    `skillSwitchState`, and a project enable request is refused while the
    global id is off. The stored override stays for when the global id comes
    back, and enabling a shared skill in a project clears the override instead
    of writing `true`. Trust decisions are separate: they still gate project
    and alias skills, and a package switch still controls package skills.
21. **A built-in skill is known by its folder.** The skills under
    `server/built-in-skills/` (resolved per call by `resolveBuiltInSkillDirs()`
    in `skills-governance.ts`, which prefers `PIALO_BUILTIN_SKILLS_DIR` and
    copies into the build by `build-server.mjs`) load as `scope: 'builtin'`,
    read-only, with the id `builtin:<name>`, so the global and project skill
    switches can turn them off. They are recognized by path: Pi never marks a
    skill it loads from disk as `source: 'builtin'`, because the resource
    loader recomputes every skill's `sourceInfo` from its path, and that
    mapping only knows the agent and project folders.
    `builtin:visualize` is the exception: `agentVisualizeEnabled` gates it in
    the same admission filter that applies the skill switches, and the catalog
    builder hides it so the Skills page never offers a second switch; the
    Plugins page owns it.
22. **A session's todo list follows the session.** One in-memory service
    backs the agent tool and the panel route, so both see the same
    revision and the same serialized write queue. The list is derived
    from the session branch on a cold read and rebuilt after a restart,
    so there is no separate todo file to migrate or clean up. A failed
    or unfinished `TodoWrite` is skipped in favour of the previous
    success. Every item `completed` clears the active list, while the
    tool result keeps the full list for the transcript. Deleted sessions
    answer `SESSION_NOT_FOUND` and their cached list is dropped.
    `TodoWrite` exists only while `agentTodosToolEnabled` is on; turning
    it off removes the tool and stops the reminders.
21. **A title has one source of truth per step.** The first prompt writes a
    readable title as `first_input` before the turn starts and starts one model
    title in parallel. The readable title comes from the composer text with
    session links and image chips removed, so an attachment or a referenced
    session does not become the name. The model title and its compare-and-set
    guard use the message text, so the attachment contents and the referenced
    topic are what the model reads and what the guard compares. A manual rename
    writes `manual` through the same per-session lock only after the transcript
    change succeeds. Generated writes compare the stored source, the displayed
    name and the first message. A generation that fails keeps `first_input` for
    the rest of the process and is retried after a restart. A write dropped
    because the session left or the first message differed is retried on a later
    turn, while a name changed during generation wins.
22. **A listed summary carries the Pialo state the transcript lacks.** The
    transcript has no archive stamp and no completion receipt, so the disk
    stamps both on every listed summary from the archive index and the
    lifecycle store, for attached and cold sessions alike; `getMessages`
    stamps its summary the same way. A client that restarts therefore lists an
    archived session as archived and a read session as read. When the archive
    index cannot be read, `list` fails with `INTERNAL_ERROR` instead of listing
    archived sessions as active; `getMessages` still opens the chat and omits
    the stamp, because the transcript does not depend on the index.
23. **The global Pi settings file has one writer.** `writeHostPiSettings`,
    `writeDefaultModelSetting` and `writeCacheWarming` share a process-wide
    queue and the `.pialo.lock` lock, re-read `settings.json` inside the lock,
    merge only their own keys and atomic-replace the file. An external edit made
    before the lock and unrelated fields such as `compaction.modelOverrides`
    survive. A file that is present but unparseable fails the write with its
    method's write error and is never replaced; reads return an error instead of
    Pi defaults.
24. **Codemode mounts through Pi, after every tool gate.** `codemode-extension.ts`
    always registers `builtin:codemode` as a builtin factory, mounted last in
    `server-wiring.ts`. Pi's `DefaultPackageManager` decides whether it loads from
    the global and trusted-project `extensions` overrides, and `session-manager.ts`
    activates the loaded tool unless `defaultTools` names `-codemode`. Creating,
    attaching and reloading a session each repeat that one decision.
25. **A role file is read by precedence and saved by version.** A project's
    `.agents/agents` overrides its `.pi/agents`, which override
    `<agentDir>/agents` and then the built-in roles. Files of an untrusted
    project are not read, and a symbolic link anywhere on a path is never
    followed. A file that cannot be read or parsed only produces a
    diagnostic, and a request that names a role whose invalid file outranks
    the effective definition fails instead of falling back. A save compares
    the SHA-256 of the content that was read and leaves the disk unchanged on
    a conflict. A rename writes the new file, then removes the old one, and
    withdraws the new file when the removal fails. A remove addresses a
    file-backed role of its own scope by name, compares the same hash, and
    removes only that file; a role of another scope or a name with no file
    is refused. Reads, saves and removes share one
    lock in the data directory. A definition is addressed by its source id;
    the client never supplies a path to write or remove.
26. **A delegated run is fixed before it starts.** Every parent turn reads
    the role definitions once; the role announcement and the argument
    parsing of that turn use the same snapshot. Model and thinking each
    resolve from the call, then the role, then the parent session. A model
    is written as `provider/modelId` and must be available. An unknown
    role, an invalid definition or a role of an untrusted project fails
    before a record is created. The result holds declarations and resolved
    values only. A session created with it saves the config as a custom
    entry, which is read back when the session is reopened.
27. **A role's tool ceiling holds at the call boundary.** Each turn starts
    by removing tools outside the ceiling from the active set, and every
    tool call outside the ceiling is refused, including a call that
    another tool makes through `executeTool`. The roles named `Explore`,
    `Plan` and `reviewer` stay read-only under any definition: their
    allowed set is the built-in read-only tools (read, grep, find, ls and
    bash), narrowed only by the role's own `tools` list. For these roles
    every `bash` command is additionally checked against the read-only
    command allow list (`read-only-bash.ts`) at the call boundary; a
    command outside it is refused with a reason. Any other definition
    cannot grant a tool the parent session does not have active.
28. **A role dropped from the built-in list still names its old records.** A
    transcript written before the role summary entry carries the role prompt
    as its first user message. `inferRole` matches the current built-in
    prompts first, then the prompts of the removed `scout`, `planner` and
    `worker` roles, so an old record keeps its own name. A prompt that
    matches neither is labelled `General-purpose`. The removed roles are not
    selectable again.
29. **The role catalog rides in the conversation, not the system prompt.** A
    turn announces the catalog only when the branch carries no announcement
    or a role changed since the last one. The announcement is a hidden
    custom message whose `details` carry every role's signature; the system
    prompt keeps only the fixed delegation guidance, so a role change cannot
    invalidate the cached prefix. The last announcement is read back from
    the session branch, so reopening a session does not repeat it and an
    unchanged turn adds nothing.

22. **A turn's assistant entry id is the persisted one.** Pi dispatches
    `message_end` before it appends the message, and a `turn_end` is pushed
    while the branch leaf may already be a tool result or a custom entry. The
    host records the id `appendMessage` returns (falling back to a reverse scan
    of the branch by message reference) and attaches exactly that id to
    `turn_end`; it never reads `getLeafId()` for this. A `turn_end` with no
    match omits the field rather than guessing.
23. **A visualization snapshot belongs to one entry and one reference.** The
    key is `${entryId}:${refIndex}`, the source path is part of the record, and
    a request whose path disagrees with the stored record is refused. A
    snapshot miss captures from the work file after the message reference is
    verified; a hit never reads the work file again.
24. **A fork owns its snapshots.** Every copy that rewrites entry ids (visible
    subsession forks, `fulfillOfferBrief`, subagent forks, `subagent.promote`)
    clones the source session's snapshot files and remaps the index keys; the
    user fork and `/btw` keep Pi's entry ids, so they clone without a remap.
    Deleting the parent afterwards leaves the child readable.

## Context 面板的统计口径

- `session.contextBreakdown` 的 `messageBreakdown` 只在未压缩且对话分类大于零时返回，四项之和严格等于 `messages` 分类；`topTools` 最多 5 项。配平复用分类拆解已有的 `allocateByWeight`，不做第二轮四舍五入。
- `events` 最多保留最近 30 条结构性事件，摘要截断到 160 字符。缓存失效事件单独保留最新 10 条，两者的顺序按分支出现顺序合并，结构性事件不会被失效事件挤出。分支条目的 `timestamp` 是 ISO 字符串，统一用 `Date.parse` 转毫秒并在无效时落到 `0`；首条 `model_change` 没有前序模型，不产生切换事件。所有事件都带 `entryId`。
- `trendSteps` 保留最近 60 步，`entryId` 来自分支条目而非前端合成的消息 ID；`cost` 取该条助手消息的 `usage.cost.total`，缺失时为 `null`，绝不以 `0` 冒充。
- `session.contextRequest` 的 `stepId` 为历史助手步 `S` 时投影 `S.parentId`，因此不含 `S` 自身的回复，`totalTokens` 与趋势图的 `windowTokens` 对得上。历史快照的系统提示词、指令文件与工具声明取自投影内的 `SystemMessage`，只有 `"current"` 才合并运行态提示词与运行态工具；老会话没有 `system` 条目时回退到运行态工具集，保证 Schema 仍可查。不存在的 `stepId` 返回 `ENTRY_NOT_FOUND`，父条目缺失时按空基线处理而不是退化成当前叶节点。
- 原始请求快照先按原文计算每个条目的 Token，再把消息正文与工具参数里的图片都换成引用并剥离 `structuredContent`、`details`、`nestedCalls` 与思考签名；前缀条目与对话条目的字符串都限 64 KiB，最终帧经分级退化严格不超过 `WIRE_FRAME_BUDGET_BYTES - WIRE_RPC_ENVELOPE_SLACK_BYTES`。
- `session.getStats` 传入 `directory` 时先按目录附着历史会话；`reasoning` 只在模型或工具上报过时出现，绝不以 `0` 冒充缺失数据。
- 压缩后尚未产生新回复时，`compacted: true`，不返回 `messageBreakdown`，也不输出过期的窗口百分比。
- `mcp_instructions` 取自两个系统提示段：`mcp_servers` 段的每一行，以及 `codemode` 段里名字以 `mcp__` 开头且不带 `__<tool>` 后缀的 `- <namespace>: <说明>` 行，命名空间名后可带一段括号说明（Pi 1.10.0 起还在连的 MCP 服务器写成 `- mcp__x (connecting: ...): <说明>`，此时它还没有任何工具注册，所以判定看前缀而不看已注册工具；已注册工具的 namespace 别名仍用来把 `mcp__docs` 映射回服务器名 `docs`）。`codemode` 段的其余内容仍计入 `system_prompt`，并在提示段列表里显示为 `codemode`：发现机制的说明行、宿主自己工具的命名空间、内联的工具声明及其描述。两段按服务器名合并，同一服务器的 token 相加。无 `sections` 时两个段都只在指令文件和技能索引之外提取，用户 `AGENTS.md` 里的示例不会被当成真实段。

### 为什么按权重配平而不是逐条累加

逐条估算的取整误差会在四项之间漂移，四项之和对不上权威的 `messages` 总量。配平以权威总量为目标，把估算值当作比例，客户端因此可以放心把四项当作完整拆解展示。

### 为什么原始请求快照由 Pi 投影构建而不是抓包

抓包只能看到前端已经加载的尾部消息，拿不到系统提示词分段、工具声明和压缩摘要，也无法按历史步骤重建当时的输入。投影直接复用 Pi 的 `buildSessionProjection`，所以检查器看到的就是模型收到的内容。

### 为什么历史助手步骤投影父条目而不是包含自己的回复

第 `S` 步请求发出时，`S` 的回复还不存在。投影 `S.parentId` 才能让快照的 `totalTokens` 与趋势图上的 `windowTokens` 对账，也才能让「当前（下一次请求）」与「最后一步」的含义不重复。压缩步骤不同，它本身就是活跃窗口的起点，所以投影 `C.id`。

### 为什么缓存失效扫描只读公开条目

扫描器要同时服务在线会话和重新附着的历史会话，不能依赖 `AgentSession` 的内部状态。它只看 `assistant` 的 `usage`、`compaction`、`branch_summary`、`usage(kind="cache_warm")` 与两种 fork 边界，因此测试可以直接喂条目数组，也不需要真实供应商。

### 为什么 fork 边界清空统计而不是累加

子会话的 fork 复制了父会话的前缀，但父会话已发生的失效不是子会话的账单。边界处清空累计值，只统计边界之后子会话自己的请求；`reportedCache` 保留，供应商是否报告过缓存不因 fork 改变。

### 为什么事件与对话拆分同一次响应返回

面板在一次打开里同时需要窗口构成和演进事件，分两次请求会让两部分的截止时间不同。服务端已持有分支，扫描一次并截断到 30 条，比多一个 RPC 更省往返。

### 为什么 MCP 服务说明同时从 mcp_servers 和 codemode 两段解析

Pi 1.9.0 起，codemode 工具的描述不再内联工具声明，可从脚本调用的命名空间改为列在系统提示的 `codemode` 段，MCP 服务器的说明跟着命名空间走。只读 `mcp_servers` 段会把已注册服务器的说明算进系统提示词，面板上的 MCP 服务说明分类只剩还没连上的服务器。

Pi 1.10.0 起还在连的 MCP 服务器也以 pending 命名空间列进这一段，行里在名字后面多一段括号说明（`- mcp__x (connecting: ...): 说明`），所以解析命名空间行时允许名字后带一段括号。这时的服务器一个工具都没注册，从工具表反查命名空间找不到它，所以判定 MCP 命名空间看的是 `mcp__` 前缀。

### 为什么 codemode 排在接线最后

1.9.0 把内联声明的生成从“所有 `before_agent_start` 跑完后的请求装配”挤进了 codemode 扩展自己的 `before_agent_start`。1.8.0 进不受顺序影响，现在读到的是“有多少工具、哪些在活动”的快照。待办、后台命令、worktree、角色工具上限都在 `before_agent_start` 里改工具集，它们跑在 codemode 后面时，`only` 模式会把本轮随后被撑下的工具列进声明，模型照着调用就找不到。所以 `codemode-extension.ts` 在 `server-wiring.ts` 的清单末尾挂载，新加改工具集的扩展要排到它前面；`codemode-extension.test.ts` 锁住“段里列的是最终活动集”。

两段并不互斥。`builtin:mcp` 先于 `builtin:codemode` 注册，MCP 处理器运行时 `codemode` 段还没写入，于是 `mcp_servers` 列出全部间接服务器，随后 `codemode` 段又把它们的命名空间列一遍，模型收到的提示里也确实写了两遍。两处的 token 都真实占用上下文，所以相加；面板用服务器名作条目 id，所以合并成一行。

## Wire surface

会话切换模型或思考级别后，宿主通过 Pi 事件同步模型和级别。
会话摘要也包含这两个字段，客户端可以在重新载入时恢复当前值。

`@pialo/contracts` defines protocol version 1, the shared RPC methods and
push channels, and the frame shapes. The gateway accepts `WsRequest`, `WsAck` and
`WsResume`; everything else is answered with a typed `WsResponse` carrying one
of the compact `WsErrorCode` values. Parameters are parsed per method by zod;
the inbound frame itself is parsed before dispatch and a malformed frame never
throws out of the socket handler.

Prompt, steer and follow-up confirm when Pi accepts the input
(`preflightResult`), not when the run finishes. `session.state` carries the
derived completion and its unread flag; `session.acknowledgeCompletion` writes
the receipt. `SessionSummary.state` repeats that record on listed summaries,
and `SessionSummary.archivedAt` is present only while the session is archived:
a restored session omits it, exactly like one that was never archived.

## Deliberate choices

### 后台命令的进程边界

宿主只确认它管理的进程组。Windows 没有进程组信号，宿主以 shell 的退出作为整棵进程树结束的依据：`taskkill /T` 之后 shell 仍在就按同一预算升级到 `/T /F`，shell 退出后不再跟踪树里的其他进程。自然退出时，继承了 stdout/stderr 管道的子进程随命令一起结算，管道关闭或 shell 退出后 1 秒预算到期都会写终态。把输出重定向到文件、或用 `setsid`/`nohup` 另起进程组的子进程在 shell 退出时结算，宿主不再跟踪。主动停止和清理另有规则：必须确认进程组已经消失才结算，否则 `stop` 返回 `true` 时后台进程可能仍在运行。两种规则共用一个 `canSettle` 判断，`requestedStop` 只放行进程组已消失的情况。另一种做法是永远按进程组存活判断，但那会把已经脱离的进程算进槽位和停止等待，用户看到一条永远不结束的命令。代价是脱离的子进程需要用户自己清理。

### 启动失败与结算只发生一次

`start` 先占槽位，收到 `spawn` 事件才返回 `commandId`。同步抛错、`error` 事件和退出共用一个 `record.settled` 标记，失败时删除记录并清空子进程引用。另一种做法是乐观返回 ID，但工作目录缺失时工具会报告成功，槽位也会泄漏。

### 停止、会话销毁和宿主关闭共用终止操作

三者对同一记录调用 `startTermination`，共享已发出的 TERM 信号和 KILL 升级，每个调用方按自己的预算等待 `settled`。确认进程组已经消失的终止留在记录上，后来的停止请求复用它，不再向已经消失的进程组发信号；没有确认退出的终止被清除，再次请求会重新发信号。宿主关闭对超时的记录再发 `SIGKILL`，但只发给仍然存活的进程组，排空日志的记录只等结算。记录的公开状态保持 `running`，直到结算。停止成功后记录保留到结算完成，超时的记录留在表里供再次请求。单会话 `dispose` 在超时后仍等待 Pi 拆解完成并执行收尾，但不在调用方之后抛错。目录销毁让每个会话在拆解完成后立即执行自己的收尾，全部收尾后才删除工作树，一个会话的 `abort` 卡住不会挡住其他会话的收尾；收尾失败会阻止工作树删除，重试只重跑收尾。

### 为什么停止后台命令后要等下一条用户消息

`backgroundCommand.stop` 代表用户操作，`background_command` 的 `stop` 代表智能体操作。多个请求共享一次终止操作时，以发起者为准。若未确认退出，重试发出新信号时改记本次发起者。完成通知的英文正文标明来源，`details.stoppedBy` 取值为 `user` 或 `agent`，即使命令没有输出也一样。两种停止都不唤醒空闲会话。用户停止时，通知明确告诉智能体，只有用户再次要求才可重启。

命令自然退出且进程组已消失时，停止请求只等待最后的输出，保留原有退出结果，也允许再次启动。宿主收到用户对仍在执行的命令的停止请求时，就在该会话内拒绝原文完全相同的 `start`，避免进程退出前被重新拉起。限制随会话保存在内存中，独立于最近 20 条完成记录。空闲回收保留限制，显式销毁会话或关闭宿主会清除限制。下一条来源为 `user` 的消息实际进入会话时解除限制。输入仅入队、智能体代发和自动唤醒都不会解除限制。智能体自行停止命令后可以直接重启。

### 为什么后台命令把模型回查交给 `read`/`grep`，而 UI 走按行分页 RPC

模型工具与 Pi 宿主运行在同一执行环境内，前台 `bash` 已通过临时文件路径让模型直接复用 `read` 和 `grep`。后台命令在输出超出 `16 KiB / 200 行` 预览上限或流式超过 `64 KiB` 时惰性落盘，模型端只增 `waitMs` 并在截断时给出 `fullLogPath`，避免重复造一套弱于 ripgrep 的字节游标与字面量搜索接口；Web 与桌面端无法访问宿主机路径，因此继续通过 `backgroundCommand.output` 按 1-based 行号分页，且绝不向 UI 透出内部文件路径。

### 为什么后台日志写盘不暂停子进程管道，且只落盘已结束行

暂停 `stdout`/`stderr` 会把磁盘抖动传导成业务进程或测试挂起；异步写入队列出错或待写积压超 `4 MiB` 时直接停写、关闭句柄并标记 `write_failed`，内存头尾缓冲继续更新，进程退出码与停止语义保持不变。未遇到 `\n`（或未达 64 KiB 折行上限）的当前行留在 `openLine` 中就地处理 `\r` 覆写，使磁盘文件与内存预览的行号完全一致；结算时先将 `openLine` 落盘再发完成通知。

### 为什么 `start` 与 `output` 的 `waitMs` 唤醒条件不同

`start` 传入 `waitMs` 用于等待短命令结束并跳过重复的自然完成通知，因此仅在命令结算、超时或调用方 `AbortSignal` 取消时返回；`output` 传入 `waitMs` 用于等待常驻服务吐出就绪输出或结束，因此会在日志修订号变化、结算、超时或取消时立即返回。取消等待只结束当前工具等待，不会终止后台进程。

### 插件工具描述与工具定义同源

设置页要说明每个工具做什么，但工具名与描述只存在于扩展加载结果和工具注册处。`packages-catalog` 把 `extension.tools` 里每个 `definition.description` 写进 `WireExtensionEntry.toolDetails`，内置的 `builtin:subagents` 和 `builtin:subsessions` 条目直接引用注册时使用的 `DELEGATION_TOOL_DETAILS` 与 `SUBSESSIONS_TOOL_DETAILS`。另一种做法是在 UI 静态表里再抄一份描述，但 `codemode` 这类描述有几百字，两份文案迟早对不上，改一个工具还得记得改两处。代价是覆盖范围跟着来源走：Pi SDK 注册的 code mode 与 tool search 不在那两个内置条目里，它们的详情页只有工具名。

### 用户视图的插件工具清单回退到任意目录的加载记录

工具和命令名只存在于扩展的实际加载结果里，`DefaultPackageManager.resolve()` 只解析路径。运行时缓存以规范化目录为键，而设置里的用户级插件页没有目录；只在当前目录的记录里查，装好的包就会显示 0 个工具、0 个命令，尽管会话里这些工具已经在用。宿主因此按规范化路径另存一份加载结果，查看的目录没有该路径的记录时回退到它。写进这份记录的只有成功加载的条目：同一个扩展一次加载失败只在当前目录的记录里留下错误，不会把用户页上工作正常的清单换成 0，而成功加载后不再注册工具的扩展能正常清空旧清单。错误仍只取当前目录的记录，一个项目的加载失败不会显示在用户页。另一种做法是列清单时真的加载所有扩展，那会在服务进程里执行第三方代码，还要为它管理运行时。代价是这份记录只在内存里：宿主重启后直到有新会话再次加载某个扩展之前，它的工具和命令数显示 0，刚装好、还没有会话加载过的包也一样。

### 用户输入的显示数据

Pi 用展开后的文本运行模型。`prompt-display.ts` 在 Pi 生成用户消息时按对象绑定原始输入和结构化引用，实时事件只在发往 UI 时加上这些字段。历史把显示数据写在用户消息前的自定义条目中。会话从该消息分叉时也会带上对应条目。显示数据缺失或写入失败时，历史仍可读取用户消息。Pi 的开始回调在延迟提交实际开始时绑定显示数据。排队请求在 Pi 实际入队时更新跟踪记录。图片名按归一化后仍保留的图像内容匹配，避免缺失一张导致后续名称错位。

### 助手消息的首字延迟（TTFT）持久化

`assistant-timing.ts` 沿用与 `prompt-display.ts` 相同的自定义条目和 `WeakMap` 机制：流式响应中首个有效内容事件（文本、推理或工具调用增量）到达时记录耗时并钳制到 `durationMs`，在 `message_end` 通过 `WireAssistantMessage.firstTokenMs` 随实时事件发出，并在助手消息写入 transcript 前追加 `pialo:assistant-timing` 自定义条目。历史回读时由 `displayTranscriptOf` 通过相邻父条目恢复 `firstTokenMs`，使重载后的会话与含纯工具步骤的轮次仍能精确计算 TTFT。

### 排队消息的时间戳

Pi 在用户提交时创建 steer 和 follow-up 的消息对象，两者要等到 agent loop 的边界才真正进入对话。宿主在 `message_start` 时把这条消息的 `timestamp` 改成投递时刻，实时事件和 session 文件因此都记录投递时刻。

另一种做法是在 UI 侧按到达顺序排序。历史回放同样按 `time.created` 排序，只改实时路径会让重新打开会话后回到错位状态。改在宿主也覆盖了 `time.created` 之外的用途，比如回合耗时统计的起点。代价是这个值与 Pi 自身的时间戳语义不同，所以只在记录里的那一个对象上改一次，投递完成后立刻移除。

- **Titles start from the first prompt, then one parallel model call.** The
  first prompt gives the session an immediately readable name, so a new session
  never waits on a model. That name comes from what the person typed, with
  session links and image chips removed; the message text would name the
  session after the attachment or the reference instead. As that turn starts,
  one request with the configured `sessionTitleModel` (when it is available in
  Pi's live snapshot, otherwise falling back to the session's own model) runs in
  parallel and replaces the
  name with three to seven words. The request and its write guard both read the
  message text, because the display text holds only placeholders. Comparing the
  two, as an earlier version did, dropped the generated title for every
  attachment and referenced session and left the placeholder in the list. The
  attempt is recorded only when the title is written, so a provider failure or a
  session that left does not lock the name; the cost is one more request after a
  restart for a session that still has no generated title. A title dropped
  because the first message differed is retried on the next settle, when the
  prompt text and the stored message are the same text.
- **Default model order.** The host does not copy Pi's private
  `defaultModelPerProvider` table. It offers each provider's first available
  model from Pi's catalog, which is the same first pass Pi's own initial model
  selection makes, and never goes stale when the catalog changes. A session
  whose saved model is unavailable keeps `unavailableSavedModel` set: the wire
  reports `model: null`, every run, steer, follow-up, compact and reload is
  refused with `MODEL_UNAVAILABLE`, and only `session.setModel` clears the gate.
- **Cache warming authority.** Session settings read the configured value
  through an mtime-stamped re-read of Pi's global `settings.json` (the file is
  re-read when its mtime changes): an unset file yields `streaming`, an explicit
  `off`/`streaming`/`idle` is honoured, an invalid value falls back to
  `streaming`, and a change written by `host.cacheWarmingSet` reaches running
  sessions at their next decision point.
- **Settings writes re-read under the lock.** Pi's `FileSettingsStorage` is not
  exported, and a read outside the lock would overwrite an edit another process
  made between the read and the replace. The host therefore takes the shared
  `.pialo.lock`, reads the current file, applies only the requested fields and
  replaces the file atomically. The in-process queue keeps this host's own
  writers from interleaving those steps.
- **Codemode is a builtin factory, not a host switch.** The host has no second
  opinion about whether Code Mode is on. Pi's package resolver already owns the
  `!`/`+`/`-` override order for the global and trusted-project settings, so the
  host only registers the factory and activates what the resolver actually
  loaded. Deciding again from `settings.json` would let the two states disagree
  after a reload.
- **Server fallback strings.** `model.setServerFallback` accepts `provider/id`
  (or an id of the same provider) up to three entries, resolves them against the
  catalog, and writes the full entries Pi's schema needs, including cost.
- **Image routes.** `server-wiring.ts` builds the handler; `feature-routes-runtime.ts`
  mounts it after the authenticated `/api` middleware and before `setupProxy`.
- **Concurrent attachment.** Two callers attaching the same disk session share
  one open through an in-flight map, so a transcript is never opened twice.
- **Queue restore on abort.** `session.abort` drains the queue twice — before
  the abort and after the run settles — and merges both passes, so messages
  queued while the abort was in flight survive as restored content.
- **已提交的 steering 消息移出输入框队列。** Pi 在下一个可交付时机前持有这些消息。宿主在 Pi 确认入队的事件中记录提交标记。输入钩子在独立上下文中运行，钩子触发的其他输入不会继承标记。按索引移除条目时使用公开的队列顺序，重放已提交的输入时保留标记和 Pi 已接纳的内容。压缩前清理队列时，若仍有已提交的消息等待交付，宿主拒绝清理。停止当前运行时，宿主仍可把尚未交付的消息恢复到队列。
- **宿主通知由 Pi 管理。** 流式期间，`sendHostMessage` 传入 `triggerTurn: false`，Pi 在当前回合结束时写入通知。会话空闲时，唤醒类通知（子智能体完成、`<side-sessions-event>`）使用 `followUp` 和 `triggerTurn: true` 启动一轮请求，并在收到 `agent_start` 后立即返回，避免阻塞唤醒队列（在 Pi 的 `agent_settled` 回调窗口内由 Pi 排入回调后启动并立即返回）；启动前失败仍抛出以便调用方回滚状态。后台命令完成通知按自然退出/失败（`wakeIfIdle: true`）与主动停止（`wakeIfIdle: false`）区分，支持流式 `followUp` 与空闲 `triggerTurn: true`。删除排队消息时重放宿主通知会导致重复投递。
- **Temporary MCP switches.** `mcp.setServerEnabled` accepts `temporary: true`.
  `mcp-config.ts` holds temporary global and per-directory overrides only in
  memory without writing `mcp-grants.json`, marks affected entries with
  `temporary: true`, and drops them on host restart or on a subsequent persistent
  write for the same scope.

- **Frame budget on the serialized envelope.** A character count misses JSON
  escaping, and a per-field check misses the envelope and summary around a page.
  The gateway therefore measures `Buffer.byteLength` of the exact frame it sends
  or caches, and truncation keeps keys, order, IDs and terminal event types.
  Transcript pages fit a whole tool-call group at once so a text cut can never
  separate a `toolCallId` from its result.
- **A buffered socket is not a dead socket.** Pongs queue behind frames, so a
  client that stops reading looks like a heartbeat timeout. A socket that is
  still moving bytes resets its progress clock whenever its buffer shrinks or
  drains; only a backlog that makes no progress for 120 s is closed, with `1013`
  and its own log, which is distinguishable from a dead peer.
- **Held snapshots have a byte budget, not a count.** Snapshots coalesce per
  session and stream, so a count says nothing about memory. The budget drops the
  queue and closes the connection with `1013` when a paused client would need
  more than 32 MiB of them; the client reconnects and re-reads instead of
  rendering a silently incomplete stream.
- **Why the AGENTS editor follows Pi's candidate order.**
  `DefaultResourceLoader` loads the first existing file among
  `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md` and `CLAUDE.MD`,
  and an `AGENTS.md` next to an override never reaches the agent. The Settings
  editor resolves the same list on every read and write, so it edits the file
  that the next session actually loads. A fixed `AGENTS.md` would write text
  that Pi ignores, and would create a file that shadows an existing
  `CLAUDE.md`. A candidate the process cannot read is skipped the way Pi skips
  it. When nothing exists the editor targets `AGENTS.md`, and a save creates
  it.
- **The editor writes the comparison content, not its own memory.** A `PUT`
  carries `expectedContent`, the text the client read. The server re-reads the
  resolved file and answers `409` when they differ, which turns a concurrent
  edit in another window or editor into a visible conflict. The file is never
  deleted when the content becomes empty: an empty context file is valid and
  keeps the user's chosen name.
- **The request envelope allows 8 MiB for two 1 MiB documents.** The
  body-parser limit applies to the JSON envelope, so a save of a 1 MiB file
  carries both the new content and the content it replaces, plus escaping.
  The middleware accepts 8 MiB and the route enforces the 1 MiB document limit,
  the same limit the behavior settings field uses.
- **A symlinked context file is written through its target.** Dotfile managers
  link `AGENTS.md` into the agent directory, and Pi reads through the link. The
  editor resolves the same link before its atomic replace, so a save updates
  the managed file and leaves the link in place. The peer stores for skills,
  prompts and trust files refuse symlinks because they create new documents
  inside a root; this editor edits the context file the user already chose.
- **Why the skill scan follows top-level links.** Link managers install a
  skill directory as a symlink in `~/.claude/skills` or `~/.agents/skills`, so
  skipping every link left those installs invisible. The scan resolves an
  entry's link once to decide whether it is a skill directory or a markdown
  file, then reads through it and deduplicates by real path. A `SKILL.md` that
  is itself a link, a dangling link and a link inside a skill are still
  ignored, and the copy step skips every link inside the copied tree, so an
  import cannot pull in a file the skill does not contain.
- **Why skill switches live in `pi-trust.json`.** The same file already owns
  project trust and disabled packages, so one write path keeps the Settings
  snapshot and session admission consistent. The alternative, a separate
  settings file, would let the two disagree during a partial write. Global
  switches store disabled ids; project switches store a boolean override or
  remove the key to inherit.
- **Prompt options are filtered again, not trusted.** `before_agent_start` carries the skills the resource loader resolved, and that loader keeps its list until the session reloads; saving a plugin switch does not reload it, so a skill the admission gate has just refused can still sit in `event.systemPromptOptions.skills`. `skill_search`, the distinctive-term hints and the carryover plugin merge those prompt skills into their catalog, so both extensions take an `admit` predicate (`filterAdmittedSkills` with the same trust runtime) and run it over the prompt list before merging. Without it the leak appears only after a settings change, never at session start, which is the shape that made it easy to miss.
- **Why the managed list uses the package resolver.** `loadSkills` keeps only
  the winning entry for a name, but Settings must show same-name entries that
  were shadowed and package or `.agents` skills that the loader omits. The
  catalog therefore resolves every resource path first and applies the same
  precedence ranks Pi uses. `skills.list` reads `effective` entries from the
  same `catalog.skills.listManaged` snapshot so the chat UI catalog matches
  Settings, including package skills, while `admittedSkills` scans ancestor
  `.agents/skills` (stopping at the Git repo root) and `~/.agents/skills` with
  identical `user-agents:` / `project-agents:` IDs so trust and switches align.
- **Every copied prefix carries `pialo:subsession-fork`, and a copy never carries it forward.** The four places that copy a parent branch into a new file (a visible subsession's fork snapshot, `fulfillOfferBrief` through `applyForkSnapshot`, `subagent.promote`, and `session.getTree`'s user fork) append a `custom` entry with `data: { version: 1, anchorId }` after the copied entries. Usage statistics read that entry as the billing start, so the inherited history is not counted twice. `copySessionBranchEntries` skips an existing boundary: a session forked again must not pile up boundaries, and the newest one still marks where the current copy starts. The boundary is written before `appendDetachedSessionLineage`, so the detached lineage stays on the new side of the fork.

- **The fork title is read before the branch file is written.**
  `SessionManager.createBranchedSession()` switches the opened manager to the new
  session, and a rename made after the fork point is not on that branch. Reading
  the source title afterwards would inherit the title as it was at the fork
  point. The handler therefore resolves `resolveForkTitle(title,
  source.getSessionName())` first, then writes the branch and appends the
  resolved name to the new session.
- **Fork refuses a branch that ends in an unanswered tool call.** The branch is
  checked with the same last-assistant tail rule `session-repair.ts` uses. A new
  session opened on such a branch would otherwise get a fabricated tool result
  from `repairDanglingToolCalls`, which reports an error that never happened.
  `session.getTree` also returns the nearest safe fork entry so `/btw` can omit
  an unfinished tool call while preserving the latest safe conversation.
- **Fork emits two of Pi's three fork events.** The handler emits
  `session_before_fork` on the source session before it writes the branch file,
  with `position: "at"` because the fork point stays on the copy. A handler
  that returns `cancel` makes `session.fork` answer
  `{ session: null, cancelled: true }` and no file is written. The copy is then
  opened with `session_start` of reason `fork` and `previousSessionFile` set to
  the source, so an extension can treat it as a fork. `session_shutdown` is not
  emitted: Pi sends it because `fork()` replaces the current runtime, while the
  host keeps the source session alive, and a shutdown there would make
  extensions drop state that session still uses. The start event comes from the
  copy's own header: `SessionManager.createBranchedSession()` writes
  `parentSession` into it, `openManager()` reads it back and builds the event,
  and `attachOnce()` passes it to `createAgentSession()`. The fork handler
  therefore passes nothing extra, and a copy reopened later from the session
  list starts with the same `fork` reason.
- **A deferred trust review stores item names, not a flag.**
  `project.deferTrustReview` records the current pending `.pi` categories and
  alias skill names per project. The banner stays hidden only while every current
  pending item is in that snapshot, so an added resource reopens the review; a
  boolean would hide a new untrusted resource forever. The snapshot is overwritten
  on each deferral, so it cannot grow without bound. Legacy `deferred.mcpServers`
  fields in older `pi-trust.json` files are ignored on read.
- **Session metadata rides the summary and one write method.**
  `session-metadata.json` holds Pialo's own session fields, kept apart from the
  Pi transcript so a Pi rewrite cannot drop them: the btw parent and child link,
  the takeover time of an operator child, and the title source. `session.list`
  and `session.getMessages` carry the record on the summary, and
  `session.updateMetadata` merges a patch into it. The reader is injected into
  session summaries rather than written into the transcript because the same
  record serves sessions that are only on disk, which the host never opens. A
  patch merges recursively and `null` deletes a key, matching RFC 7386. A
  writer may supply its previous record: the store compares it and merges in
  one mutation, so a stale writer can retry. The host broadcasts successful
  writes, and holds the session tree lock while checking that the session exists
  and writing its metadata. Failed metadata reads mark the summary unavailable
  while leaving the transcript readable. Deleting a session drops its record: without
  that the file would only grow, and a reused id would inherit a stranger's
  metadata.

- **目录刷新用 `AbortSignal.timeout`，不必再 `unref` 定时器。**
  `runRefresh` 原先手写 `AbortController` 加 `setTimeout`，还要
  `timer.unref()` 才不让一次后台目录刷新拖住 Node 退出。
  `AbortSignal.timeout()` 自己的定时器已经 unref，预算走完之前进程照样能退出，
  所以换成它以后三行脚手架和 `unref` 一起消失。这个保证来自运行时实现而不是
  标准，回退到旧写法会重新需要 `unref()`。

## GitHub 技能导入与来源追踪

`github-skill-source.ts` 拥有地址解析、隔离浅克隆、仓库内技能发现，以及按需检出单个技能目录；`github-skill-import.ts` 拥有勾选导入、更新检查和带回滚的目录替换；`skill-sources-store.ts` 拥有 `skill-sources.json` 的读写；`import-routes.ts` 只做编排：`import.scanGithubSkills` 把工作区保存在扫描表里，`import.runSkills` 复制勾选的目录，`import.checkSkillUpdates` 与 `import.updateSkillFromSource` 走来源记录。`skills-store.ts` 读取来源记录拼出 `ManagedSkillView.origin`，删技能时同步清理记录。

必须保持：

- 只有 `https://github.com/<owner>/<repo>` 能成为克隆地址。解析后再用 `new URL` 复核协议、主机、凭据、查询串和 pathname，任何一项不同就拒绝。
- 子进程只经 `execFile` 启动，永远不经过 shell。环境变量取白名单（`PATH`、`HOME`、代理与证书变量等）后覆盖隔离值，绝不继承宿主机的 `GIT_DIR`、`GIT_WORK_TREE`、`GIT_INDEX_FILE` 或 `GIT_CONFIG_*`；配置固定禁用系统/全局配置、凭据助手、hooks、符号链接、LFS smudge、子模块与非 https 协议。
- `sparse-checkout` 的每个路径都转义 gitignore 元字符并加前导 `/` 锚定到仓库根；否则根技能的 `SKILL.md` 会匹配任意层级，目录名里的 `*`、`?`、`[` 会改变检出集合。
- 发现阶段只认 `ls-tree` 中的普通文件（`100644`/`100755`）；符号链接与子模块不进入候选，也不会被复制。
- `.claude-plugin/marketplace.json` 优先，但它只能展开同仓相对路径；其他来源记一条 warning 后跳过，不阻塞同仓条目。清单无效或没有解析出仓库内技能时回退到递归扫描。
- 临时工作区只属于一个 `scanId`，绑客户端、绑项目目录、10 分钟过期；正在导入或检查的扫描不计入过期清理，也不会被新扫描驱逐；最多 8 个活跃远端扫描（含正在克隆的请求），启动时清理 1 小时以上的孤儿目录，关闭时全部删除。
- `skill-sources.json` 不存在是有效空集，损坏（非法 JSON、未知版本、符号链接、无权限）是 `unreadable`：列表仍正常返回，`SkillSettingsSnapshot.sourcesStatus` 透传该状态，写入直接抛错，绝不覆盖原文件。
- 用户分区与 `projects[<realpath>]` 分区互不共享键，同一个 slug 在两个项目下各有自己的记录。
- 更新采用 `.update-<uuid>` 暂存 + `.backup-<uuid>` 交换；替换失败、哈希计算失败或来源记录写入失败都会把原目录移回，用户仍能打开旧版本。
- 本地改动检查做两次：克隆前比一次，替换前再比一次。克隆期间的编辑同样让更新以 `SESSION_CONFLICT` 失败，而不是被远端版本覆盖；`overwriteLocalChanges` 才跳过这两次检查。远端 commit 仍等于导入 commit 时直接返回 `up-to-date`，不弹覆盖确认。
- 同一个技能同时只允许一个更新；第二个请求在改动任何文件之前失败。
- 删除技能先清来源记录再删整个技能目录（含附件）；没有记录或记录存储损坏时照常删除，删除失败才回补记录。来源存储损坏不能阻止用户删掉一个本地技能，孤儿记录会被更新检查过滤。
- 单个仓库检查失败只影响它自己的条目；`checkSkillUpdates` 仍然返回其他仓库的结果。

### 为什么客户端只传不透明 id 而不是仓库路径

扫描时服务端把每个候选的真实仓库路径留在扫描表里，客户端只拿到 `scanId:index`。如果客户端回传路径，读写边界就得在路由层再归一化一次，任何遗漏都会把复制范围带出仓库。现在路径的唯一来源是服务端自己解析的 `ls-tree` 结果。

### 为什么先浅克隆再按需检出

`git clone --depth 1 --filter=blob:none --no-checkout` 只拉提交与目录树，勾选后才用一次 `sparse-checkout set --no-cone` 加 `checkout --force` 批量取所选技能的文件。另一种做法是每次 `git show` 读单个文件，但大仓库要起几十个子进程；批量检出只起两次。

### 为什么超时是 45 秒与 15 秒

前端 WS 请求 60 秒超时。克隆与检出的硬顶设为 45 秒，`ls-remote` / `ls-tree` / `rev-parse` 设为 15 秒，服务端一定先于前端放弃并返回可读错误，不会让连接超时被当成断线重连。`--depth` 在本地 transport 下会被 git 忽略，测试注入的 transport 因此只能验证发现逻辑，不能验证协议行为。

### 为什么 marketplace 只展开同仓相对路径

外部插件条目可能是另一个仓库、npm 包或 URL。跨站下载会把一次用户点击变成对任意主机的请求，也会让来源记录无法用一个 `repository` 表达。跳过后给出 warning，同仓的其他插件照常显示。

### 为什么根目录技能只复制 SKILL.md

如果候选的仓库目录是 `.`，整棵仓库会被复制进技能目录，包括 `.git` 与无关源码，很快就超过 16 MiB 限制。根技能因此只取单个 `SKILL.md`，其他候选复制自己的目录，符号链接与超限文件仍由 `copyTree` 拦截。

### 为什么来源记录用双分区而不是一个键前缀

用户级技能和每个项目的 `.pi/skills` 都可以有 `review`。单分区加前缀只能避免字符串碰撞，删除项目时仍要扫描全表；分区让查找、删除和损坏判定都局限在一个项目内。目录用 realpath 作键，项目的不同写法或符号链接不会产生第二份记录。

## Tests

`server/lib/pi/*.test.{ts,js}` covers the state derivation, settings overrides, host
environment, JSONC model writes, image projection and serving, event projection,
session repair, replay cache, held snapshots, backpressure, the WebSocket
gateway, the session manager, and the six Anthropic SSE regression cases. The
three-runtime smoke test is `packages/web/scripts/smoke-pi-node.mjs`.

## 内置插件切换

- `builtin:subagents` 与 `builtin:subsessions` 是两个独立开关。`pi-trust.json` 在迁移标记缺失时把旧 `builtin:subagents` 的禁用态映射给 `builtin:subsessions`；只有写入内置开关时才物化两个状态并写下 `subsessionsSplitMigrated`。
- `builtin:tool-search` 只接受全局开关。读路径忽略历史项目覆写，目录无论是否打开项目都返回这个条目。`builtin:mcp` 没有开关：它始终挂载，`isResourceEnabled` 对它始终返回 `true`，`packages.setResourceEnabled` 对它返回 `INVALID_PARAMS`。这样旧版本里关过 `builtin:mcp` 的用户升级后不会卡在无法重新打开的状态；服务器的启停和配置由 MCP 设置页负责。
- 本地扩展的作用域只有一条规则，目录和扩展宿主共用：扩展文件位于当前项目目录内且不在 agent 目录下时是项目级，否则是用户级。用户级扩展的开关写全局 `disabledResources`，写全局时顺带清掉各项目里残留的同名覆写，旧版界面留下的项目级脏数据不会再把界面和运行期状态分成两份。
- 包的启停每次都从 `pi-trust.json` 现读，不缓存在目录实例里，所以切换后 `packages.list` 和 `packages.checkUpdates` 立即反映新状态。
- 插件目录保存全局目标后才通知会话。宿主在同一次写入序列内暂停已附加会话的输入，并在每个会话进入空闲时重载资源。两个开关共用一条 per-session 重载屏障：每个开关各自记录代数与失败，连续切换合入同一次串行重载，一个开关失败不改写另一个开关的状态。设置状态在隐藏任务停止和会话重载结束后更新。某个会话失败时，其余会话继续生效。失败的会话保留待发输入，重试沿用已保存的目标值。
- Pi 会在 `agent_settled` 之前读取跟进消息。切换时宿主通过公开队列入口取回未消费的输入，保留顺序、通道、ID、图片和显示数据。重载后恢复输入。已经发出的请求按原工具和提示词完成。
- 关闭时立即拒绝新派发并停止未完成的子智能体。先前设置代次的迟到结果仅供历史查询。后台通知先留在宿主，直到父会话空闲且插件仍可用。关掉再开启后，模型可查原父会话范围内仍在内存或已落盘的记录。

## 搜索读取入口与子代理持久化

`readSessionTranscript(directory, sessionId)` 返回完整展示投影和版本。在线会话直接读内存分支，离线会话通过 `sessionDisk.openManager` 打开同一个投影入口。`subagent.readTarget` 接受直接父会话、子代理和目标条目，在线优先内存，重启后从 `<dataDir>/subagents/<owner>/*.jsonl` 回读，按帧预算返回目标附近的有界窗口。两条路径都校验真实路径和会话归属。

删除父会话时，`subagents.remove` 在删除 `<dataDir>/subagents/<parentId>/` 之前先用 `listSafeSubagentFiles` 枚举已落盘的子代理 ID，与内存里还在运行的记录取并集，再逐个删除这些子会话的可视化快照与微件状态。只看内存表会漏掉重启后不在表里的子代理，而且 `stopAll` 会先清空内存表。目录删除失败时仍会清理子会话的可视化，错误照常抛出。

`subagents-host.ts` 在派发时立即生成稳定的 `childSessionId` 和本次执行的 `executionId`，把 `session_info`、`pialo:subagent` 摘要与 `pialo:subagent-execution` 起始边界一起写进子会话文件；摘要带本次执行解析后的 `model` 与 `thinking`（直接取自 `ResolvedDelegationConfig`），冷读时从最近一条摘要取回，所以续跑换了模型后显示的是新模型；结算时追加同一执行号的结束边界和最终摘要。每次执行都能按 `executionId` 定位，费用与 token 只统计本次执行边界内的助手消息，续跑不会重复累计。`subagents-persisted.ts` 负责在进程重启或父会话 dispose 之后从 `<dataDir>/subagents/<owner>/*.jsonl` 安全回读（没有执行记录的旧版 `.jsonl` 仍按原有方式推断），供 `session.resources`、`subagent.list` 与 `subagent.transcript` 返回完整历史，而 `hasBackgroundWork` 仍只检查内存中的活跃任务。已落盘但已无活跃执行的 `queued`/`running` 记录显示为 `interrupted`。

四个执行槽按根会话计数，`rootSessionId` 把普通子会话映射到它的父会话，因此父会话和它的子会话合计四个。槽位释放时直接交给队首等待者，活跃数不变，新请求不会插到等待者前面；排队期间取消的执行退出队列，不占槽，也不发起模型请求。

## 子智能体报告与续跑

后台 `Agent` 的结果正文和完成通知都提供 `childSessionId` 与 `executionId`，供模型调用 `subagent_result`。模型接口可能只发送正文，独立的工具元数据可供客户端使用。完成通知在父会话空闲时启动一轮请求。这轮请求期间积累的报告等它结束后继续投递。

`subagent_result` 返回已结算执行的最终报告时，宿主在父会话本轮工具结果写入 transcript 后确认这份报告已被模型读取，并按执行号取消排队中的同一份完成通知。确认只接受当前父会话实例、当前插件代次、未被中断、模型上下文中的正文与登记报告一致的读取；读过运行中进度、工具结果被扩展改写或读取失败时，通知照常投递。已经交给 Pi 的通知不受确认影响。确认记录只存在于当前父会话实例；插件关闭会清空待发队列与确认记录，重启后既不补发通知，也不恢复确认。

`subagent_result` 和前台 `Agent` 只把本次执行最后一个助手回答交给父模型，报告超过 16 KiB 时截断并说明全文在记录里。完整工具日志留在子会话 transcript。`subagent.result` 按执行号读取任意一次执行，省略执行号时读最近一次；没有执行记录的旧 transcript 返回整段历史的最后一个助手回答。

`subagent.resume` 在持有源声明时追加一次新执行：复用原会话、历史、角色快照和模型，允许本次显式覆盖模型与 thinking。父会话当前激活的工具更少时，继承型角色的已保存上限随之收窄，只读角色保留保存的白名单并丢掉内置只读名单之外的名字。源仍在运行、缺少保存的角色配置、已转为子会话，或同一源已被另一请求持有时拒绝。每次执行的用量写进父会话 usage 条目，note 是执行号，重复结算不会再加一次。

`start_session` 创建一个持久、可交互的子会话。操作记录放在 `delegation-operations/`，以父会话 ID 与工具调用 ID 的哈希命名，并复用原子写入和文件锁。阶段依次是 `reserved`（已分配子 ID）、`ready`（会话可重开且谱系已保存）、`admitting`（约定由此 ID 执行首条任务）、`accepted`（普通队列已接受）、`needsInput`（接收结果不确定）和 `briefOwed`（`offer` 已建空壳、等待父会话补交简报）。重试只继续同一操作；相同身份换了负载返回 `SESSION_CONFLICT`。停在 `admitting` 的记录在重启后转为 `needsInput`，不重放首条任务。处于 `needsInput` 或崩溃前停在 `admitting` 且尚未收到消息的子会话会在 `SessionSummary.pendingTask` 暴露待发首条任务，直到用户主动发送消息将其转为 `accepted`。`briefOwed` 与 `pendingTask` 完全分离：空壳只暴露 `SessionSummary.briefOwed`，用户在子会话直接发言时 `clearPendingTask` 一并清掉 `briefOwed`。首条任务按字面传给普通队列，关闭模板和斜杠指令扩展，并标记 `turnOrigin: 'agent'`；父会话在子会话接受任务后返回，不等子模型答完。创建子会话时只保存标题、谱系、解析后的模型与 thinking 级别，不写 `pialo:delegation-config`，也不挂角色提示词、工具上限或 `max_turns`。子会话里只注册同家族的 `session_list` / `session_read` / `session_send`，不注册创建、提案、移交类工具，服务端也拒绝再建一个可见子会话。

`initiation` 区分三种来源。`user_asked` 直接建会话。`own_initiative` 只写提案：单回合最多 3 张、队列 20 张 FIFO、7 天 TTL，`dismiss_task` 撤回；用户点卡片或模型用 `proposal_id` 启动时按 CAS 只建一次会话，并向父会话写一条不唤醒的 `<system-reminder>` 备注。`offer` 先只带标题进入两步流：工具注册为 `sequential`，通过 `ToolResponseRegistry` 的 `expect` / `wait` 挂起，返回前必须 `commit` 实际 details；用户选 `New session` 后先建只含标题与谱系的空壳并置 `briefOwed`，模型第二步再按 `proposal_id` 发送 `prompt`（`fresh` 还需至少 80 字符的 `background`）或 `context: "fork"`。用户已排队输入、被新消息 superseded、选择留在本会话或静音时，`offer` 关闭且不建会话。`subsessionNewTaskPrompt` 为 `here` 时跳过卡片，为 `new_session` 时每条用户消息最多自动接受 10 次，超出回落人工卡片。

`fresh` 必须同时给出 `prompt` 与至少 80 字符的 `background`，两者合计不超过 32000 字符；`fork` 只带 `prompt`，继承父对话时跳过父会话的 `session_info`，也不写隐藏的 fork 边界。`name` 在家族内规范化为小写短名并去重。`use_worktree: false` 明确共享检出，`context: "fork"` 不允许再传 `use_worktree`。父会话本身位于 linked worktree 时，`fork` 或未指定 `use_worktree` 的 `fresh` 从父分支当前 HEAD 切新 worktree；否则共享检出并在谱系记 `sharedCheckout`。

`subagent.promote` 把已结算子智能体的 transcript 转成父会话目录下的普通子会话。请求要求两个内置插件同时开启，按父 ID 和请求里的目录确认父会话存在且是顶层会话，源必须已结算，并在异步 I/O 之前同步持有源声明锁。目标 ID 在复制之前就以 `reserved` 写进源记录的 `pialo:subagent-promoted` 条目，暂存阶段逐条复制分支、跳过 `pialo:delegation-config`、`pialo:subagent-*` 与 `pialo:session-lineage`，修复悬空工具调用后原子移入会话目录；副本开放后追加 `done`，若 `attachSession` 失败则清理刚移入的副本文件，避免残留孤儿文件。摘要的 `promotedSessionId` 只在 `done` 之后出现，续跑也仅在 `done` 后拒绝（并发转换期间由内存声明锁互斥）。目标会话已被删除时，请求用新的 ID 重新转换一次。完成后宿主发布 `session.created` 和父会话的 `session.resourcesChanged`。转换和创建子会话都在父会话的树锁下执行（`delegation-wiring.ts` 的 `withOwnerTreeLock`），取得锁之后才检查冻结。同时到达的重复转换请求在锁上排队，后到的拿到同一个目标。

副本带 `pialo:session-lineage` 自定义条目，随 transcript 持久化。`SessionSummary.lineage` 由实时条目或会话文件扫描得到，`session-disk` 的列表扫描与实时摘要使用同一个读取器。

后台完成报告先按执行号落盘，再进入父会话的待投递批次。父会话空闲且插件开启时，批次在 50 ms 窗口内合批，交给宿主的隐藏消息队列；同一父会话实例内按执行号去重，发送失败时报告留在批次里等下一个安全边界。父会话离线、进程重启或打开历史都不会补发。

### 为什么谱系里的 sourceSubagentId 不用会话 ID 白名单校验

`parentSessionId` 要参与会话查找，因此仍按 `SAFE_ID` 校验，非普通 ID 的整条记录作废。`sourceSubagentId` 只是回溯用的工具调用号，模型供应商会写成 `call_…|fc_…` 这种带分隔符的形式。拿同一个白名单卡它，`|` 会让整条谱系解析失败：子会话失去父 ID，在侧边栏显示成顶层会话，委派层级上限也不再生效。所以这个字段只校验非空与长度，和 contracts 的 `sourceSubagentId?: string` 一致。

### 为什么按模型可见上下文确认报告

`subagent_result` 的返回值可能被扩展改写或换成错误，工具执行成功也不代表模型看到了报告。宿主在 `turn_end` 按工具调用号读出模型上下文中的工具结果正文，确认模型真正收到的是那份报告后才取消通知。上下文编辑移走或改写了报告、扩展改写正文、读取失败时都保留通知。

### 为什么续跑只接受保存过的角色配置

角色文件在两次执行之间可能被改坏、删除或换了项目信任。续跑要延续原来的权限和提示，所以只读子会话文件里保存的 `pialo:delegation-config`。缺少这份快照时，宿主返回可读原因，用户可以从头再派发一个任务，而不是在一个权限未知的会话里继续跑。

### 为什么转换的目标 ID 记在源记录里

转换只需要固定一个目标 ID，并在重启后仍认得出上次未完成的目标。预留写进源 transcript 之后，重试读的是同一个文件，不需要再查另一份存储。预留之后进程退出的请求，重试时看到预留：副本已经在会话目录里，就只补完开放和标记，否则用同一个 ID 重写。转换进行期间由源声明锁阻止并发续跑；如果转换失败并清理了副本，源记录仍未到达 `done`，因此既可以重试转换，也可以重新续跑。

### 为什么被删除的目标会话不沿用原 ID

用户删除一个会话后，宿主在进程内留着它的墓碑，同一 ID 再也挂载不上。沿用原 ID 重试的话，副本会被写回磁盘却打不开，进程重启、墓碑丢失后，这个用户删掉的会话又会出现在列表里。所以预留的目标已被删除，或者已完成的目标已不在会话目录里，请求都当作一次新的转换：写一条新的预留，用新的 ID 复制。记录页的“打开会话”同样走这个请求，打开的是宿主返回的会话。代价：删除转换出的会话后记录页仍显示“打开会话”，点击会从原记录重新建出一个会话，其中没有用户后来添加的对话。

### 为什么转换副本先写进会话目录下的暂存子目录

`SessionManager.forkFrom` 逐行写目标文件，两个会话扫描器都只认会话目录里现成的 `.jsonl`。副本、谱系、配置校验和悬空工具调用修复先在 `<会话目录>/.pialo-promote/<目标 ID>/` 完成，全部通过后才用一次 rename 放进会话目录，所以列表里出现的副本一定是完整的。写入失败时不留会话文件，移入后 `attachSession` 失败也会立即删除刚移入的副本；暂存目录在 `finally` 里删除，删除失败也不盖住原来的错误。进程被杀留下的暂存目录对扫描不可见，同一目标重试时先清掉。代价：暂存目录对扫描不可见，依赖两个扫描器都只读会话目录的下一层，扫描规则变了要跟着改。

### 为什么转换要求父会话是顶层会话

子会话只能从顶层会话创建，而子会话派发的隐藏任务同样有记录页。不检查的话，转换会得到一个父会话是子会话的嵌套子会话。父会话按请求里的目录查找，目录对不上的请求同样拒绝。

## 会话删除预览与批次

删除有子会话的会话需要确认。`session.delete` 在目标会话的树锁内校验是否存在子会话并执行删除，遇到有子会话的会话返回 `DELETE_CONFIRMATION_REQUIRED`，独立会话照旧直接删除。确认请求可带 `subsessionPolicy`：默认 `'delete'` 连带删除，`'detach'` 则先按每个直接子会话自身的 `directory` 解绑并中止于任一失败，再只删根会话。界面先调 `session.previewDelete({ roots })`，宿主按跨目录全量摘要（`sessionManager.list({})`）递归算出范围（对请求里的重复根与祖先/后代重叠根先去重归并），含已归档的子会话，返回 `version`、`sessions` 和 `subsessionCount`；worktree 里的子会话因此不会被漏检。`session.confirmDelete({ roots, version })` 先持有所有根会话的树锁，再在锁内重算范围、核对版本、落盘批次并执行，`session.retryDeleteBatch({ batchId })` 续删同一批次，两者返回 `{ batchId, deletedIds, pendingIds }`。`session.cancelDeleteBatch({ batchId })` 关闭一个未完成的批次并解除它的冻结，返回已经删除和留下来的 ID；批次正在执行时返回 `SESSION_BUSY`。普通 fork 没有谱系，不在范围内。

预览版本只保存在宿主内存里，10 分钟过期，绑定发起预览的连接和规范化后的目标集合。确认时宿主重新计算范围。连接不同或范围变了返回 `DELETE_PREVIEW_CHANGED`。同一个版本重复确认返回第一次的结果。确认和续删只接受交互式连接，其它连接返回 `DELETE_CONFIRMATION_REQUIRED`。交互式在 WebSocket 升级时判定并随每个请求传递，规则见 `security/DOCUMENTATION.md`。

批次保存在 `<dataDir>/session-deletions/batches/<batchId>.json`，记录目标、每棵树里孩子在先的顺序和已删除的 ID，授权范围记为交互式连接。执行时按根 ID 的顺序持有树锁（`<sha256>.tree.lock`），每个目标走现有的单会话删除。一个目标失败后，同一棵树里它的祖先留在批次里，其它根照常处理。宿主启动时读回未完成的批次并恢复冻结；读不懂的批次文件改名为 `.invalid`，宿主照常启动。一个会话被任何批次删掉后，其它包含它的批次同步记为已删除。

会话列表读不到某个目录时只返回其它目录的结果。批次在执行前重新读取目标是否存在，所以列表报错时整个批次报错并保持原样，不会把读不到的目标当成已经删除。

未完成批次里的会话处于冻结状态。`Agent` 工具在这些会话里不可用，续跑和转换也被拒绝，直到批次结束。冻结不拦截普通输入。

### 为什么确认和续删只对交互式连接开放

模型工具可以通过脚本调用宿主的 RPC。预览版本由服务端签发并绑定连接，脚本在自己的连接上同样能预览再确认，所以还要看连接的来源。宿主在升级时掌握的鉴权信息只有界面会话、隧道会话和浏览器 Origin，无密码本机上不带 Origin 的连接因此不算交互式。代价：无密码本机模式下脚本可以伪造 Origin。这等同于任何本地进程都能以用户身份调用 RPC 的现有信任模型。

### 为什么列表读不到目录时批次保持原样

会话列表对一个读不到的目录返回空结果，并把原因放进 `errors`。批次靠这份列表判断目标是否还在，把空结果当成“已经删除”会在目录暂时不可达时解冻会话、报告成功，而 transcript 一个都没动。装配层把 `errors` 转成 `DIRECTORY_INVALID`，预览、确认、续删和 `session.delete` 的确认判断都随之失败。代价：一个目录不可达时，其它目录里的删除也要等它恢复。只归档父会话时，界面先调 `session.detachSubsessions({ roots })`：宿主在根会话的树锁内重读全量摘要，只解绑未归档的直接子会话（`reason: 'parent_archived'`），返回 `detachedIds`，然后只归档选中的根会话。

### 为什么转换和创建子会话也持有父会话的树锁

删除批次按目录列表计算范围，看不到还在暂存目录里的子会话副本。一个已经通过入口检查的转换如果和删除批次并发，会在父会话被删之后把副本放进会话目录，留下父会话不存在的子会话。转换和创建子会话因此持有父会话的树锁，删除批次持有同一把锁，两者只能先后进行。代价：与删除批次同时发生的转换要等批次结束，之后因为冻结被拒绝。

### 为什么未完成的批次可以取消

部分失败的批次会一直冻结剩下的会话，`Agent` 工具、续跑和转换在那里都不可用。用户改变主意时只有两条路：把剩下的删完，或者手工删除批次文件再重启。取消把这条路补上，只对交互式连接开放。

### 为什么一个目标失败后不再删除它的祖先

父会话先于子会话删除，会留下一批父会话已不存在的子会话，它们在侧栏里没有入口。留在批次里的目标保持冻结，重试时按原来的 ID 集合继续。代价：一次失败让整棵树保持原样。

### 为什么批次允许重叠

用户可能在一次部分失败之后，对同一个父会话重新发起删除。拒绝第二次确认，界面就必须先找到旧批次的 ID，而错误帧带不了它。宿主允许新批次，并在一个会话被删除时同步其它包含它的批次。代价：多一层同步记账。

## 角色定义

`agent-definitions.ts` 拥有角色文件的发现、解析、诊断、保存和删除。派发时宿主从它读取角色，设置页通过 `agents.list`、`agents.save` 与 `agents.remove` 编辑，两边读的是同一份文件。删除和保存在同一把锁内按角色名定位生效的文件，比对读取时的内容哈希后 `unlink`；符号链接在扫描时就进了诊断，不会被删。

### 为什么只读名单在角色定义里，而不是在派发配置里

只读角色（`Explore`、`Plan`、`reviewer`）既约束派发时的工具上限，也决定设置页的编辑器列出哪些工具。名单放在 `delegation-config.ts` 时，快照里没有这个事实，设置页只能再抄一份。现在名单和五个只读工具在 `agent-definitions.ts` 导出，`snapshotOf` 给每条定义填 `readOnly`，`delegation-config.ts` 从同一处导入；改名单只改一个地方。

### 为什么无效的高优先级定义阻止执行，而不是回退

用户把角色文件放进优先级更高的目录，是要它在那个项目里生效。文件有错时悄悄换用低优先级的同名角色，任务会按用户没有选的指令运行，界面上却没有任何异常。宿主因此返回带文件和原因的错误，并在设置里列出诊断。低优先级的文件无效时，高优先级的有效定义照常生效。

### 为什么读取和保存共用数据目录里的一把锁

重命名分两步：写新文件、删旧文件。两步之间如果有读取，新旧两个名字会同时生效。读写共用 `<PIALO_DATA_DIR>/agent-definitions.lock`，重命名对读取方就是原子的。锁不放进角色目录，读取不会在用户的项目或个人目录里留下文件。

### 为什么版本是内容哈希而不是修改时间

编辑器、dotfile 工具和文件同步会改写、移动或替换角色文件，修改时间在这些工具和文件系统之间不可靠。保存带回读取时的内容哈希，宿主在锁内重新读取并比对，外部编辑一定被识别为冲突，磁盘保留外部版本。

### 为什么快照同时给相对 `file` 和绝对 `path`

`file` 是设置页和诊断里显示的相对写法（`agents/reviewer.md`），用户能直接对上角色根目录的结构。打开所在文件夹需要磁盘位置，而前端拼不出来：用户级根目录跟着 agentDir 和环境变量走，项目级还有两个根。扫描时已经有绝对路径，`definitionOf` 直接把它填进 `path`，内置角色填 `null`，它们在磁盘上没有文件。

## 委派配置与工具上限

`delegation-config.ts` 把一次 `Agent` 调用解析成固定的配置，`extensions/delegation.ts` 的工具上限与轮次限制扩展在每个隐藏任务里执行这份配置。`subagents-host.ts` 为隐藏任务使用它。子会话不写这份配置；`session-manager.ts` 重开任何带 `pialo:session-lineage` 历史的会话时都不再注入它，因此旧版子会话的只读上限不会复活。

### 为什么工具上限有两道

Pi 区分向模型声明的工具和可被嵌套调用的工具。`codemode` 和 `deferred` 曝光的工具只要注册就能被脚本调用，不一定出现在激活集里，工具搜索和重新加载也会带回新的工具。只在回合开始时收窄激活集挡不住这些入口，所以工具上限还在 `tool_call` 上拒绝每一次超限调用。Pi 的 `executeTool` 经过同一个钩子，Code Mode 脚本和 MCP 工具发起的嵌套调用因此也无法越过上限。

### 为什么隐藏任务把激活集设为上限内的全部工具

Pi 默认只激活 `read`、`bash`、`edit`、`write`。上限若只做移除，一个只读角色去掉 `edit`、`write` 后剩 `read` 与 `bash`，搜索工具依然不在默认激活集里，无法搜索。隐藏任务没有用户选择工具集这一步，它的工具集完全由角色决定，所以它使用精确激活：激活集等于上限内已注册的工具。普通会话保留用户对工具的选择，上限只移除超限工具。

### 为什么继承型角色的上限是父会话激活集的快照

没有声明工具范围的角色继承父会话当时激活的工具。上限在解析时固定成名单，而不是运行时再读取父会话：一次任务的权限不随父会话之后的操作变化。代价是父会话后来才出现的工具不会进入已经创建的子任务。

### 为什么只读角色的白名单不取父会话激活集

`Explore`、`Plan`、`reviewer` 的 `allowed` 固定为内置只读工具 `read`、`grep`、`find`、`ls`、`bash`，只有角色自己的 `tools` 能收窄它，`tools` 省略或为空列表时白名单完整。这 5 个工具中 `bash` 由 `read-only-bash.ts` 在调用边界逐条校验，其余 4 个只能读，父会话激不激活它们不改变风险。Pi 默认只激活 `read`、`bash`、`edit`、`write`，`grep`、`find`、`ls` 已注册但未激活。白名单若再与父会话激活集取交集，默认配置下只剩 `read` 与 `bash`，精确激活也就没有搜索工具可激活。续跑时保存的 `allowed` 只保留这份名单里的名字。`parentAllowed` 在角色声明了 `tools` 时取它与父会话激活集的交集，否则取父会话激活集，它只放行带只读标注的其他工具，例如 MCP 的只读工具。

### 为什么配置存成会话条目

配置需要在会话重开后继续生效。它和子智能体记录、工具门控记录一样写进会话文件的自定义条目，随对话一起保存。Pi 在会话有了对话之后才创建文件，子会话创建后立即入队首条任务，配置因此随首条消息落盘。条目存在但读不懂时宿主拒绝打开会话，而不是在没有上限的情况下继续。

### 为什么 max_turns 在 tool_call 上收口

Pi 的 `turn_end` 只能提议继续，不能阻止工具结果自然触发的下一轮；在 `turn_end` 里 abort 会追加一条空的 aborted 助手消息。`turn_start` 记下本次执行已发起的模型请求数，到达 `max_turns` 后所有 `tool_call` 返回 `{ block: true, terminate: true }`，当前工具批次结束后运行就停了。提供方最多收到 `max_turns` 次请求，最后一个助手回答留在 transcript 里作为证据。

### 为什么执行槽按根会话而不是按会话计数

子会话是普通聊天，首轮和后续输入走自己的队列，但同一个父会话下的隐藏任务应当共用一份并发预算。按会话计数会让五个子会话各自再开四个隐藏任务，父会话的额度形同虚设。槽位以根会话为键，取消、启动失败和结算都经过同一次释放。

## 子智能体控制闭环

`Agent` 默认后台执行，`run_in_background: false` 才等待结果。父会话的工具表是 `Agent`、`subagent_result`、`subagent_send`、`subagent_list` 和 `subagent_stop`；子智能体的工具上限移除全部五个以及历史别名 `get_subagent_result`，所以委派只有一层。

### 为什么子智能体在服务端跟踪流式活动而不广播 token 增量

子会话的流事件（思考、正文、工具调用）由 `subagent-activity.ts` 在宿主内聚合成有界的活动状态：阶段、回合数、字符计数和末尾 240 字草稿。父会话通过 `subagent_result` 拉取活动快照，`subagent_list` 只返回汇总列表。高频事件（`message_update`、`tool_execution_update` 等）不产生任何推送，只有回合边界和工具边界才刷新一次。把 token 增量直接广播到 UI 会让每个运行中的子智能体都制造一条持续输出的 WebSocket 通道，多个子智能体并行时帧率随模型速度线性增长；聚合快照把成本压到每回合几帧，父会话模型看到的进度文本也有 8 KiB 上界。活动状态随执行记录留在内存里，不在持久层新增格式。

### 为什么 subagent_result 提供原生阻塞等待

`wait: true` 让父会话的工具调用挂起在子代理的执行上，结算后直接返回最终报告，省掉"轮询进度 → 等通知 → 再读报告"的三步。等待器与前台等待共用同一张表：等待锁定发起时的 `executionId`，结算后按这个 ID 读持久化报告，续跑换轮后不会读串；用户插队（转后台）和中止父回合都会把等待安全释放，两种情况都不停止子代理，通知链路照常走确认去重。另一种做法是让模型反复调用 `subagent_result` 轮询，但那会把等待拆成多个模型回合，每个回合都要完整往返一次 provider，等待多久就烧多少轮。

### 为什么只读角色得到受检的 bash 而不是专用 git 工具

只读角色的日常工作（看 diff、查日志、数行数、过滤输出）都是 shell 形态，专用 git 工具覆盖不了 `sort`、`uniq`、管道组合这些用法，工具表也会膨胀。把 `bash` 放进只读白名单、并在调用边界用 `read-only-bash.ts` 校验每条命令，宿主就能让只读角色用完整的 shell 语法而不给写面。校验是 fail-closed 的两层：手写 POSIX 词法扫描拒绝引号失步、命令替换、参数展开、括号组和全部重定向（只留 `2>&1` 与 `2>/dev/null`），然后按命令白名单和 git 子命令白名单放行。git 与 GNU 工具黑名单里的选项按前缀缩写匹配，覆盖 `git` 的 parse-options 与 BSD、GNU `getopt_long` 接受的唯一前缀缩写；`sed` 与 `uniq` 在首个位置参数之后一律拒绝选项形态的参数。`git config` 与 `git remote` 明确不放行：前者读取远端 URL 里的凭据，后者会发起网络请求。词法层宁可拒绝合法写法也不放过绕过面，遇到误拒时模型可以换等价的只读命令重试。

### 为什么停止请求带执行号

一个子会话可以被续跑，续跑产生新的 `executionId`。用户看到的卡片属于某一次执行，卡片发出停止时附上它看到的执行号；宿主在同一个同步段内核对，过期的执行号返回 `SESSION_CONFLICT`，新一轮继续运行。省略执行号的旧客户端仍停止当前执行。

### 为什么子智能体只接受确认过的消息

`subagent_send` 把消息交给 Pi 后，只有 Pi 返回 `queued` 才算接纳；扩展处理或丢弃返回 `handled`，工具报告失败，不把未执行的消息说成成功。投递前后核对同一个 `executionId`，执行已经结算或换成新一轮时返回 `SESSION_CONFLICT`。父会话的输入回调区分插话和回复后发送。扩展已处理的消息、被丢弃的消息和队列重放都不会触发新的等待中断。

模型请求错误以本次执行中 Pi 记录的最后一条助手消息为准，不扫描整段历史里的任意错误条目。Pi 在自动重试和溢出恢复时会把瞬时失败追加为 `stopReason: 'error'`，再用 `context_edit(null)` 从上下文撤回并继续请求；只看最后一条助手消息能避免把已恢复的断连误判为整次失败。`stopReason: 'error'` 的执行结算为 `failed`，错误文本进入报告，不再显示为 `completed`。在线 transcript、持久化报告和工具步骤同样跳过已被 `context_edit(null)` 撤回的条目，防止残缺输出混进报告或界面。

### 为什么 fork 只看当前分支

派发点按当前 leaf 的 `getBranch()` 查找。调用 ID 可能在旧分支上重复出现，全历史搜索会复制一个已经离开的分支。复制时保留 `branch_summary`，否则当前分支的摘要上下文会在子智能体里丢失。

### 为什么子会话每轮都回报备注

子会话每次结算都把最后一条助手文本写入父会话的持久备注队列，而不是只发一次首轮报告。备注只保留前 400 字符，并带 `ending` 与 `turnOrigin`：用户亲自促成的轮次不唤醒父会话，被停止的轮次也不唤醒。备注正文由父会话的 `context` 钩子注入，唤醒消息只发事件指令，因此同一份正文不会出现两次。

`deliveredToContextAt` 与 `wakeConsumed` 分成两个阶段。前者只在父会话回合正常结算后才置位；父回合被中止、出错或只跑了工具循环时，备注留在队列里，下一轮再注入。后者在唤醒消息被接纳时置位，防止同一个触发源反复唤醒。`lost` 备注在子会话销毁或宿主关闭时仍处于未结算回合才会写入；父会话不在线时备注照常落盘，唤醒留给父会话下次空闲时评估。父会话删除则清掉整份备注文件。

### 为什么动态花名册与备注不进系统提示

系统提示是请求前缀的一部分，逐字变化会让 provider 的前缀缓存失效。花名册和备注都通过 `context` 钩子的 `custom` 消息注入：只在回合入口（尾部为用户或唤醒消息）插在尾部消息之前，保证“notes are above”的顺序；工具循环 `toolResult` 后不再重复追加花名册，仅在存在首步备注时按原样重放首步块，绝不插入 `assistant(toolCall)` 与 `toolResult` 之间。子会话系统提示只按建会话时固化的 `sharedCheckout` 二选一，生命周期内不再变化。

### 为什么 fork 会解绑继承的子会话谱系

用户分叉（包括 `/btw`）复制的是一个新会话，它不属于原来的家族。`session-tree.ts` 在附加分支**之前**把 `kind: 'detached'`（`reason: 'user_fork'`）写进新文件，使扩展加载时已看不到继承谱系；扫描器也把谱系清空；`subsessions-host.ts` 另外按会话元数据 `pialo.kind === 'btw'` 跳过备注、花名册与唤醒。两道防线分别覆盖“新会话被扫描器读取”和“旧谱系仍在磁盘上”的情况。

删除父会话或只归档父会话时，宿主走同一条解绑路径：`createSubsessionDetacher` 对在线会话直接向 `SessionManager` 追加 `kind: 'detached'`（`reason: 'parent_deleted'` 或 `'parent_archived'`），对冷盘会话先用 `discoverSessions()` 找到文件再 `SessionManager.open()` 追加；`readSessionLineage` 与 `session-scan.ts` 遇到任何 `detached` 条目都返回空谱系，`hasAnySessionLineageHistory` 仍为真，所以角色上限不会复活。解绑后从原父会话的备注队列剔除该子会话的备注，并失效父会话与子会话的花名册缓存；删父时向未归档的子会话写一条不唤醒的 `<system-reminder>`（在线会话走宿主备注，冷盘会话直接向会话文件追加 `custom_message`），并广播 `session.lineageChanged`（`lineage: null`），各窗口据此清掉 `parentID` 与 `kind`，无需刷新。删除与归档的重试是幂等的：已是 `detached` 的会话再解绑一次直接返回。

### 为什么唤醒要等整个家族空闲

花名册只在家族里不止一个会话或确有备注待读时注入，单独的顶层会话请求保持原样。父会话的自动回合只应在它能一次性看懂全部结果时发生。只要同家族还有一个子会话在 `working`，宿主就等它结算后再评估，避免同一批结果拆成多次唤醒。`needs the user` 的交互在满 10 秒后才算触发源，并按 `interactionId` 去重；父会话在用户中止或出错后不再自动唤醒，连续 5 次自动唤醒后也停下来，直到用户亲自发消息重置。

### 为什么会话管理工具优先按家族解析再放开到同机

`session_list` / `session_info` / `session_read` / `session_search` / `session_send` 归在同一个会话管理扩展下，开启 `tool_search` 时以 `exposure: 'deferred'` 按需加载（关闭时自动降级为 `direct`）。目标解析优先匹配跨目录家族花名册（支持短名、`"parent"` 与 `sessionId`），未命中再按同机 `sessionId` 匹配其他非 `/btw` 会话；归档会话可读但拒绝发信。`session_read` 经 `readTranscriptPage` 直接读冷盘投影、不触发 `ensureAttached`，并用严格游标拒绝失效 `before_entry_id`。`session_search` 复用 `sessionSearchRuntime.index` 展开子会话命中并透传 `coverage` 状态，绝不把构建中或部分失败伪装成权威空成功。`session_send` 对家族内继续免确认并保留子→父单回合配额，对家族外会话禁止在自动/定时/非用户回合发送，并强制走用户确认弹窗且在确认后二次校验最新状态，发送前才 `ensureAttached` 并套非指令来源边框。

### 为什么子会话可以有工作树

`kind: 'subsession'` 的 `useWorktree: true`（或父会话位于 linked worktree 时未显式关闭）在操作文件锁内准备一份检出，把执行目录、父目录、分支和 `sharedCheckout` 记进操作记录。重试读取同一份记录，不重复创建。保留的隐藏子智能体工作树在续跑前重新核对路径和分支归属；路径被外部删除或切换到其他分支时拒绝启动。原始基线用于结算时识别提交，子智能体自己提交的工作可以继续续跑。

### 为什么报告由宿主封装

多模型环境里要求子智能体调用专用提交工具，会在小模型漏调时交付空白。宿主取本次执行最后一条非空助手文本，统一缩进两空格，把标签、描述和错误压成单行，并对正文做 UTF-8 安全截断。没有助手文本时，执行记录里的状态、错误和最近八个工具步骤组成部分进展报告。

### 为什么前台等待可以被用户输入打断

用户在父会话插话时，前台等待返回 `backgrounded`，子智能体继续执行。回复后发送的消息要等当前工具调用结束才能投递。如果它也打断等待，主智能体可能反复请求等待，始终无法结束本轮。其他智能体代发的消息也不会打断等待。

宿主接纳用户插话后，正在准备的前台任务和新发起的等待都会让出执行机会。最后一条用户插话投递、撤回、延后或清空后，下一次等待可以正常阻塞。判断时同时检查 Pi 队列和宿主暂存的插话。撤回单条消息需要清空并重放其余消息，重放结束后才核对剩余插话，避免把临时空队列当成已全部撤回。

### 为什么 fork 复制父分支而不是从空上下文开始

调研型子任务重复读同一段父对话会浪费 token 和前缀缓存。`session-fork-snapshot.ts` 以触发派发的 assistant 条目为切点复制路径，跳过父会话的 `usage` 和内部派发条目，为同一消息中的每个悬空工具调用写一条固定占位结果。隐藏子智能体再用 `pialo:subagent-fork` 边界隔开子执行，详情、目标窗口和搜索只读边界之后的内容；可见子会话不写边界、跳过父 `session_info`，用户点开即可浏览继承上下文并保留自己的标题。

### 为什么工作树由宿主的执行记录决定保留

自动清理只处理本次执行拥有、写入者已结算的临时工作树。宿主先看 Git 状态和基线提交，再让 `git worktree remove` 不带 force 执行；探测之后新增的文件会让删除失败，结果按 `kept` 记录，目录和分支都保留。进程在结算前退出时，重启把 `active` 读成 `kept`，不再尝试清理，因为宿主无法证明没有写入者。

### Why linked worktrees share the primary worktree trust key

Storing `pi-trust.json` and `mcp-grants.json` entries by exact checkout path forced users to re-grant `.pi` trust and re-apply project MCP switches on every new worktree, while the settings navigation already mapped worktrees back to the primary repository path. `resolveProjectStorageDirectory` resolves linked worktrees back to the primary worktree root instead of spawning `git rev-parse` on every status read or trusting an unverified `.git` file. It accepts a regular `.git` file only when `<gitDir>/commondir` points to a `.git` directory whose `worktrees/` prefix contains `<gitDir>`, and `<gitDir>/gitdir` points back to that checkout's `.git` file. Submodules (no `commondir`), bare repos, symlinks, and forged `.git` files pointing into another trusted repo therefore stay isolated under their own path.

## 主会话工作树迁移与合并回收

本模块新增三个协作单元：`session-worktree-transition.ts` 负责回合边界的目录迁移与收尾清理，`worktree-wiring.ts` 提供顶层会话的 `enter_worktree` / `integrate_worktree` 服务、`session.move` 与扩展装配，`worktree-carry.ts` 负责把未提交改动安全搬到新检出。`session-busy.ts` 是迁移与清理共用的占用判定。

### 不变式

- **目录只有一个真相。** 迁移始终调用 `relocateSessionDirectory` 真实搬动 JSONL、重写 `header.cwd` 并推送带 `worktree` 元数据的 `session.directoryChanged`；不在目标目录创建影子会话。
- **登记迁移即冻结输入。** `scheduleEnter` / `scheduleIntegrateCleanup` 先 `inputQueue.holdInputs(entry)`，再登记待执行项，保证旧目录的下一轮不会消费用户输入。
- **迁移发生在结算之后。** `onAfterSessionSettled` 由 `session-manager.ts` 在 `publishEvent(agent_settled)` 与 `publishEntryState` 之后通过微任务触发；存在待迁移项时 `onSessionSettled` 跳过子会话唤醒，迁移完成后才重放冻结输入或发出 agent 续跑。
- **`enter_worktree` 零多余回合。** 工具返回 `terminate: true`；`finishTurn` 在会话附着时链入（run 开始前捕获），存在 `kind: 'enter'` 待迁移项时返回 `{ action: 'end' }`。扩展的 `tool_call` 钩子在待迁移期间阻断同批次后续工具，返回 `{ block: true, terminate: true }`。
- **中止即取消。** `aborted === true` 时清空待迁移项并把冻结输入交回队列，不迁目录、不续跑。
- **自动唤醒回合不是用户回合。** `sendHostMessage` 的唤醒分支把 `entry.activeTurnOrigin` 置为 `'agent'`，脏工作区选择与合并确认因此在自动化回合直接拒绝。
- **工作树创建严格离线。** `enter_worktree` 传入 `skipFetch: true`，不触发远端 fetch；起点仍通过 `recordBranchParent` 记录到 `branch.<name>.gh-merge-base`。
- **项目 setup 与 teardown 按路径派生 ID 读取。** `resolveWorktreeProjectContext` 的 `projectID` 是 Git 根提交标识，只用于工作树目录；个人配置与 `.pialo/project.json` 使用 `createProjectIdFromPath(realpath(primaryWorktree))`。`teardownWorktree` 命令在运行时替换 `$ROOT_PROJECT_PATH` 与 `$ROOT_WORKTREE_PATH`。
- **已在链接工作树内的会话不再进入第二层。** `inspect` 用检出根与主仓库比较，主仓库的 monorepo 子目录仍然允许；`planIntegrate` 用同一个检出根判断"必须在链接工作树内"，并在入口检查删除冻结与后台任务。
- **合并计划分三态。** `ready` 弹确认，`noop` 只表示零待合入提交，`error` 覆盖不在工作树、dirty、脱离分支与忙碌，扩展把 `error` 作为工具错误返回。
- **脏子模块只提供"仅迁会话"与"取消"。** 子模块内部改动无法用 stash 搬运；混合脏态也先给用户选择，不再创建后再拆毁工作树。弹窗文案使用真实改动总数，只展示前 5 条路径。
- **搬运要么完整落地，要么完整回到原处。** 每次搬运使用带 `pialo-carry:<uuid>` 标记的 stash；按 SHA 定位，不读 `stash@{0}`。目标应用失败时先 `reset --hard` 与 `clean -fd` 清掉残余，再试一次不带 index 的应用；两次都失败时把改动恢复回源目录并删除 stash，恢复也失败时保留 stash 并在错误里给出 SHA。
- **清理先迁会话再删目录。** `integrate-cleanup.ts` 迁回该工作树下全部会话（存在同名子目录时保留相对路径），确认工作树为空后才执行受信任的 teardown 与删除，最后单独删除本地分支。成功提示在会话重新附着之后再发送，避免旧 entry 被销毁导致消息丢失；中止的迁移补调一次子会话结算，让被延后的唤醒恢复。

### 为什么 `lockDirectory` 默认关闭目录、迁移时传 `false`

`relocateSessionDirectory` 原本在临时检出销毁前关闭整个源目录，阻止新会话进入。单会话从主工作区迁出时关闭整个主仓库会让并发会话收到 `SESSION_NOT_FOUND`。`lockDirectory` 默认 `true` 保留临时检出的既有行为，`session.move` 与回合边界迁移传 `false`，只串行化该会话自身的操作。`source === destination` 时直接短路，不卸载活会话，也不写重复的 relocation 记录。

### 为什么 `finishTurn` 在会话附着时链入，而不是登记迁移时替换

Pi 在 run 开始时把 `session.agent.finishTurn` 捕获进本次循环的配置，工具执行期间改实例属性对当前 run 无效。`session-manager.ts` 在 `attach` 时链入一次包装函数，读取宿主的 `shouldEndTurn`（`worktree-wiring` 的 `hasPendingEnter`）；登记迁移发生在 run 内，包装早已进入配置。扩展的 `tool_call` 钩子负责同批次后续工具，二者缺一不可。

### 为什么迁移回调后置到状态推送之后

前端依赖 `agent_settled` 事件和 `session.state` 推送建立会话的最终状态。若在事件之前搬迁，前端可能把旧目录的活动状态写回，或在新目录重放不完整的状态。回调严格放在两者之后，并带 `aborted` 信息，让中止与正常结算走不同分支。

### 为什么 `session.move` 不校验源目录是否存在

迁移的兼容场景是恢复一个源目录已被外部删除的会话：目标目录是权威，源目录只用于定位 JSONL。对源目录调用 `validateDirectoryPath` 会把这种恢复误判为失败；只对目标做严格校验。调用方传的源路径可能过期或只是符号链接别名：先按 `stateStore` 记录与磁盘扫描重新定位，再搬真实 `.jsonl`；只有磁盘上确实没有任何 transcript 时才允许纯元数据迁移，避免新目录打开成空会话。

### 为什么搬运同时核对源与目标 HEAD

搬运的 stash 基于源提交；若 `from` 指向旧提交或另一分支，新工作树的 HEAD 与 `expectedBaseCommit` 不同，应用补丁会制造隐式冲突。进入前核对两端 HEAD，源工作区已变干净时直接返回未搬运，回滚时先尝试带 `--index` 恢复以保留用户的暂存区。

### 为什么新工作树的起点用本地分支名

`createWorktree` 会把远端引用解析与 fetch 混在一起。`skipFetch` 让创建完全不联网，同时仍以本地分支名作为起点，保持分支父记录可读；只有 detached HEAD 才退回到提交 SHA。

## 会话冷读、按需附着与空闲回收

浏览历史会话不会把它拉进内存。`session.getMessages` 与 `session.getStats` 对没有附着的会话直接读磁盘上的 JSONL：消息按文件当前叶节点投影，统计用与在线 `getSessionStats()` 相同的条目范围在全树上累加，压缩后的 `contextUsage` 也按同一口径计算。只有写入和运行入口才附着会话：提示词、队列操作、模型与思考级别切换、压缩、重载、树导航、宿主消息和工具响应都经过 `session-attacher.ts`，它把并发附着串行化，并在同一会话正在拆除时等待拆除结束再重试。

空闲回收由 `session-idle-reaper.ts` 每 60 秒扫描一次，附着成功后也合并触发一次延迟扫描。完全空闲超过 10 分钟的会话被回收；已附着会话超过 3 个时，再回收空闲满 2 分钟的最旧会话，直到回到上限以内。回收走与会话拆除相同的流程，但保留 `session-state.ts` 里的状态记录、未读完成回执和项目归属，也保留目录索引。下一次写入入口按需重附着时沿用这些记录，所以重新附着后的会话仍带着未读回执和 `projectId`。

### 为什么冷读不附着会话

每个附着过的会话持有一个 `AgentSession`、扩展运行器和工具响应邮箱。浏览与预取历史会话时这些都用不上，却会在内存里常驻。冷读只打开 `SessionManager` 读文件，读完即丢弃。

### 为什么写入口统一经过附着器

冷会话的提示词必须先附着再入队，否则消息没有 `AgentSession` 可以接收。附着器把等待拆除、复用进行中的附着、目录缓存过期后回退磁盘发现集中在一处，各个入口不再各自处理这些分支。

### 为什么冷会话的队列操作是空操作

`session.abort`、`session.clearQueue` 和 `session.removeQueued` 对冷会话没有可操作的对象。它们返回空的队列状态并让会话保持冷态；未知的会话 ID 仍返回 `SESSION_NOT_FOUND`，带了非零 `queueRevision` 的请求仍返回 `SESSION_BUSY`。

### 为什么回收的候选在锁内再校验一次

扫描选出候选到真正拆除之间，用户可能刚好发来消息。回收在会话操作串行链里重新执行同一组保护条件，任何一条不满足就放弃本次回收。提示词、插话、追加输入和定时提示词命中在线会话时同步登记准入，中间不让出事件循环，所以同一轮事件循环里后启动的回收一定看得到这次登记。拆除已经开始时，提示词路径的附着会等待拆除结束再重附着，不返回 `SESSION_BUSY`。拆除在 3 秒预算内没有结束的会话不计入已回收，日志里有一条警告，它之后的请求照旧等待拆除结束。

### 哪些会话不会被回收

流式中、等待结算、手动或自动压缩进行中、树导航进行中、委派切换中、等待重载、重载进行中、Pi 队列或宿主持有的输入不为空、输入正在准入、有待应答的扩展对话框或工具响应、当前叶节点不在默认分支尾部、会话文件尚未落盘、有后台命令或子智能体在运行，以及宿主标记为受保护的会话（例如工作树有待处理操作）。最近一次阅读或附着记在 `lastTouchedAt` 上并计入空闲时长，所以长时间阅读回复的会话不会被回收。

### 为什么非默认分支的会话不回收

`SessionManager` 的叶节点只存在于内存，重新打开文件时回到文件末尾。用户切到历史节点后如果会话被回收，重附着会丢失这个选择。

### 为什么尚未落盘的会话不回收

Pi 在第一条消息写入时才创建会话文件。一个刚创建还没有消息的会话没有磁盘副本，回收等于删除它。

### 显式 dispose 与空闲回收的差别

显式 `session.dispose` 是用户结束这个会话：状态记录、目录索引、图片缓存和工具响应邮箱一起清掉，之后这张会话只能从磁盘重新打开，图片按停服后的规则回源。空闲回收只是把内存让出来：状态记录、未读回执、项目归属和目录索引都保留，只清工具响应邮箱和图片缓存，所以下一条消息能原样接续，图片从磁盘重新注册。回收也不调用 `onSessionDisposed`，那条回调会向子会话宣布父会话已关闭。

## MCP 按需懒启动

每个附着过的会话都会为目录里的每个 stdio MCP 服务拉起一个子进程，会话数乘以服务数，这些进程在会话空闲时仍然常驻。现在服务的握手结果和工具列表缓存在 `mcp-catalog-cache.json` 里。会话启动时 `LazyStdioTransport` 命中缓存就直接用缓存的握手与工具列表应答 `McpClient`，不起进程，状态显示 `idle` 并带完整工具列表。第一次调用这个服务的工具时才启动它的子进程，状态变成 `connected`；连续空闲 5 分钟后子进程被关闭，传输回到休眠，上层客户端的连接状态不变。浏览和预取历史会话不再附着会话（见上一章），所以不会拉起任何 MCP 进程。

握手缓存只在 `testServer` 探测成功或真实子进程完成握手与工具列表后写入。更新或删除服务的配置、`mcp.reload` 和 `/mcp reconnect <name>` 让对应缓存失效，下一次加载重新冷启并刷新工具列表。

### 为什么 LazyStdioTransport 继承 StdioTransport 而不重写上游扩展

上游扩展在连接失败时用 `instanceof StdioTransport` 读取子进程的 stderr 尾部放进错误信息。继承让这条路径原样保留，宿主只需要通过 `createMcpExtension({ createTransport })` 换掉传输工厂，升级上游时不用维护一份扩展副本。父类构造函数不启动任何进程，子类覆写 `start`、`send`、`close`、`pid` 与 `stderr`，唤醒时才创建真实的 `StdioTransport`。OAuth 登录的临时会话不接懒传输，它只加载目标服务并使用上游默认传输。

### 为什么用实例集合加代次替代引用计数

每个会话的扩展各自持有一条传输，同一目录同一服务可能同时有多个实例，有的休眠、有的在唤醒。宿主按目录和服务名收集全部实例，任一实例已唤醒时服务状态是 `connected`，没有已唤醒但有实例在唤醒时是 `connecting`，有休眠实例时是 `idle` 并保留最近一次的工具列表，没有存活实例且最近一次启动失败时是 `failed` 并带上原因。创建后还没有上报过状态的实例不参与派生，上游在失败后预先重建的空连接因此不会把 `failed` 冲成 `idle`。配置变更时代次加一，旧代次的实例从集合里移除，它们之后的状态回调一律忽略，所以旧进程的工具列表和连接状态不会写回新配置。引用计数做不到这一点：一条已经失效的连接仍然持有计数，服务看起来一直是连接状态。

`mcp.json` 里的服务不经过注册表事件，它们的状态来自工具注册：上游扩展为某个服务注册或注销工具时，宿主用当时的工具列表走同一个出口。有工具的服务按“上游已连上”处理，有休眠实例的 stdio 服务仍按实例派生成 `idle`；HTTP 服务没有实例，于是注册工具后是 `connected`。`mcp_servers_change` 只在其它扩展调用 `pi.registerMcpServer` 注册或注销服务时发出，处理方式相同。

### 冷启动什么时候算连接成功

进程启动后传输先上报 `waking`，设置页显示 `connecting`，直到客户端的 `initialize` 得到成功应答才上报 `awake` 并显示 `connected`。握手被拒或一直没有应答时客户端关闭连接，传输在上报 `closed` 之前先上报 `failed`，原因是 `initialize` 的错误文本加子进程 stderr 的尾部，经脱敏。所以一次冷启动失败在设置页看到的是 `connecting`、然后 `failed` 和具体原因，中间不会出现 `connected`。无状态协议没有 `initialize` 应答，`server/discover` 成功就算连上，并且永远不空闲休眠，因为它的每次请求都要带完整上下文，休眠后再唤醒的握手会被服务拒绝。

### 取消的请求

上游 `McpClient` 在用户中止或请求超时时会中止传给传输的 signal，并发 `notifications/cancelled`。休眠和唤醒期间排队的请求带着这个 signal，唤醒完成后已中止的请求直接丢弃，不再发给服务；已发出的请求被取消时传输转发取消通知并立即释放它在空闲计数里的名额，服务不回应也不会阻止休眠。没有这一条，用户点了停止之后，慢启动的服务醒来仍会执行那次写操作。

### 唤醒失败后的缓存

唤醒时的握手被拒、超时或进程崩溃，说明缓存里的握手结果已经不可信，传输删掉这个条目并回到关闭状态，客户端下次请求走冷启动，由上游自己的回退和重试处理。本机启动环境失败（例如 `!command` 取不到 token）不删条目：服务本身没变，删了只会让每次调用都多一次冷启动。唤醒只有一个超时，覆盖进程启动加握手，时长是服务 `timeout`（默认 60 秒）与 60 秒里较小的那个。唤醒期间子进程崩溃只由唤醒这条路径上报一次失败，带上 stderr 尾部。

### 并发列工具时只认一条分页链

客户端可能同时发两次 `tools/list`（上游在收到 `tools/list_changed` 时会这样）。传输只把第一条从头发起、且当时没有其它列工具请求在途的分页链合并进缓存，之后的页要接上一页的 `nextCursor`，同一条游标只收一次；`nextCursor` 为 `null` 或空串表示最后一页，与上游一致。连接关闭时这条链的状态一起清掉。否则两条链的页会交错进缓存，直到 TTL 才被真实握手覆盖。

### 为什么单服务空闲休眠而不跨会话共享有状态 stdio 进程

stdio 服务把状态保存在自己的进程里，两个会话共用一个进程就会互相看到对方的工具调用副作用，取消和进度通知也无法按会话区分。懒传输只在单个会话内复用：会话 A 唤醒的服务对会话 B 仍然只是缓存里的工具列表，B 第一次调用时启动自己的进程。

### 为什么无状态协议不进缓存

MCP 2026-07-28 的服务不保留会话，每个请求都带完整上下文，握手结果对后续请求没有意义。冷启遇到无状态协议时不写缓存；缓存里出现无状态条目时传输忽略它，直接走冷路径；唤醒握手拿到无状态应答也按失败处理。

### 为什么缓存键包含动态命令的文本但不执行它

缓存键由服务名、规范化配置的指纹、解析后的工作目录和静态环境变量的哈希组成。`!command` 的输出在算键时绝不执行，否则每次会话启动都会同步跑一遍 shell，短期 token 也会让缓存键不停变化。命令的文本在配置指纹里，换了一条取 token 的命令就重新冷启校验一次。`!command` 的执行方式与上游一致：Windows 上先用用户配置的 shell（stdin、argv 或环境变量三种传递方式），找不到才回退默认 shell；其它平台直接用默认 shell。

### 为什么冷读 `session.contextBreakdown` 不附着会话，且冷读不等待进行中的附着

工作状态面板和右侧上下文标签在切到任意历史会话时都会立刻请求 `session.contextBreakdown`。如果该接口调用 `ensureAttached`，每次浏览历史会话都会拉起完整的 `AgentSession` 与扩展绑定，不仅抵消冷读的内存优化，还会把并发到达的 `session.getMessages` 卡在 `attaching` 等待上。因此 `session.contextBreakdown` 对冷会话直接读取磁盘分支，经 `buildStaticResourceLoader` 读取 `AGENTS.md` 与已准入技能，并用 `createCodingTools`、`mcpHost.cachedToolsFor` 与 `formatSkillsForPrompt` 静态补齐工具和技能估算，不触发附着，同时在入口校验拆除态并在冷读缺失时兜底等待进行中的 `attaching`；只有用户显式查看“原始请求”时 `session.contextRequest` 才按需附着。`session-reader.ts` 遇到尚未上线的会话也直接冷读磁盘，仅当磁盘尚未落盘（例如新建会话）时才兜底等待 `attaching`，避免慢附着拖慢只读消息加载。

### 为什么全局服务的无 cwd 配置共享缓存键，而显式相对 cwd 不写缓存

用户级 `mcp.json` 中未配置 `cwd` 且命令参数不含相对路径的全局服务（例如 `npx`、`node .../node_modules/...` 或绝对路径二进制），其工具目录与当前打开的项目目录无关。如果把会话项目目录哈希进缓存键，每切换到一个历史项目目录就会全量冷启动一次全局 MCP。现在这类全局服务在缓存键里使用空目录串跨项目共享同一份工具目录缓存（唤醒真实子进程时仍传入当前会话目录）；只有显式配置相对 `cwd` 或相对路径参数的全局服务才按项目目录隔离键，且在无目录的全局 `testServer` 探测时跳过写缓存。在项目页重载会话时，全局服务的缓存一起失效，因为该项目目录下的会话也在用它们。

### 缓存文件的几条约束

文件用 `0600` 权限原子写入，目标是符号链接或非普通文件时拒绝读写。写入条目只保留已知字段，调用方把带环境变量的对象展开进条目也进不了文件；内存条目、落盘条目和读回条目经过同一组类型谓词校验。过期删除、写入、单条删除和失效立即落盘，只有访问时间戳的更新按 5 分钟节流。写盘失败只记一条警告，内存缓存照常可用。

### 为什么暂时跳过 MCP 写工具交互审批

此前 `mcp-host.ts` 会在调用未声明 `readOnlyHint: true` 的 MCP 工具时弹出四选项审批框，并把 `Always allow` 按项目与工具名写入 `mcp-grants.json`。该拦截现已暂时屏蔽，已启用 MCP 服务的工具调用直接放行，只保留服务不存在或已禁用时的拒绝逻辑。后续将由统一的权限体系替代，因此 `mcp-grants.json` 读写、RPC 撤销接口与 `toolCallDialog` 注入依赖暂时保留不动。

### 审批拒绝原因透传

`ExtUiResponse` 新增可选的 `reason` 字段，`session.extUiReply` 校验其长度上限为 4000 字符。`web-ui-context.ts` 在 `reply()` 中裁剪空白并在非空时随 `dismiss()` 传回挂起对话框；`toolCallDialog.selectForToolCallWithReason()` 返回 `{ choice, reason? }`，原有的 `selectForToolCall()` 仍只返回选中项以保持向后兼容。

### 已提交插话队列撤回

`SessionQueueState` 和 `queue_update` 事件新增可选的 `submittedSteering` 列表，单独上报用户已经提交、尚未投递到当前轮次的插话，不改变原有 `steering` 列表的语义。`session.removeQueued` 支持 `submitted: true` 并带 `queueRevision` 与 `expectedText` 校验，仅从已提交插话分区原子撤回指定项，剩余消息按原 `submitted` 标记重放；若消息已投递则返回 `removed: null`。
