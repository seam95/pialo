# Settings sections

Most Settings pages have their own directory. `shared/` holds the page chrome
and controls every page is built from. Page implementations render inside
`SettingsPageLayout` and use `SettingsSection` for grouped rows.

`shared/CapabilityWorkbench.tsx` owns the browse toolbar and the group header,
the two rows every capability list starts with.

`lib/settings/metadata.ts` owns page slugs, sidebar groups, keywords and
runtime availability. `providers`, `behavior`, `agents`, `skills.installed`,
`mcp` and `plugins` are in the `host` group. The group drives the Settings
sidebar order and search. `views/settingsHostPages.ts` maps each `host` page
slug to the component `SettingsView` renders; the other groups keep their
branches in `SettingsView.tsx`.

## Behavior 与 AGENTS.md 自动保存

`behavior/` 聚合智能体的默认执行行为，单页依次展示新会话默认（模型、思考级别、会话标题模型、权限模式）、运行中消息调度（插话/排队及多条投递方式）、上下文自动压缩和全局 `AGENTS.md`。

`behavior/AgentsMdEditor.tsx` 是唯一使用 `shared/SettingsAutosave.tsx` 的组件，服务于全局“行为”页：

- 通过 `/api/behavior/agents-md` 读写全局 agentDir 的上下文文件。写入携带 `{ content, expectedContent }`，磁盘被外部修改时返回 409 并保留草稿不覆盖。
- 保存成功后同步写入 `updateDesktopSettings({ globalBehaviorPrompt })`。
- 文本框失焦时通过容器 `onBlurCapture` 触发串行保存，并同步上报 `reportSettingsSaveState`。窗口重新获得焦点或回到可见时，若没有未保存草稿，则自动重载磁盘内容。
- 在本机桌面端（`isDesktopLocalOriginActive()`）且文件已存在时，提供“打开文件”按钮调用系统默认编辑器；Web 与移动端仅展示路径。

页面上其他控件不走 `useAutosave`，改变时直接调用对应 store 或宿主 RPC。

## 桌面端防休眠模式

`pialo/DesktopAppSettings.tsx` 通过 `getDesktopKeepAwake` 与 `setDesktopKeepAwake` 将防休眠控制从复选框改为五档下拉选择器（`off`、`working`、`plugged`、`working-or-plugged`、`always`）。`supportsPowerSource` 为 `false`（Linux）时仅展示 `off`、`working`、`always`；切换期间上报 `reportSettingsSaveState`，失败或返回空值时回滚到上一模式并展示错误提示。桌面端后台服务只在这里保留常驻开关，重启后台服务是帮助菜单里的维护操作，完全退出入口在应用菜单和系统托盘。

## Providers

`providers/ProvidersPage.tsx` splits provider settings into two tabs through `useSettingsTabsStore` and `pageTabs.ts`:

1. **Providers (`ProvidersListTab.tsx`, `ProviderModelsSection.tsx`, `CustomEndpointDialog.tsx`).** `useProviderAuth` reads `providerStatus` and subscribes to `provider.changed` and `provider.login`. Built-in providers and custom endpoints share one Connected group so `custom-*` entries never appear twice; remaining built-in providers sort popular entries first in a two-column grid with search and status filters. Every connected provider and custom endpoint is one tile that starts collapsed and carries a model-count chip. Expanding it renders `ProviderModelsSection`: the provider's models from `usePiModelsCatalog`, a max-context field per model, and an inline model filter once a provider has seven or more models. The max-context input is a controlled draft synchronized to `catalog.context`, so an override that arrives asynchronously replaces what the field shows; a write the host rejects puts the last saved value back. A page search that matches a model name or id opens the tile holding that model and the tile can then be closed by hand, which writes an explicit open-or-closed choice per tile. A tile without models has no disclosure. `CustomEndpointDialog` owns creating and editing custom endpoints in a dialog with structured model rows (ID, optional display name, image-input toggle), manual model entry, and on-demand `/models` discovery with selectable import. Saving always sends the explicit `models` array so clearing all models persists.
2. **Host and transport (`ProviderHostTab.tsx`, `PiHostSettingsFields.tsx`).** Holds Pi transport (`auto`, `sse`, `websocket`, `websocket-cached`), request retry settings, prompt cache warming (`off`, `streaming`, `idle`), and host environment variables with the effective agent directory and restart badge.

`shared/ProviderLoginDialog.tsx` renders a host-pushed login. It distinguishes API key logins from OAuth copy, submits on Enter, allows blank submissions for optional `text` prompts (such as GitHub Enterprise domain or AWS credential-chain confirmation), shows the authorization URL and device code when present, and keeps a single input when both a host prompt and an MCP redirect exist. `useProviderAuth` clears stale login state when starting a new flow and preserves a pushed prompt if the `provider.loginStart` response settles after the push.

## MCP

`mcp/McpSettingsPage.tsx` is a page in the `host` group with no project
context: it reads `mcp.status` without a directory, so it lists user servers
and offers the user-level actions. `McpWorkbench` includes `McpSwitchRuntimeOnlyCheckbox` (`mcpSwitchRuntimeOnly`) so toggles can stay in memory until host restart without overwriting `mcp-grants.json`. `McpWorkbench` holds the list, editor and
login flow, and the project capability tab renders the same workbench with
the project directory. The workbench subscribes to `mcp.status` pushes only
for its own directory, reloads on `catalog.changed` for the global scope or
its own directory, and reloads on reconnect. Rows group under User
(`~/.pi/agent/mcp.json`) and Project (`<directory>/.agents/mcp.json`). A project
entry that still lives in the legacy `<directory>/.pi/mcp.json` shows its own
file in the row detail, and editing it moves the entry into `.agents`.

每个服务器是一张可点击的 `tr-tile` 卡片行：左侧传输图标（stdio 为 `terminal`，HTTP 为 `link`），中间是名称、状态圆点与状态文字、工具数以及第二行目标命令或 URL（失败时附一行脱敏报错），右侧是 `>` 箭头与主开关（全局关闭时附“全局设置”入口，需要登录时附“登录”按钮，点击这些控件不触发进详情）。点击行主体进入页内详情 `McpServerDetail.tsx`：集中展示传输方式、配置文件来源、已授权工具、内联测试与工具清单、复用 `McpServerForm.tsx` 的表单/JSON 配置编辑、内联日志查看、撤销授权/登出以及底部删除确认区。工具栏“添加服务器”也走页内创建详情 `McpCreateDetail`（复用 `McpServerForm.tsx`，含预设与批量 JSON 导入），与技能、子智能体的新建体验保持一致。详情页在配置有未保存修改时点击返回会弹出放弃确认；切换目录、运行主机或从设置搜索跳转到列表锚点时自动退回列表。

The states are `connected`, `connecting`, `idle`, `needs-auth`, `disabled` and
`failed`. An enabled server with no recorded connection or probe yet reports
`idle` instead of `connecting`. Every row names its state and colours the dot,
so a server that reported tools reads differently from one that never connected,
and a `failed` server surfaces its redacted error under the command. A row shows
a warning when an env or header value is a command, and the per-file
`configErrors` appear above the list. A row whose server is off in the global
scope says so, offers the global MCP page, and disables its switch. A host
snapshot without `globalEnabled` shows the host-version note and keeps project
switches disabled.

`McpImportPanel` scans other tools' MCP configuration files through
`import.scanMcp`, groups candidates by their source tool, and imports selected
ids through `import.runMcp`. It writes only the selected entries; pasting a
configuration belongs to the editor below.

The editor offers the offline presets (Context7, DeepWiki, Linear, Sentry,
Playwright) in create mode, keeps unknown fields, parses `KEY=value` lines at
the first `=`, splits quoted arguments, and warns when an HTTP URL is plain
HTTP. A test result shows the tool count and the first 24 tool names in a
collapsed list.

