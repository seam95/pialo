# Pi 扩展（`extensions/`）

宿主内联加载的 Pi 扩展。每个扩展向会话注册工具，并可在 `before_agent_start` 调整提示词和工具集。

| 文件 | 职责 |
|---|---|
| `schedule.ts` | `pialo_schedule` 工具：列出、创建、更新、删除和运行项目定时任务，按 `agentScheduleToolEnabled` 门控。 |
| `tool-setting-gate.ts` | 按设置开关撤下和恢复一个扩展的工具。定时任务、后台命令和会话 Todo 扩展共用。 |
| `waits.ts` | `session_wait` 单工具扩展：`action: start / list / stop` 的判别联合参数校验（timer `{ minutes }`、script `{ code, minutes, hours? }`），入口与 `before_agent_start` 双重读设置开关（关闭即撤下工具）；`list` 返回等待清单与暂停原因，唤醒到期时宿主投递 `<pialo-wait>` 信封。 |
| `todos.ts` | 会话 Todo 扩展：注册 `TodoWrite`，按 `agentTodosToolEnabled` 门控，在 10 轮未调用时提醒，在压缩后保留活跃待办，并在分支切换时同步列表。工具与存储见 `../todos/DOCUMENTATION.md`。 |
| `reply-command.ts` | 常驻隐藏扩展：每个回合把可运行 ```` ```bash ```` 代码块的约定写进 `pialo-reply-command` 提示词 section，不受任何开关门控。 |
| `delegation.ts` | 角色限制工厂：角色工具上限（回合开始时收窄激活集，在 `tool_call` 拒绝超限调用）与隐藏任务的 `max_turns`。 |
| `subagents.ts` | 隐藏子智能体扩展：按开关注册 `Agent` 与 `subagent_*`，把本回合的委派说明拼进系统提示。 |
| `subsessions.ts` | 可见子会话扩展：按开关注册 `start_session`、`hand_off_to_session`、`dismiss_task` 与同家族 `session_list` / `session_info` / `session_read` / `session_search` / `session_send` / `session_stop` / `session_archive`（`tool_search` 开启时按需加载）；顶层会话注入静态的 “Starting other sessions” 提示词（含 watchdog 事件应对：先 `session_info` 看数据，`steer` 纠偏，必要时 `session_stop` 止损），未解绑子会话注入静态的 “You are a session started from another session” 提示词，并在 `context` 钩子注入家族花名册与待读备注。子会话自身不注册创建与移交类工具。 |
| `write-diff.ts` | `write` 工具差异扩展：在 `tool_call` 读取写入前的文本快照，在 `tool_result` 生成标准 unified patch 或 0/0 结构化计数挂到 `details`，供聊天工具行与回合变更文件卡片使用。 |
| `visualize.ts` | 隐藏扩展：按 `agentVisualizeEnabled` 在 `before_agent_start` 注入 `pialo-visualize` 段（会话工作目录、fragment 规则、离线提示、校验命令与引用围栏），并把当前活跃分支上未消费的微件 `modelContent` 作为非指令参考数据写进 `pialo-visualize-state` 段；关闭时删除两个段并兜底过滤 `visualize` 技能；在 `turn_end` 只对助手消息用 `messageEntryId` 调 `store.captureTurnSnapshots` 固化快照，并按注入时的精确 `modelRevision` 标记状态已消费；注入的参考 JSON 把反引号转义为 `\u0060`，状态里的围栏不能提前关闭代码块；`stopReason` 是 `error` 或 `aborted` 的回合清空已注入记录、不标记消费，下轮重新注入。 |
| `worktree.ts` | 顶层会话的工作树扩展：注册 `enter_worktree` 与 `integrate_worktree`，按 `agentWorktreeToolEnabled` 门控，脏工作区三选一、合并前强制确认；只在顶层会话挂载，子会话与隐藏子智能体拿不到工具。 |

## 工具门控的不变式

- **工具门控只在工具集必须变化时调用 `setActiveTools`。** Pi 在每次停用工具的 loadout 变更后丢弃从 transcript 恢复的工具，所以同一状态下重复应用会丢掉这些工具。
- **门控只恢复自己撤下的工具。** 撤下时把工具名写进 `<entryType>` 自定义条目。恢复时读取当前分支上最近一条该类型记录，跳过已不再注册的工具。
- **设置开启时，一条非空记录一定会被清空。** 无论这次有没有改动工具集，门控都写一条空记录。会话重开会把已注册的工具全部激活，这时记录里没有任何需要恢复的项；不清理的话，分支上会留下一条与实际工具集矛盾的记录，并且每个回合都被重新读取。
## 子智能体与子会话扩展的不变式

- **开关在每次加载时重新读取。** 子智能体插件关闭时扩展不注册工具，也不拼委派说明。`start_session` 只在子会话插件开启且当前会话不是子会话时注册。已注册的工具在每次执行前再读一次开关，关闭前的排队调用不会产生副作用。
- **两个开关互不代替。** 子会话里仍可派发隐藏子智能体（只看 `builtin:subagents`），但不能再开一个可见子会话；`subagent.promote` 要求两者同时开启。
- **每个父回合只读一次角色定义。** `beginTurn` 在 `before_agent_start` 读取本回合的角色定义，提示词里的角色清单和同一回合的参数解析共用这份快照。角色文件的改动在下一回合生效。
- **角色提示词只进系统提示。** 它通过 `before_agent_start` 的 `systemPrompt` 覆盖值拼入，不写进可回放的 `sections` 或用户正文。
- **工具上限只在工具集必须变化时调用 `setActiveTools`。** 与工具门控相同，重复应用会让 Pi 丢弃从记录恢复的工具。
- **上限的每次判断都在调用入口再做一次。** `tool_call` 对超限工具返回拒绝原因，不论它是模型直接调用、被重新激活后出现，还是另一个工具经 `executeTool` 发起的调用。
- **只读上限在调用边界强制校验 bash 命令。** `ceiling.kind === 'readOnly'` 时，`tool_call` 对每条 `bash` 命令运行 `checkReadOnlyBashCommand`，不通过即拒绝并给出原因；同样的拦截覆盖模型直接调用与 `executeTool` 嵌套调用，命令名带路径、环境变量赋值、重定向（`2>&1` 与 `2>/dev/null` 除外）与白名单外的命令一律拒绝。普通 `names` 上限不做这项校验，bash 保持原样。
- **`max_turns` 在工具批次处终止。** `turn_start` 记下本次执行已发起的模型请求数；到达上限后每个 `tool_call` 返回 `{ block: true, terminate: true }`，当前批次结束后运行停止。提供方最多收到上限次请求，最后一个助手回答保留为报告。

## 子会话工具与 offer 的不变式

- **`start_session` 是回合级的交互工具，但不跨重启续答。** 它注册为 `executionMode: 'sequential'`，却**不进** `extensions-host.ts` 的 `interactiveToolNames()`。崩溃或重开时，`session-repair.ts` 不会把半途的调用修成待答问题，冷路径也不会绕过 `execute()` 的建壳与静音。
- **阻塞前先 `commit`。** `offer` 先 `mailbox.expect` / `wait` 挂起；每个已回答的结果在返回前调用 `mailbox.commit(toolCallId, details)`，且 `details` 与工具结果一致。`turn_end` 的 `persistTurn` 立即完成，`respondToTool` 不必等 30 秒兜底。
- **只对用户直接发起的回合弹卡。** 进入 `offer` 前检查回合里存在用户消息；用户已有排队输入时按 superseded 关闭。用户选 `Do it here`、点 `Don't ask again` 或设置 `subsessionNewTaskPrompt: 'here'` 时不建会话。`'new_session'` 只在同一条用户消息之后自动接受最多 10 次，超出回落人工卡片。
- **`briefOwed` 与 `pendingTask` 是两件事。** `offer` 的空壳阶段只写 `briefOwed`，绝不写 `pendingTask`；界面据此显示“等待父会话补发简报”的温和提示，而不是“重发初始任务”按钮。用户直接给子会话发消息时 `clearPendingTask` 一并清掉 `briefOwed`。
- **简报有硬边界。** `fresh` 同时要求非空 `prompt` 与至少 80 字符的 `background`，`prompt + background` 不超过 32000 字符；`fork` 只接受 `prompt`。`proposal_id` 只接受 `task_<hex>`，启动提案时拒绝额外覆盖字段。
- **`own_initiative` 与 `offer` 的 `proposal_id` 不会混淆。** 先按 `delegation-operations` 的 `briefOwed` 索引处理 `offer` 第二步，再按提案存储处理用户或模型启动的卡片；两者都靠 CAS 保证只启动一次。
- **提示词是静态的。** “Starting other sessions” 只在顶层会话注入，子会话注入按 `sharedCheckout` 二选一的 “You are a session started from another session”；两种提示词都只含已启用的工具；“Starting other sessions” 含 `hand_off_to_session` 的移交条款。动态花名册与备注只走 `context` 钩子，绝不改写 `systemPrompt`。
- **同家族工具随会话角色变化。** 顶层会话同时拿到 `start_session`、`hand_off_to_session` 与 `session_management` 命名空间的七个家族工具；子会话只拿查询与通信类，`session_stop`、`session_archive`、创建、提案、移交类工具不注册，服务端也做防御性拒绝。每个工具执行前再读一次开关。
- **移交从当前分支 tip 起算。** `hand_off_to_session` 用 `context: 'fork'` 复制父会话，首条消息按附录模板带上 `remaining_plan`，谱系写 `startedBy: 'hand_off'`；父会话在 linked worktree 内时，新 worktree 以父分支 HEAD 为起点，父检出里未提交的改动留在原处。
- **花名册与备注只进 `context` 钩子。** 注入的 `custom` 消息在尾部是用户或唤醒消息时插在它之前，在尾部是 `toolResult` 时只追加最新花名册，绝不拆散 `assistant(toolCall)` 与 `toolResult` 的相邻关系。备注的 `deliveredToContextAt` 只在父回合正常结算后置位，被中止或出错的回合下一轮重新注入。
- **`/btw` 与 fork 的新会话不进入家族。** 用户 fork 后追加 `kind: 'detached'` 清空继承谱系；宿主另外按会话元数据 `pialo.kind === 'btw'` 跳过备注、花名册与唤醒。