The editor has a Form/JSON switch. JSON mode parses a standard `mcpServers`
object, a bare map, or one server object locally, previews transport, target
and risk, and saves one or many entries through the create-only
`mcp.addServer`. Create mode accepts several entries; editing accepts one
server object, or the current entry wrapped in `mcpServers`, and writes it
through `mcp.updateServer` with the fingerprint. An object without a name asks
for one before saving. A project entry with hardcoded credentials or an `auth`
field is refused in both views; strict `${VAR}` or `$VAR` references are
allowed. The preview marks plain HTTP and command values, and a partial batch
save keeps only the failed entries in the editor for a retry.

Actions map to Pi WebSocket methods:

| Action | Method |
|---|---|
| Enable or disable | `mcp.setServerEnabled` with an explicit `global` or `project` scope |
| Sign in or out | `mcp.signIn`, `mcp.signOut` |
| Revoke tool grants | `mcp.revokeToolGrants` |
| Reload sessions | `mcp.reload` |
| Read the last 200 log lines | `mcp.getServerLog` |
| Add a server | `mcp.addServer` |
| Test one saved server | `mcp.testServer` |
| Scan other tools | `import.scanMcp`, `import.runMcp` |
| Paste JSON in the editor | `mcp.addServer`, `mcp.updateServer` |
| Edit a server | `mcp.getConfig`, `mcp.updateServer` |
| Delete a server | `mcp.removeServer` |

Editing reads the raw config with `mcp.getConfig` first and passes the server
fingerprint to `mcp.updateServer`. Deleting asks for confirmation and passes the
fingerprint to `mcp.removeServer`. A fingerprint conflict reports the host error
without overwriting the file.

A project server in `.pi/mcp.json` loads once the project's `.pi` resources are
trusted; user servers follow global and project switches without per-project
approval. The page warns when project trust is missing and links
to the project's Trust tab. `mcpServerDraft.ts` converts the form into a wire
config: `stdio` sends `command`, `args` and `env`; HTTP sends `url` and
`headers`; both set `exposure: "deferred"` when the raw config has none. Editing
starts from the raw config, so keys the form does not show (`toolExposure`,
`oauth`) survive an update, and switching transport drops the other transport's
keys. Environment variables and headers are entered one `KEY=value` per line,
split at the first `=`, so values may contain more of them. A project entry that
has no command or URL only overrides user-level fields; the editor keeps its
transport and saves the fields the entry owns. Argument text that was not
changed is written back as the original array, so quoted words stay one
argument.

MCP sign-in pushes use the `mcplogin_` login id. The page owns that login
through `useMcpSettings`, renders the shared login dialog, and `useProviderAuth`
ignores those pushes.

## Skills

`skills/SkillsPage.tsx` is a page in the `host` group with no project context,
so it lists user and built-in skills, creates and imports at the user level,
and leaves project switches to the project Skills tab. `SkillsWorkbench`
holds the shared list, editor, and import panel; the project Skills tab
renders it with the project directory.

技能标签页走 `skills.listManaged`，按内置、用户（`~/.pi/agent/skills`）、项目（`<directory>/.pi/skills`）和别名（`.claude`、`.github`、`.gemini`）分组。每张技能卡是整行可点击的 `tr-tile`：左侧来源图标，中间是名称、状态 pill、更新标记、单行描述与来源芯片（不显示磁盘路径），右侧是 `>` 箭头和开关（包来源技能无行开关；点击开关不触发进详情）。点击整行进入页内详情 `SkillDetail.tsx`，在详情里显示文件路径、主开关、项目覆盖“继承”或全局关闭跳转、GitHub 源码更新操作、Markdown 正文编辑（只读项以只读模式预览）以及底部删除区；点击工具栏“新建技能”同样进入同一页内表单。存在未保存修改时点击返回弹出放弃确认；切换目录、运行主机或点击设置搜索结果时自动退回列表。`SkillImportPanel` 继续保留为弹窗向导。

A row with an `origin` shows `owner/repo`, `@ref` and the 7-character commit.
Check for updates appears only while the list holds at least one tracked skill;
it calls `import.checkSkillUpdates` and marks rows that point at a newer
commit with an info pill and an `old -> new` commit pair. `import.updateSkillFromSource`
without `overwriteLocalChanges` answers `local-changes-conflict` when the
tracked hash no longer matches the directory; the row then asks for
confirmation before repeating the call with `overwriteLocalChanges: true`.
An unreadable source store renders a warning banner and hides the check
button, because the host cannot distinguish "up to date" from "no records".
The update button and the row switches are disabled while a row updates.

Creating and editing write the full `SKILL.md` through `skills.save` and
`skills.remove`; delete confirms first and sends the mtime read from the
document. A 128 KiB limit comes from the host.

`SkillImportPanel` opens on the GitHub tab with the address input focused.
The GitHub tab scans through `import.scanGithubSkills` and shows a repository
summary (name, ref, short commit, subpath, total count, `marketplace.json`
chip) plus any warnings; the local tab scans through `import.scanSkills` the
first time it is opened. Each source keeps its own scan result and selection,
so switching tabs does not lose either. Both tabs import the checked ids
through `import.runSkills` and render one result view with imported, skipped
and failed cards; a skipped target or changed source never blocks the rest of
the batch. A local scan that finds source folders but no skills shows the empty
message. Candidates that would be written to the same folder name
(`skillImportSlug` in `@pialo/contracts`) show a duplicate badge on every
matching row, so a name the import would skip is visible before the run. A
candidate whose target directory already exists is marked Already exists and
starts outside Select all; the user can still select it. The GitHub tab groups
marketplace candidates by plugin name and otherwise lists them in repository
order; the local tab groups by tool. The search field appears from five
candidates on and filters by name, description, plugin, repository and
in-repository path. The badge does not change import behavior; the existing
folder still decides the skip. The project scope is disabled without an open
project.

The shared trust summary decides whether the workbench shows a notice. A
missing `.pi` trust or pending alias skills link to the project's General tab trust section.
The workbench does not own the trust controls.

## Plugins

`plugins/PluginsPage.tsx` 导出 `PluginsWorkbench`，并在 `host` 组里渲染全局内置插件和用户插件页（`directory={null}`，`scope="user"`）。项目安装的插件和本地项目扩展在项目设置的“插件”一级标签（`scope="project"`），与 Skills、MCP、Roles 并列。`BuiltinPluginsSection.tsx` 和 `InstalledPluginsSection.tsx` 渲染列表行，`PluginDetail.tsx` 渲染单个插件的详情，`builtinPluginControls.tsx` 统一决定每个内置插件开关的读写目标，列表和详情读同一份状态。`builtinPlugins.ts` 和 `installedPlugins.ts` 持有插件表、搜索匹配和分组，保持不依赖组件即可测试。

- `packages.list` 填充两个列表。安装、更新、移除、启用分别对应 `packages.install`、`packages.update`、`packages.remove`、`packages.setEnabled`。本地插件的开关通过 `packages.setResourceEnabled` 写入 `extension:<path>`，作用域由文件所在位置决定。
- 列表每行只放一个开关和该插件的能力数量：内置插件显示工具数（Visualize 没有工具，不计数量也没有工具列表，但右侧仍保留 `>` 箭头标明可进详情），安装的包和本地扩展显示工具数与命令数。其余操作在详情页。点行的其他位置进入详情，点开关只切换状态，不离开列表。
- 每个内置插件只有一个开关，路由到拥有它的存储。`builtin:subagents`、`builtin:subsessions`、`builtin:tool-search` 走 `packages.setResourceEnabled`；Code Mode 走 `usePiSettingsStore.update`，写 `~/.pi/agent/settings.json`；Pialo 工具开关写 `useUIStore` 并自动保存。目录条目缺失时，三个目录驱动的开关禁用。行内只显示非稳定状态（`saving`、`applying`、`failed`、`loading`），开/关本身交给开关。来源标签说明 Code Mode 和工具搜索来自 Pi SDK，其余七个由本宿主注册；`builtinPlugins.ts` 的静态表持有这个划分，因为线上目录不报告 `builtin:` 条目来自哪一侧。
- Visualize 卡片代表内置 `visualize` 技能，不列工具名，因此这一行既没有工具计数也不显示工具列表。它写 `useUIStore.agentVisualizeEnabled`，服务端据此在准入时隐藏或放行 `builtin:visualize`；Skills 页不再提供同一个开关。卡片只放这一个开关，`visualizeOfflineOnly` 不在这里出现。
- 插件自己的设置放在详情页。会话管理在详情里放 `subsessionNewTaskPrompt`，插件关闭时禁用；子智能体在详情里链接到 Roles 页；Visualize 在详情里放离线开关。Code Mode 在详情里显示 store 的错误和重试，其他插件不受影响。
- Visualize 详情里的 `visualizeOfflineOnly` 开关写 `useUIStore` 并自动保存。主开关关闭时开关禁用并说明要先开启 Visualize；`visualizeOfflineOnlyLocked` 为真（环境变量 `PIALO_VISUALIZE_OFFLINE_ONLY` 已设）时同样禁用、显示为开启，并说明锁定来源。锁定标志由 `/api/config/settings` 的 `visualizeOfflineOnlyLocked` 写入 store，详情页只读它，不自行读环境变量。
- 已安装包和本地插件在同一列表里按名称排列，不再按启用状态分组。一个包认领 `packageSource` 和作用域都匹配的扩展，因此同一包装在两处不会认领另一作用域的文件；没有 `packageSource` 时回退到 `installedPath` 前缀匹配。被认领的扩展把工具和命令数量加到包行，不再作为本地插件出现。Pi 设置排除的本地文件显示为只读。
- 全局页的作用域筛选统计内置和用户插件，`all` 是两者之和。项目 Capability 标签只显示 `project` 作用域的包、本地扩展、失败和更新。搜索只匹配当前显示的分组，并只留下命中项。
- 目录的 `installFailures` 和扩展加载错误出现在列表上方的 attention 区。单个插件的错误同时出现在它的详情页。
- 子智能体与子会话使用全局插件开关。无项目时仍可查看和切换。目录分别提供已保存的目标和宿主应用状态。插件页在 `catalog.changed` 或重连后重新读取目录。重载失败时，重试会重新提交已保存的目标。
- 页面打开时自动运行 `packages.checkUpdates`，走服务端缓存。有更新的包在行上显示“可更新”，更新按钮在详情页；更新之后强制复查一次。检查失败、传输异常或离线模式时，已安装列表上方显示一行提示，不把失败当成“全部最新”。`plugins.updates` 不再是搜索锚点。
- 详情选择存在 `useUIStore.pluginsDetailSelection`，并带上所属 `directory` 与 `runtimeKey`，目录或主机一变就回到列表；同时订阅共享的 `useCapabilityDetailReset`，`SettingsView` 的搜索点击会清空所有能力页的详情态，因此停在任意详情页时搜索其他项都能回到列表看到锚点。会话管理的新任务关键词、会话等待与 Lead 统筹子开关（`subsessionWaitsEnabled` / `subsessionLeadEnabled`）和 Visualize 的离线开关都并入各自插件行的 `searchKeys`；详情页里的设置不单独索引。
- 工具区默认只显示工具名。目录条目带 `toolDetails` 时，节标题右侧出现“显示描述”，展开后每个工具一行、描述两行截断，再点收起。内置插件里只有子智能体和会话管理带描述：其余内置插件与 Pi SDK 的单工具没有描述来源，保持 chips。
- `setPackageEnabled` 之后会跟一次 `listPackages(directory)`。服务端自己的响应在没有当前目录的情况下解析，可能丢掉项目包和扩展，所以工作台在 `directory` 存在时用权威的目录响应替换它。

The page turns on the shared save indicator: the instance switches, the
embedded subsession setting and Code Mode all persist through it.

## Project settings

`projects/` owns the Projects page and `ProjectSettingsPanel`.
`ProjectsPage` lists projects and opens a project's worktrees.
`ProjectSettingsPanel` splits into five top-level tabs (`general`, `skills`,
`mcp`, `agents`, `plugins`) through `projectSettingsTabs.ts`.

- General edits default model and thinking level (`ChatDefaultsSection`) through
  one `ModelThinkingPicker`: the model list falls back to global providers when
  the selected project has no cached directory catalog yet, and the thinking
  slider under it lists only the picked model's variants. Below it,
  `ProjectTrustSection` unifies `.pi`/`.agents` resource trust, alias-skill
  acknowledgements, and `.pialo/project.json` team command trust in one place;
  `useProjectTrust` reads and writes `projectTrustSummary`,
  `project.setPiResourceTrust`, `project.setAliasSkillTrust`,
  `project.acknowledgeAliasSkills` and `project.deferTrustReview`, ignoring
  stale directory responses and preserving the last summary on failure.
  Header identity changes (name, icon, color) and default model/thinking
  autosave after 450 ms via `useProjectIdentityAutoSave` and report state
  through `reportSettingsSaveState`.
- The `skills`, `mcp`, `agents`, and `plugins` tabs each render their shared
  workbench (`SkillsWorkbench`, `McpWorkbench`, `AgentsWorkbench`, or
  `PluginsWorkbench`) directly for the selected project directory, keeping the
  `projects.capability.*` anchor on the container.
- General (`ProjectGeneralTab`) holds chat defaults (project model picker and
  auto-saving `ProjectPlanModeField` plan directory override aligned with the
  model picker width), `ProjectActionsSection` (editing project action
  commands through a single-column `ProjectActionEditorDialog` with collapsible
  advanced options), `ProjectWorktreesSection` (titled Worktrees, shown only
  after Git repository confirmation so non-Git folders never flash, containing
  setup commands with the Manage worktrees header action and the collapsible
  custom create-command disclosure inside the same section), and
  `ProjectTrustSection`. Setup load errors and invalid `.pialo/project.json`
  warnings render once above the setup-dependent sections.
- `ProjectTrustBanner` explains a missing trust decision when one blocks the
  project. It reads the same `useProjectTrust` state, offers the quick trust
  actions, and opens the project's General tab trust section (`projects.trust.pi-resources`).
  `Review later` calls `project.deferTrustReview`, which persists the pending
  items per project.
- Opening a project's edit dialog from the session sidebar (`ProjectEditDialog`)
  renders a lightweight identity modal (name, color, icon) reusing
  `ProjectIconPreview` and `ProjectAppearancePicker`, with a link to open the
  full Projects settings page.
- 切换项目时 `ProjectsPage` 保持挂载，前一个项目的异步保存可能在切换后才完成。`useProjectSetup` 的 `reload` 始终读取当前展示项目的最新引用，避免旧项目的保存完成回调把另一个项目的配置重新加载回当前页。

## Git identities

`git-identities/` owns `GitIdentitiesSection.tsx` and
`GitIdentityEditorDialog.tsx`. The section is the Development tab of the
General page, because a Git identity is global development environment
data rather than a page of its own. `useGitIdentitiesStore` loads profiles, the
global identity and the default profile id. Creating, editing, deleting and
setting the default profile each call the store and report success or failure
with a toast. The editor dialog handles name, email, signing key and the
profile fields the store accepts. `GitIdentityEditorDialog` 在开关之间保持挂载，每次打开时从 store 读取最新的身份快照并保存在局部状态中，既保证保存后重新打开能看到最新值，也避免编辑过程中后台 store 刷新冲掉用户输入。