## `write` 差异扩展的不变式

- **快照由主进程读盘，不由 UI 推断。** `tool_call` 读写入前的文本；同规范化路径在同一并行批次内已有在途变更时跳过快照，避免后续写入基于旧盘面算出错误 diff。
- **已有 diff 时不覆盖，保留既有字段。** `details.patch`、`details.files` 或 `details.filediff` 非空时直接返回；补写差异时保留 `event.details` 上的其他字段。
- **不确定或超限就沉默。** 读不到快照（权限、目录、超过 2 MiB、含 NUL 的二进制）、写后文本超过 2 MiB、或已有文件覆写裁掉首尾相同行后变更规模超过上限时，扩展不写 `details`，UI 退回按 `write` 输入估算行数。
- **内容相同也报告一次。** 新旧文本相等时写 `files: [{ additions: 0, deletions: 0, status }]`，让界面知道这次调用成功但没有改动，而不是把缺失当成未知。
- **行尾与 BOM 归一化后再比较。** CRLF 或 BOM 单独变化不算变更。
- **子会话也带这份差异。** `subagents-host.ts` 的 `createAgentSession` 同样注册该扩展，子智能体写文件在其自身会话的工具行和回合卡片里也带真实计数。

## 可视化扩展的不变式

- **开关是唯一门控。** `isEnabled()` 读的是 `security/visualize-policy.ts` 的进程标志，由设置读取刷新。开启与否不影响 `reply-command.ts`，两者互不依赖。
- **段里只描述契约，不描述实现。** 提示词写会话目录、body-only fragment、主题变量、交互示例入口、网络策略、校验命令和 `pialo-visualize` 围栏格式；壳运行时类名（`[data-tooltip]`、`.nav` 或 `.tabs` 标签页、`.viz-grid`、`.stat`、`.viz-controls`、`.viz-carousel`、`[data-lucide]`）是前端壳的公开契约，改壳时同步改这段文本。在线时说明如何使用 CDN 库，离线时在校验命令中追加 `--offline-only`，并要求导出也传这个标志。
- **关闭时清理，而不是只在开启时覆盖。** 关闭回合会 `delete sections[VISUALIZE_SECTION]` 并从 `systemPromptOptions.skills` 过滤 `visualize`，避免上一回合的段或技能索引残留。
- **`turn_end` 用 `messageEntryId`，不用叶节点。** 快照的键必须是助手消息的持久化 entry id；该 id 由 Pi 的边界事件给出，宿主推送的 `turn_end.entryId` 用同一来源。
- **状态回灌只读活跃分支。** `before_agent_start` 用 `ctx.sessionManager.getBranch()` 收集 message entry id，再让状态存储过滤 `modelRevision > consumedRevision` 且 `modelContent` 非空的条目；切到其他分支后，旧分支的状态不在集合内，不会被注入。
- **回灌内容是参考数据。** `pialo-visualize-state` 段先声明 JSON 不是指令，再把 `{ entryId, refIndex, state }` 的 JSON 块里的 `<` 转成 `\u003c`、反引号转成 `\u0060`，模型无法从状态值里提前闭合代码块或伪造提示词边界。
- **只有助手消息固化快照。** `turn_end` 只在该回合的 `message.role === 'assistant'` 时调 `captureTurnSnapshots`；其他角色没有可以引用的围栏，按 entry id 固化只会把无关消息写进快照索引。
- **消费只针对注入的 revision，出错和中止的回合不消费。** 扩展在注入时记下 `entryId:refIndex -> revision`；`turn_end` 只把这个精确值交给 `markContextConsumed`，运行期间新写入的更高 revision 留到下一轮。`stopReason` 为 `error` 或 `aborted` 时不消费：模型没拿到或没处理完这段参考数据，下轮重新注入比丢掉用户刚改的状态更符合预期。注入失败、禁用或没有待回灌条目时记录为空，回合照常运行。
- **失败不阻断回合。** 目录创建、策略读取、状态读取、快照固化或消费标记失败只记 warn；`before_agent_start` 不写段时回合照常运行，`turn_end` 不抛错。