## Remote instances

`remote-instances/` owns the Instances tab of the Remote access page for the
desktop shell. `RemoteInstancesPage` shows saved instances, their status,
forwards and logs, and imports candidates from the SSH config.
`useSshConfirmation` asks before a forward binds to all interfaces and before an
SSH or Pialo password is stored in settings.

## Agents

`agents/AgentsPage.tsx` 是“主机”组的一页，在 Behavior 之后。它列出 `Agent` 工具可以使用的角色，按内置和用户两组显示，点击整行或“新建”进入页内详情 `AgentDetail.tsx` 编辑。`AgentsWorkbench` 是全局页和项目“子智能体”标签共用的列表：全局页传 `directory={null}` 和 `scope="user"`，项目页传项目目录和 `scope="project"`。

- 全局页只管用户级角色，不跟随设置目录里的项目；项目角色在项目设置的“子智能体”标签里管理，入口是 `projects.capability.agents`。两边都通过 `agents.list` 读取，区别只在传不传 directory。
- 一张卡对应一个角色名。同名的高优先级文件覆盖内置角色时，内置卡显示覆盖文件的描述并标出“已被用户角色覆盖”或“已被项目角色覆盖”，不再单独列出被覆盖的内置行。项目页上，内置角色只在被项目文件覆盖时出现；用户角色不属于项目页，不显示。快照里的 `diagnostics` 作为“配置问题”显示在列表上方，因为一个无效文件会让同名的角色无法运行。
- 列表行与插件页保持同一单行扫视节奏：左侧是图标，名称和作用域/覆盖标签在第一行，描述（无描述时回退到相对路径）单行截断在第二行，右侧是工具数（如有）与 `>` 箭头。文件路径与“在文件夹中显示”按钮放在 `AgentDetail.tsx` 页头：有文件的角色点击按钮走运行时的 `files.revealPath` 打开所在文件夹，失败时提示；内置角色和浏览器访问服务时不显示该按钮。
- 页内详情 `AgentDetail.tsx` 编辑名称、描述、模型、思考强度、工具和提示词。页头标题旁收起磁盘保存与覆盖说明至单个 `SettingsInfoHint`，覆盖内置角色时以 `SettingsCardPill` 标出“覆盖内置”。详情页在有未保存修改时点击返回或取消会弹放弃确认；切换目录、主机或从设置搜索进入时自动退回列表。模型与思考强度在同一个 `ModelThinkingPicker` 里：触发按钮显示 `provider/model` 和当前档位，列表首项是“继承主会话”，其余来自 `model.list`；底部滑杆第一档是“继承主会话”，继承模型或目录未命中时列出全部 7 档（运行时由宿主钳位），选择具体推理模型时按 `WireModel.thinkingLevels` 展示，非推理模型只有 `off`，主动切换模型且新模型不支持当前强度时自动回退为继承并提示；编辑已有文件时不静默清空磁盘中已有的不匹配值，触发按钮照旧显示它，提示说明当前模型不支持。工具区第一项是“继承父聊天的工具”，选中时文件里不写 `tools`；取消后勾选允许的工具，一个也不勾就写入 `tools: []`。工具项在缩进内横向排成一行，放不下时折行。候选是 Pi 自带的 7 个工具（`roleTools.ts`），不含 `codemode`、MCP 工具和宿主自己注册的 `TodoWrite`：子智能体的会话不挂 todos 扩展，列出来勾了也调不到。只读角色由快照的 `readOnly` 字段标出，宿主按角色名决定；编辑器对它们只列出 read、grep、find、ls 和受只读命令校验限制的 bash，并在工具区下方说明原因。宿主不带这个字段时编辑器按普通角色列出全部工具。
- 文件里有候选清单之外的工具名时（MCP 工具、扩展工具），编辑器保留它们并在工具区下方列出，保存时原样写回。只读角色也一样：编辑器只把清单内的工具限制在五个只读项（bash 仅限只读命令），清单外的名字不动，因为宿主对只读角色也是这样处理的：直接调用的工具钉死在这五个之内，带只读标记的 MCP 工具按文件声明放行。
- `agents/agentSaveInput.ts` 把编辑器的草稿变成 `agents.save` 或 `agents.remove` 的请求。表单只收集用户输入，请求里带哪些字段由这个纯函数决定。
- 有文件的角色在详情页底部危险区删除，删除前弹确认框。文件覆盖了内置角色时，按钮改为“还原”：同样是删掉文件，但文案说明内置角色会重新生效。内置角色本身没有文件，第一次编辑时只有“保存”。删除走 `agents.remove`，带上读取时的版本；宿主发现文件已被外部修改时返回 `SESSION_CONFLICT`，详情页保持打开并显示原因。
- `agents.save` 和 `agents.remove` 之后，页面用宿主返回的快照替换列表。其余时候，列表只在手动刷新、重连和 `catalog.changed` 推送之后重新读取。
- 角色页不读取子智能体与子会话插件的开关。插件关闭时角色照常保存，重新开启后在聊天的下一回合使用。
- 手机端的全局角色页和项目设置页都在白名单里，两个入口都能到达，列表与页内详情自然随页面切换，不再叠加二层对话框。

定时任务编辑器也用 `ModelThinkingPicker` 选模型和思考级别；`provider/model` 不再是手输文本。

## Agents and commands

`commands/AgentSelector.tsx` is a plain text input for an agent name. Session
dialogs use it for scheduled tasks and todo sends. Command configuration lives
with the Pi host.

## Pialo settings pages

`pialo/` holds the Pialo-owned settings pages. `PialoSettingsPage`
dispatches the sidebar slug: `general`, `chat` and `remote-access` render pages
with tabs, while Appearance, Shortcuts and Voice are single pages.

- **General.** Tabs Regular, Development and Diagnostics. Regular holds the
desktop app, mobile app, passkey, interface, language and notification
controls. Development holds environment variables, files and editor,
terminal, the Git identity section and trusted app links. Diagnostics holds
the renderer diagnostics of a local desktop and is absent elsewhere, so the
page builds its tab list from what this runtime shows.
- **Chat and sessions.** Tabs Messages and input (`ChatSettings`) and Defaults
and cleanup (`DefaultsSettings`, `SessionRetentionSettings`,
`SessionContextSettings`).
- **Remote access.** Tabs Remote instances (`RemoteInstancesPage`) and External
  Tunnel (`DesktopNetworkSettings` on a local desktop, then `TunnelSettings`).
  The tunnel tab carries the beta badge.

`AboutSettings` and `AboutReleaseNotes` read the app version and release notes.
`PialoVisualSettings` and `ThemeAppearancePicker` own theme choices, and
`ThemeCatalogDialog` imports and previews themes. `LanguageSettings` holds the
interface language and lives on the General page.

`DefaultsSettings` 通过配置 store 和 Pi 宿主读写全局默认模型与思考级别，两者共用一个
`ModelThinkingPicker`：模型按提供商分组列出目录里的模型，首项是「无」；已保存的模型不在目录里时
触发按钮仍显示它，并在行下提示它已不可用。滑杆列出所选模型的档位，模型为「无」时列出 Pi 的 7 个
等级，第一档「跟随模型默认」写回 `thinkingLevel: null`。页面并导出
`SessionContextSettings`，后者渲染 `SessionCompactionSettings`：自动压缩开关和两个
token 输入框，失焦或回车时保存，读取失败时禁用控件并显示原因。

`SessionRetentionSettings` 只做自动归档：开关、天数和立即清理。过期会话只归档，
删除由用户在归档页多选执行；`session-retention.ts` 因此没有删除分支。

`ChatSettings` 的 Composer 区块用共享消息队列 store 提供追问行为（立即插话或排队）。
`GeneralWorkspaceSettings` 的终端区块把 `shellPath` 与 `npmCommand` 写在
终端 shell 选择下方，失焦保存，npm 参数经共享命令行解析器往返。

`lib/settings/pageTabs.ts` owns the tab titles, the anchors of each tab and the
tab an old page slug opens. `stores/settingsTabsStore.ts` holds the selected
tab of each page. `views/openSettingsTabFor.ts` applies the anchor's tab before
`SettingsView` opens a search result or a Settings jump, so the reveal finds
the anchor in the DOM. Settings search also matches a tab's localized title,
and an old bookmark such as `settings=sessions` opens the tab that absorbed
that page.

## Shared controls

`shared/` owns:

- `SettingsPageLayout`, `SettingsSidebarLayout`, `SettingsSection` and
  `SettingsCards` for page structure.
- `SettingsAutosave` for the Behavior page.
- `SettingsSortableVisibilityList` for ordered visibility settings.
- `SettingsProjectSelector` for project-scoped pages.
- `lib/settings/settingsDataCache.ts`（`useSettingsDataCache`）与 `lib/settings/SettingsDataCacheProvider.tsx`（`SettingsDataCacheProvider`）为整个设置会话提供按 `runtimeKey` 隔离的内存数据缓存；`SettingsView` 挂在最外层并随关闭回收，`ProjectSettingsPanel`、`GeneralSettingsPage`、`RemoteAccessPage` 通过 `inherit` 在独立挂载时自建实例。
- `SettingsColorField`, `SettingsInfoHint`, `SettingsInlineLink`,
  `SettingsNewBadge` and `SettingsSidebarItem`.
- `SettingsFieldRow`、`SettingsStackedField`、`SettingsCheckboxRow`、`SettingsRadioGroup` 和 `SettingsChipGroup` 是每个设置界面共用的行与选择控件，对话框也用它们。选项不是一个受控值时，用 `SettingsChipTrack` 和 `SettingsChip` 自己组合，它们是 `SettingsChipGroup` 的轨道和按钮。分段选择器实现在 `shared/SettingsChipGroup.tsx`，`SettingsSection.tsx` 保留原导出；新调用方直接导入前者，避免加载设置搜索和目录服务。
- `CapabilityDetail.tsx` 与 `hooks/useCapabilityDetail.ts` 为插件、智能体、技能、MCP 四个能力页提供统一的返回按钮、详情页头、未保存离开确认（`useCapabilityDetailLeave`）以及设置搜索复位通道（`resetCapabilityDetails` / `useCapabilityDetailReset`）。
- `EnvironmentVariablesEditor`, shared by host, general and desktop
  environment sections.
- `settingsScrollbarClearance.ts` for the content inset under the scrollbar.

## Invariants

- One page owns one save routine. A section that writes its own request reports
  through the page, so a failure raises one toast.
- Only `behavior/` uses `SettingsAutosave`. A new autosave page needs a reason
  stronger than convenience, because every write becomes immediate.
- A page that can target a project reads `useSettingsDirectory`. The session's
  live directory is not its source.
- A provider or MCP action reflects the host answer or push. The page does not
  keep an optimistic credential or connection state.
- 登录会话一旦到达 `completed`，面板不再等用户点「完成」：`ProvidersListTab` 立刻走关闭流程，清掉这次会话和它占用的选中项。已连接的服务商卡片只给 API 密钥和断开连接。
- A rejected project server stays visible and off. Approval is a separate
  action, and the fingerprint is sent with it.
- An empty read stays distinct from a failed read. A failed list keeps the
  previous rows and shows the error.
- A dialog that writes on confirm leaves nothing on disk when it is cancelled.
- A read for a previous Settings directory never replaces the current one.
  MCP, Skills, Plugins and project trust all drop late responses.
- Editing an MCP server starts from `mcp.getConfig` and keeps the keys the form
  does not own. Updates and deletes send the fingerprint.
- 角色编辑器的保存目标在打开时固定：范围、目录、`sourceName` 和 `expectedVersion` 都取自打开的那一刻。范围由所在页面决定，全局页是用户，项目页是项目；目录是项目页的项目目录，全局页没有目录。
- 角色页只显示与当前目录相符的快照。同一目录的刷新失败则保留原有的行并显示错误。
- 编辑器保存时按表单写入 `thinking`，并原样带回 `maxTurns`。回合上限表单不显示，宿主返回的定义里有什么就写回什么。`thinking` 的「继承主会话」是不写这个字段；从文件读到、而当前模型不支持的那一档不会被静默清空，只有用户主动切换模型时才回退为继承并说明原因。`tools` 由表单的勾选决定：继承时不写，否则写勾选结果加上文件里清单之外的工具名。
- 编辑器的模型和思考强度各有自己的“继承主会话”：模型继承时不写 `model`，思考强度继承时不写 `thinking`。模型继承而思考强度显式写入是合法的，宿主按实际选中的模型就近适配。
- 保存遇到 `SESSION_CONFLICT` 时，编辑器保持打开并保留草稿，重新读取的列表和只读的“磁盘上的版本”显示服务端内容。页面不提供覆盖磁盘的操作。
- 冲突文案按保存请求是否带版本号区分：带版本号是“磁盘上被修改”，不带的只能是“同名角色已存在”。两种都附上宿主返回的原始消息，因为宿主对这两种情况都用 `SESSION_CONFLICT`。新建冲突时按名称与范围在快照里找“磁盘上的版本”。
- 模型目录还在读取时不显示“模型不在目录中”，否则每次打开都会先闪一条并不成立的警告。
- A package toggle reloads the directory catalog. The direct response is only
  used when no project is selected.
- 设置页外壳的滚动区（主内容、设置侧栏和设置导航）都打开 `useScrollShadow`，表面色取它背后的实色：主内容和 `background` 变体传 `var(--background)`，`sidebar` 变体传 `var(--sidebar)`。`.tr-tile`、`.tr-tile-inset` 这种叠在实色上的混合表面不套背景色彩带，交给遮罩。漏掉开关或传错颜色，滚动边缘就是硬切或一条色差。
- 无页头的设置页把保存状态放在滚动容器之外。色带位于滚动容器之上，粘在里面的状态会被顶部渐隐涂掉。
- 标签页与设置导航切换复用 `SettingsDataCacheProvider` 中的会话缓存：命中时首帧直接渲染缓存数据并在后台静默刷新，失败时保留已有快照并报错，不写入空缓存；密码草稿与隧道 token 等敏感字段不进缓存；运行时端点切换自动清空缓存。

## Testing

Run the section suites with:

```sh
bun test packages/ui/src/components/sections
```

`mcp/__tests__/McpSettingsPage.test.tsx` covers the server list, filters, raw
config editing, fingerprints, deletion and MCP login pushes.
`skills/__tests__/SkillsPage.test.tsx` covers scope groups, search, trust links
and stale directories. `plugins/__tests__/PluginsPage.test.tsx` covers package
groups, linked extensions, install, removal and the catalog reload after a
toggle. `agents/AgentsPage.test.tsx` covers the role groups, the merged card
of an overridden built-in, the reveal of a role file and the missing reveal on
a built-in role, the save request with tools, the project sub-view,
restore and delete with their confirmations, the draft kept after a conflict,
and the reload on `catalog.changed`. `agents/agentSaveInput.test.ts` covers
how a draft becomes a save or remove request, and the two helpers that decide
which thinking levels a model offers and when a switch resets the level. The
model and thinking dropdowns are base-ui Selects, which happy-dom cannot open,
so picking one there is verified in the running app; the page suite asserts the
values they show, the reset notice and the request the form builds. `projects/ProjectTrustSection.test.tsx` covers trust writes, alias
acknowledgements, team command trust, and stale responses. `projects/ProjectGeneralTab.test.tsx`
covers the grouped model picker and global fallback providers.
`behavior/BehaviorPage.test.tsx` covers the autosave contract and the conflict
answer. `shared/SettingsAutosave.test.tsx` covers serialization, follow-up
writes and failure reporting. Project identity tests live beside
`useProjectIdentityForm` and `useProjectIdentityAutoSave`.
`shared/SettingsScrollFade.test.tsx` 覆盖设置页与设置侧栏的渐隐带和它的表面色。