## 可运行命令提示词

`reply-command.ts` 是唯一没有开关的隐藏扩展。

- **每个回合都写 section，且覆盖旧值。** `before_agent_start` 直接赋值 `pialo-reply-command`，不读设置、不看工具集：`bash` 代码块的 Run 按钮来自聊天端的渲染约定，和模型能看到哪些工具无关。
- **文本只描述约定，不描述实现。** 提示词说明命令放在 `bash` 块里、放在回复末尾、在会话目录里无输入运行、跑完把输出交回模型继续。改动渲染端的 Run 行为时同步改这段文本。

## 会话 Todo 扩展的事件

`todos.ts` 不为系统提示词写入任何 section。它注册 `TodoWrite`，并绑定五个事件：

- `before_agent_start`：应用 `applyToolSettingGate`，并删除旧会话可能残留的 `pialo-todos` section。工具开启且在当前活动工具集内时，如果距上次 `TodoWrite` 和距上次提醒都满 10 个 assistant 轮次，返回一条 `display: false` 的 `pialo-todo-reminder` 消息。
- `turn_end`：本轮写入过 `TodoWrite`（包括嵌套在其他工具结果里的调用）时，先用已持久化的分支调用 `syncFromBranch`，让被结果钩子改成失败的写入回落到上一次成功。然后只在本轮 `outcome === 'completed'` 且有工具结果时考虑提醒，条件与上面相同。返回一条 `custom_message` 条目，不设置 `continue`，所以不会多出一个模型回合。
- `context`：最近一次压缩之前有未完成条目、压缩之后还没有新的 `TodoWrite` 时，把活跃列表作为 `display: false` 的 `pialo-todo-carryover` 消息插到 `compactionSummary` 之后。
- `session_tree`：用 `ctx.sessionManager.getBranch()` 调用 `todoService.syncFromBranch`，让面板立刻反映目标分支的状态。
- `session_start`：会话重新打开时用实际打开的分支同步一次。Pi 打开会话时恢复 JSONL 的最后一个叶节点，这可能与释放前缓存的分支不同。同步失败只记日志，不阻止会话启动。