## Decisions

### 为什么设置页用色带渐隐而不是遮罩

`ScrollShadow` 在不透明表面上画两条同色渐隐带，只有背后是玻璃的滚动区才用 `mask-image`。设置页外壳的滚动区背后都是实色（`bg-background` 或 `bg-sidebar`），所以传 `scrollShadowSurface` 走色带。用遮罩会把滚动区自己的背景一起渐隐，并且只要它在屏幕上就占一张和滚动区等大的 GPU 纹理。色带的颜色必须和面板背景一致，否则边缘会露出一条色差。`SettingsSidebarLayout` 早先自己画过两条 4px 和 6px 的渐变条，高度和出现时机都和其他滚动区不同，现在由同一个开关负责。

### 为什么无页头的保存状态在滚动容器外面

色带作为滚动容器的兄弟节点画在最上层，`isolation: isolate` 让它里面的 sticky 元素（包括保存中、保存失败提示）跟着内容一起渐隐。失败提示是用户唯一能看到的保存失败信号，被顶部色带抹掉就漏了。所以无页头时 `SettingsPageLayout` 把状态放进滚动容器外的浮层，位置和滚动前一致，滚动时不再移动。有页头的页面状态本来就在页头里，随内容滚走，不受影响。

### 密码和局域网设置的位置

外部隧道标签页集中提供桌面主机的网络访问设置。密码和局域网设置仅在本机桌面实例显示，设备配对入口也跳到这里。它们和通用页的 Linux 标题栏设置各自保存后重启。合并后这组设置在远程访问页的外部隧道标签上，同页的第一个标签是远程实例。

### 为什么隧道列表在首次加载失败后隐藏而不是显示为空

服务端把设置写入里的 `managedRemoteTunnelPresets` 视为完整集合，未列出的已保存隧道和令牌会被删除。因此只有新增、删除、切换选中已保存隧道或启动受管远程隧道时才提交该列表，切换隧道类型不再附带它。首次读取隧道状态成功前，页面隐藏已保存隧道列表，并在用户切换类型后重新尝试加载；重读完成前禁用“启动隧道”按钮，避免延迟返回的旧状态覆盖新建的隧道，同时在页内保存过的类型会保持选中。若失败后渲染空列表，用户点击新建会以单条列表覆盖磁盘上原本未读到的隧道。

### 为什么外观页只剩主题、字体和间距

聊天字号跟随界面字号，时间格式和每周起始日跟随地区，运行中会话的动画跟随系统的减少动态效果设置，
PWA 安装选项只在浏览器里出现。无框的 Windows 和 Linux 窗口控件固定在右侧、经典样式。字体区保留界面字体、
代码字体、界面字号、代码字号、界面字重和间距密度：终端和编辑器原来各有一个字号，现在共用代码字号，
读到的旧值（任一字号）在用户选新值之前当作合并值。界面字重改为 200–800 的数值输入，间距密度按用户要求保留。
语言在后来的合并里移到通用页，因为它属于应用层面的设置，和通知、桌面应用放在同一页后，外观页只剩看得见的外观。

### 为什么通用页的面板区只剩会话标签页

按项目分标签页、面板动画和始终显示滚动条都固定为默认值：标签页全局共享，面板动画跟随系统的减少动态
效果设置，滚动条在指针离开后隐藏。Dock 角标固定开启，终端快捷键栏只在触摸设备上显示。登录 Shell、
Shell 退出关闭标签页和项目操作打开终端按用户要求保留。

### 为什么文件偏好回到文件区

显示点文件在文件树工具栏切换，和显示被忽略文件并排。文件移动总是先确认，查看器自己记住每个文件的
预览或源码选择。受信任的应用链接没有记录时整块隐藏，设置搜索也不列出它。

### 为什么 Git 偏好不放在设置页

更改视图在更改列表的分组标题上切换，被 git 忽略的文件在文件树工具栏切换。用户看着列表就能改列表，Git 设置页只剩身份管理。

### 为什么自动清理只归档

过期删除会连带子会话，而且没有撤销。归档可逆，删除留给归档页的多选操作，用户在那里能看到完整列表再决定。

### 为什么压缩的两个 token 字段不用步进器

「预留空间」和「保留最近上下文」允许 0 到 2000000。五位以上的数值在 `NumberInput` 固定的 `w-10` 文本区里只显示前三位，移动端更是只能按 1024 一格一格加减，设成两万要点二十次。这两个字段改用标准 `Input`（`w-36`、`inputMode="numeric"`、等宽数字），失焦或回车时校验并保存；空值和非数字恢复上次有效值，超过上限按 2000000 保存，值没变不发请求。用户知道确切数值时，步进按钮只是噪声。

输入框只在编辑期间持有草稿，提交后重新显示已保存的值：保存失败时显示的就是旧值，用户能看出没存上并再改一次。Esc 只在有未提交草稿时拦下并阻止事件传到设置弹窗，否则撤销草稿会顺带关掉整个设置窗；没有草稿时 Esc 照常关闭。输入法组合态的 Enter 不触发提交，否则确认候选词会把半截数字存下去。

### 为什么删除前总是确认

删除会话、从归档区删除和删除文件夹都先打开确认对话框，没有“不再询问”的开关。行内快速删除按钮是显式的永久删除动作，保持直接执行。

### 为什么技能行不显示文件路径

技能目录一长，每行的描述和路径各占一行，加上开关行，一屏只看得到三个技能。列表只保留名字、状态和一行截断的描述；分组头已经写出目录，完整路径放在编辑对话框里，需要确认文件时点开就有。

### 为什么项目信任统一放在「项目 -> 常规」

项目信任覆盖 `.pi`/`.agents` 目录下的扩展、技能、提示词、角色和 MCP 服务器，也包括第三方别名技能和 `.pialo/project.json` 中的团队命令。过去这三类信任分别散落在全局能力提示、独立“信任”标签和团队共享卡片中，用户既要记住不同目录的作用，又容易忽略待确认项。将三项信任收拢到“常规”标签末尾的同一个“项目信任”区块后，项目级安全授权只有一处权威入口，各能力视图和聊天横幅都直接跳转到这里。

### 为什么项目级插件放在「项目 -> 能力」而不是全局插件页

技能、MCP 和角色早已在项目设置中按项目作用域管理，唯独项目级插件与本地项目扩展还混在全局“插件”页的“项目”筛选里。拆分后，全局“插件”页只负责内置插件与用户级插件，项目设置新增独立的“插件”一级标签（随后与技能、MCP、子智能体一同从“能力”层提升至一级），专门管理当前项目安装的包与本地扩展，模型切换项目时作用域边界也更清晰。

### 为什么项目操作、工作树初始化与计划目录收拢进「常规」标签

清理命令下线后，原“工作流”标签只剩操作、初始化命令和计划目录覆盖三小块（非 Git 目录只有两块），而“常规”标签也只有项目模型与项目信任。把计划目录覆盖并入“新聊天的默认设置”，操作与工作树初始化直接放在“常规”标签的“项目信任”上方后，项目设置收敛为“常规”和“能力”两个标签，常见项目配置在一页即可完成；非 Git 目录仍隐藏工作树区块。

### 为什么侧边栏的编辑项目弹窗只保留身份信息