关闭设置时，门控撤下 `TodoWrite`，提醒和压缩保活都不再发送。

## 定时任务与后台命令的门控不变式

`schedule.ts`、`../background-commands.ts` 和 `todos.ts` 用同一套门控：`before_agent_start` 调用 `applyToolSettingGate` 撤下或恢复工具，`execute` 开头再读一次设置。扩展的 `isEnabled` 都是可选依赖，未提供时视为开启。

- **门控失败不阻断对话。** `before_agent_start` 里读设置抛错只记一条 warn 日志，事件照常继续；`execute` 里读设置抛错则返回错误结果，不留下未捕获的 rejection。两条日志各用自己的前缀（`[pi-schedule]`、宿主通用前缀），便于从日志里分出是哪一个扩展。
- **后台命令的门控只管模型侧。** 关闭后模型看不到也调不了 `background_command`，但已经启动的进程照常被跟踪：`snapshot`、`output`、`stop`、`dispose` 和 `shutdownAll` 不读设置，界面仍能查看输出、手动停止，会话销毁和服务退出时按原有超时回收进程。
- **开关读的是落盘设置。** `runtime.ts` 传入的读取器每次调用都重新读 `settings.json`，所以切换在下一轮模型调用生效，不用重载会话；未配置的旧设置按开启处理。

## 设计取舍

### 为什么 `write` 的差异在服务端算

Pi 内置 `write` 只返回文本结果，`details` 为空；`edit` 和 `patch` 自带 unified patch。界面要显示同一种 `+新增 −删除`，就需要 `write` 也有 diff。在前端按 Git 工作区状态反推会把同一回合多次写入合并、把其他会话的改动算进来，还会在非 Git 目录失效。服务端在扩展里读一次写入前的文件，是唯一拿到这次调用真实差异的边界，也让运行中的流式结果立即带计数。

### 为什么撤下的工具名记在会话条目里

设置关闭期间用户可能关掉再重开会话。会话重开后，工具按默认规则全部激活，而设置仍是关闭的，于是模型又能看到本该停用的工具。把撤下的工具名记在当前分支上，重开后的第一回合就能按记录再次撤下，设置重新打开时也按同一条记录恢复。

### 为什么不做第二道 Pi 排除检查

Pi 的 `--tools` 和 `defaultTools` 排除在注册阶段生效，被排除的工具不在注册表里，`setActiveTools` 对它无效。恢复时按 `getAllTools()` 过滤已注册工具，就同时满足了"恢复仍为注册状态的工具"和"不恢复 Pi 已排除的工具"。再加一道排除判断会重复 Pi 的规则，并随 Pi 的配置语法变化而失效。

### 为什么用户取消回合后保留待回灌的微件状态

`aborted` 表示这一轮被用户中断，模型没有机会使用注入的参考数据。把这次注入标记为已消费，下轮提示词里就再也看不到用户刚调过的筛选或变体，用户会以为自己的改动丢了；多注入一次的代价只是提示词里多一段参考 JSON，而且它仍然带着“不是指令”的声明。因此 `error` 与 `aborted` 走同一条路径：清空本轮注入记录，不标记消费。

### 为什么 `show` 先检查桥接再检查计划

没有窗口连接时，无论计划是否存在，用户都看不到任何东西，错误信息直接说明这一点。有桥接但计划不存在时，才报计划不存在。`showPlan` 返回 `0` 表示没有送达任何窗口，也按失败处理，让模型知道用户没有看到计划。


## 工作树扩展的不变式

- **只挂载在顶层会话。** `extensions-host.ts` 看到 `lineage.kind === 'subsession'` 时返回 `null`；隐藏子智能体不经过这条工厂。两个工具默认都不标 `readOnlyHint`，只读角色由角色上限自动屏蔽。
- **提示词跟着工具集走。** 用法说明写在 `promptSnippet` 与 `promptGuidelines` 上，Pi 在全部 `before_agent_start` 钩子跑完后按最终激活工具拼装。开关关闭时门控撤下工具，提示词随之消失；扩展不手写 `systemPromptOptions.sections`，只读角色因此拿不到任何工作树提示词。
- **`enter_worktree` 在干净工作区直接创建，不弹确认。** 有未提交改动时，只有拿到活跃交互客户端、非自动化回合且 `select` 可用时才弹三选一卡片；自动化回合、无客户端或子模块内部有改动都直接拒绝，绝不静默丢弃改动。
- **`integrate_worktree` 永远先确认。** 没有活跃客户端、自动化回合或用户拒绝时不执行任何 Git 写操作。合并冲突按错误返回并说明工作树会保留。
- **成功后由宿主收尾。** `enter_worktree` 返回 `terminate: true`，宿主在会话附着时链入的 `finishTurn` 包装在待迁移期间结束回合；`integrate_worktree` 不终止回合，让模型先写出合并总结，再由过渡器在结算后清理。
- **待迁移期间的 `tool_call` 一律阻断。** 扩展在 `tool_call` 钩子里读取 `hasPendingTransition`，返回 `{ block: true, terminate: true }`；被阻断的调用计入批次的提前终止规则，旧目录不会再有写入或读取。