从会话侧边栏打开编辑项目弹窗时，用户通常只想快速修改名称、图标或颜色；在窄弹窗里嵌套完整的 4 标签设置面板不仅与“项目”设置页重复，还容易误改默认模型或命令设置。精简为纯身份弹窗后保留原有默认值字段并在底部提供“完整项目设置”跳转链接，需要进一步配置时直接打开项目设置页。

### 为什么已安装包和扩展共用插件页

包是用户安装的东西，扩展是它生效的方式。拆开以后，包那一行说不清它带来哪些工具，扩展那一行找不到来源。页面按 `packageSource` 和作用域把两者连起来，没有时按 `installedPath` 匹配，并把内置插件放在上方的独立分组里。启用状态交给每行的开关，不再拆成两个分组。

### 为什么每个插件有独立的详情页

列表要能一次扫完八个内置插件和已安装项，所以行里只留来源、数量和一个开关。设置、工具清单、更新和移除都会把一个行撑高数倍，也会让“点哪里只是切换、点哪里会进详情”变得难以预料。详情页也让更新、移除和每项设置各归其位。代价是更新和移除多了一次点击，换来列表始终是一张可扫视的表。

### 为什么 Visualize 的离线开关在详情页而不是列表行

离线开关曾内嵌在 Visualize 行里，理由是少一次点击。但列表里其余内置插件的设置都收在详情页，唯独这一行多出一个嵌套控件，把行高撑得和其他行不齐，且详情页里还会再渲染一次同一个开关。现在列表每行只留一个主开关，Visualize 的设置统一放在详情页。

### 为什么四个能力设置页统一用页内详情而不是二层弹窗

设置本身已经运行在浮层窗口里。过去插件页点行进页内详情，MCP 点行原地展开而编辑另开弹窗，技能与智能体则要点行尾按钮在设置窗口上再叠一层长正文编辑弹窗，四个共用同一卡片样式的能力页表现各不相同。统一后，四个页面的列表行都保持单行可扫视，点击整行并凭右侧 `>` 箭头进入页内详情，承接长正文、测试、日志与完整配置；只有轻量向导（安装插件、导入技能、添加 MCP 预设与批量 JSON、登录、删除与放弃确认）留在弹窗里。编辑型详情页保留显式保存按钮，并在未保存离开时弹确认，避免把未写完的配置自动落盘。

### Why the catalog-driven built-in switches are disabled while the entry is missing

Subagents, subsessions and tool search read their on-state from the catalog.
Before the first `packages.list` answer, after it fails, or on an older host
that omits the entry, there is nothing to show. Rendering the switch as on would
promise a state the page does not know, and rendering it as off invites a toggle
that re-sends the saved target. The switch waits for the entry instead, and the
other six plugins stay usable because they read their own stores.

### Why Code Mode reads its own store instead of the catalog

Code Mode lives in `~/.pi/agent/settings.json`, the file Pi itself reads, so it
is the one built-in plugin that `pi-trust.json` does not own. The detail view binds to
`usePiSettingsStore`, loads once on mount through `usePiSettingsLoad`, and shows
the store's error text verbatim, so a corrupt settings file or a failed save is
visible where the user just clicked.

### Why setPackageEnabled re-fetches the directory catalog

`packages.setEnabled` resolves its list without the current directory. Its
response contains user packages and an empty extension list, so applying it
directly clears project packages and loaded extensions from the page. After the
toggle, the page calls `listPackages(directory)` and applies that snapshot. When
no project is selected, the response is already the full list and is used
directly.

### Why the role editor edits thinking, tools and the model but leaves the turn limit out of the form

思考强度已经进入表单，因为候选项来自目录：`model.list` 每个模型都带 `thinkingLevels`（宿主用 `getSupportedThinkingLevels` 算好，非推理模型是 `['off']`），界面照着列就够了，不需要自己的校验表。模型继承时没有具体模型的档位可依据，就列出全部 7 档，让宿主在真正选中模型时就近适配；这比在设置页复刻一套钳位规则更省，也和聊天区的档位一致。

回合上限仍留在表单外：它只约束子智能体，没有可枚举的候选，宿主要从文件里读。编辑器把它的值原样写回，所以经设置页保存不会丢掉这一项。

工具的理由是候选清单固定：内置工具只有几个，一个角色能用什么，是用户在设置页最想改的事。候选清单只收宿主自带的工具，不收 `codemode` 和 MCP 工具：MCP 工具跟着父会话的快照走，子智能体起不了父会话没有的 server，按工具名勾选没有意义。文件里写在清单之外的工具名原样保留，所以在文件里手写的 `mcp__*` 不会因为一次保存而丢失。

### Why an override folds into the built-in card

被覆盖的内置角色和覆盖它的文件是同一个角色名的两份定义。分两张卡显示，用户看到的是“内置 reviewer 已被覆盖”和一张用户 reviewer，要自己把两行对上。合成一张卡，卡上写的是覆盖文件的内容和路径，并说明它覆盖了内置角色，编辑打开的就是覆盖文件，还原就是删掉它。

### Why the role card reveals an absolute path from the snapshot

`file` 是给人看的相对路径（`agents/reviewer.md`、`.agents/agents/auditor.md`），界面无法从它推出磁盘位置：用户级目录来自宿主的 agentDir，可以被环境变量改掉；项目级还有 `.pi/agents` 和 `.agents/agents` 两个根。所以 `agents.list` 的快照额外带 `path`，只有文件角色有值，内置角色是 `null`，因为内置提示词写在宿主代码里，磁盘上没有对应文件。替代做法是让界面自己拼路径，但那要把 agentDir 和环境变量覆盖一并抄进前端。

### Why a role conflict shows the saved version instead of offering an overwrite

宿主在版本冲突时只返回错误码和消息，不带磁盘上的内容。 Behavior 页遇到同样的问题时也是保留草稿、让用户重新打开页面。一个“覆盖”按钮会丢掉磁盘上的外部修改，而用户在两个版本都在屏幕上时可以自己合并：复制需要的内容，重新打开角色，再编辑已保存的版本。

### Why the host pages are rendered from a map

`settingsHostPages.ts` 让页面 slug 对应组件的关系成为一张表，`SettingsView` 只在表里查一次。其它组的页面在渲染前各有自己的准备步骤，所以还留在原来的分支里。

### Why the global skill switch stays on the global page and out of the project tab

用户和内置技能的生效值是 `globalEnabled && (projectOverride ?? true)`。全局开关写的是 `pi-trust.json` 顶层的 `globalDisabledSkills`，影响所有项目。项目页只回答“这个项目要不要覆盖全局值”，所以用户和内置技能的行只放项目开关和恢复继承。在项目页放一个全局开关，用户在项目上下文里的一次点击会改到其他所有项目，行里两个同样粗细的开关也分不清该拨哪个。全局关闭时行内显示“已在全局关闭”并提供到全局技能页的入口，MCP 行是同样的做法。

### 为什么 MCP 服务器用单列卡片而不是表格

原来的表格横向排四个值：名称、命令、已批准工具数、开关。实际数据里只有名称和命令有内容，工具数在服务器连上之前一直是破折号，白占一列。名称格里还塞着状态词，面板一窄就折行，四行的行高对不齐。命令是最长的值，在固定列宽里被截成一段看不出是哪个包的哈希路径。

改成单列 tile 后每行两行文字：标题行放名称、状态和工具数，第二行横跨整行放命令；传输方式用图标表示（终端或链接），不再占一列文字。这与模型提供商、插件页的行形态一致。表格留给那些多个值都短到能竖着对比的列表。

### Why notifications, Git identities and diagnostics live on the General page

After the earlier cleanup each of those pages was one short block, and three
sidebar entries for them crowded a sidebar that already runs past a screen.
They belong to the same subject as the page that absorbed them: the app's own
behavior, a machine-level development setting and what a user troubleshoots on
this device. The three tabs keep the page from turning into one long list. The
Development and Diagnostics tabs carry the rows, so a search result or a
Settings link opens the tab that renders its anchor.

### 为什么默认模型、权限、消息调度和压缩迁到行为页，聊天与会话改为单页

此前行为页只剩全局 `AGENTS.md` 一个输入框，而决定智能体怎么执行的默认模型、思考级别、权限模式、上下文压缩和运行中消息调度散在聊天与会话页。把这组智能体执行规则统一收进“行为”页后，单页按短区块在上、长文本框在下的顺序排布；聊天与会话页只剩消息展示、输入习惯和会话自动归档三个区块，不再需要为了自动归档单开第二个标签页，直接合并为单页。

### Why Remote instances and External tunnel share the Remote access page

They answer one question: how another device reaches this instance. Pairing a
phone needs LAN access from the tunnel tab, and a remote instance is another
way to reach the same thing. Tabs rather than one list because each half is
long and works on its own; the tunnel tab keeps the beta badge, since remote
instances are not beta.

### 为什么 5 个以内的短选项用分段按钮

同一个选择在一页是下拉、在另一页是分段按钮，用户要重新认一遍控件。规范是：2 到 5 个短标签的互斥选项用 `SettingsChipGroup`，6 个及以上或来自数据的列表用 `Select`，标签是长句时用 `SettingsRadioGroup`。

上限取 5，因为朗读服务商已经有 5 个分段的先例，而会话有效期的 6 个选项横排就开始换行。lint 规则 `pialo/no-short-enum-select` 拦住设置界面上写死的短选项 `Select`，从数据生成的列表它不判断。

项目动作的适用平台可以多选，「全部」代表空列表，不是一个受控值。它用 `SettingsChipTrack` 和 `SettingsChip` 组合，外观和 `SettingsChipGroup` 一致。

### 为什么列表筛选用无凹槽的 `CapabilityFilterPills`

Providers、MCP、插件、技能和子智能体页的列表筛选改用 `CapabilityWorkbench.tsx` 导出的 `CapabilityFilterPills`，不再复用带 `tr-recessed` 灰槽的 `SettingsChipGroup`。顶层页面切换和项目能力页的 `SortableTabsStrip` 只在选中项下画一块 `interactive.selection` 浅灰底，下方筛选再用凹槽控件会让两层导航在视觉上打架。

同步调整的还有工具栏结构：Providers 页把刷新和添加自定义按钮提到顶栏与 Tab 同行，下方留起端搜索、末端筛选；`CapabilityToolbar` 把搜索框和末端操作合在首行、筛选组放在次行，无筛选时（如项目插件页）自动收成一行，避免 600px 弹窗宽度内频繁折行，同时工具栏通过 `mb-6` 与下方首个 `SettingsSection` 保持稳定间距。

### 为什么登录完成后自动收起面板，已连接的服务商不再显示「连接」

`completed` 是登录会话的终态：授权已经在浏览器里做完，宿主的 `provider.changed` 推送已经把卡片移进已连接组，面板上再没有用户要做的动作。留着它只让一串已经作废的授权地址继续占住屏幕，还要用户点一下才收。所以 `ProvidersListTab` 收到 `completed` 就直接走关闭流程，和点「完成」是同一条路径。失败和取消仍然等人手动关，那时用户要读错误信息。

已连接的卡片不显示「连接」，因为它原来的渲染条件只问这个服务商支不支持 OAuth，跟有没有连上无关，于是已连接、已登录的行上一直挂着一个「连接」。点它等于重新发起一次 OAuth，旧凭据要等新授权成功才被覆盖。换账号的入口因此变成先断开再连：断开是明确的动作，用户知道自己在丢什么。

### 为什么模型配置放进提供商卡片

模型只对它所属的提供商有意义：看到 DeepSeek 下面有几个模型，才能判断要不要给某个模型改上下文上限。分成两个标签页时，用户在「提供商」里连接，再跳到「模型」里找同一个名字，两页之间没有对应关系。合并后一张卡片同时回答「连上了吗」和「它有哪些模型」，模型数徽章让折叠态也能看出规模。

卡片默认折叠，是因为已连接的提供商可能有十几个，全部展开时一屏只放得下两三个，找提供商反而更慢。页面搜索会打开命中模型所在的卡片，用户按模型名搜索时不需要先展开。超过 6 个模型时才给内联筛选框，少于这个数的列表本来就能一眼看完。

### 为什么设置页不再编辑服务端回退模型

`compat.allowedFallbackModels` 只被 Anthropic Messages API 的服务端拒绝回退使用，Pi 会把它写进请求的 `fallbacks` 字段并附带本地费用元数据；其它协议读到这个字段不会有任何行为。设置页原来给每个模型都摆一个自由文本输入框，既没有说明，也允许填入对其他提供商无效的值，用户看到的是一个不知道填什么的空格。

需要这条设置的人本来就在手写 `models.json`，所以界面移除该输入，`model.setServerFallback` RPC、`listFallbacks` 与 `models.json` 的读写保留，扩展和脚本仍可调用。界面上的「额度用尽后换模型」由行为页的默认模型和提供商的账号切换负责，与这里无关。

### 为什么设置页标签切换用会话级数据缓存，而不是 KeepAlive 或模块单例

设置页有多个标签共享同一套 `SettingsPageLayout` 容器。若改用 `<KeepAlive>`（`React.Activity`）让多个标签 DOM 共存，会破坏 `[&>section:first-of-type]:pt-0` 首节间距规则和 `SettingsView` 的 `[data-settings-item]` 搜索锚点定位，且切回隐藏标签时仍会重新执行所有 `useEffect`。若改用模块级全局 `Map` 单例，关闭设置后数据会长期驻留内存，还会让独立挂载的单元测试互相污染。

把缓存放在 `SettingsDataCacheProvider` 上，由 `SettingsView` 持有生命周期并按 `runtimeKey` 隔离与清空，同时让 `ProjectSettingsPanel`、`GeneralSettingsPage`、`RemoteAccessPage` 用 `inherit` 兜底独立挂载场景，既消除了标签和导航切换时的空白、加载态与高度跳动，也保留了后台静默刷新与测试隔离。

### 为什么设置页交互打磨保留扁平层级，只借用等形骨架、行内确认与就地反馈

- `SettingsPageLayout` 将正文和悬浮保存状态条统一收窄至 `max-w-[780px]`，缩短 `SettingsFieldRow` 标签与右侧控件的视线跨度，同时不引入分组外框卡片和常驻副标题。
- `SettingsSkeletonBlock` 复用 `Skeleton` 与 `useWaitingBlink(true)`，遵守单时钟动画约束，首次加载时保留标题和行结构，只占位异步值槽位。
- `SettingsInlineConfirm` 用于高危操作的行内展开二次确认（当前用于 `PasskeySettings` 的退出所有设备和 `McpServerDetail` 的删除服务器），默认聚焦取消按钮并支持 `Escape` 收起，避免居中弹窗打断上下文。
- `ProviderModelsSection` 将重复的 `Max context` 标签收到列头，并在输入非法或保存失败时保留可见错误并回滚为已保存值，避免静默重置；`AgentsMdEditor` 提供高度展开切换与等宽字符/估算 token 计数；`NotificationSettings` 在主开关关闭时保持完成与提问选项可见并置灰禁用，同时说明恢复路径；`PermissionDefaultModeField` 在 `ask` / `auto` 两档下方展示对应的执行规则预览。
- `McpServerForm` 在编辑模式下仅于表单或 JSON 有未保存改动时展示底部保存/放弃栏，避免干净态常驻无效提交按钮；`McpSettingsPage` 在 `needs-auth` 行下方紧贴命令行显示授权提示。
