# Settings sections

Most Settings pages have their own directory. `shared/` holds the page chrome
and controls every page is built from. Page implementations render inside
`SettingsPageLayout` and use `SettingsSection` for grouped rows.

`shared/CapabilityWorkbench.tsx` owns the browse toolbar, the group header, and
`CapabilityTable`, a run of same-shaped entities read down aligned columns. A
column layout earns its place when two or more values per entity are worth
comparing across the run; a single value worth a glance stays a card grid.

`lib/settings/metadata.ts` owns page slugs, sidebar groups, keywords and
runtime availability. `providers`, `behavior`, `agents`, `skills.installed`,
`mcp` and `plugins` are in the `host` group. The group drives the Settings
sidebar order and search. `views/settingsHostPages.ts` maps each `host` page
slug to the component `SettingsView` renders; the other groups keep their
branches in `SettingsView.tsx`.

## Behavior 与 AGENTS.md 自动保存

`behavior/` 聚合智能体的默认执行行为，单页依次展示新会话默认（模型、思考级别、权限模式）、运行中消息调度（插话/排队及多条投递方式）、上下文自动压缩和全局 `AGENTS.md`。

`behavior/AgentsMdEditor.tsx` 是唯一使用 `shared/SettingsAutosave.tsx` 的组件，同时服务于全局“行为”页和“项目 > 能力 > 指令”视图：

- 通过 `/api/behavior/agents-md` 读写磁盘文件（传 `directory` 时读写项目根目录，未传时读写全局 agentDir）。写入携带 `{ content, expectedContent }`，磁盘被外部修改时返回 409 并保留草稿不覆盖。
- 仅全局模式同步写入 `updateDesktopSettings({ globalBehaviorPrompt })`；项目模式不写全局镜像。
- 文本框失焦时通过容器 `onBlurCapture` 触发串行保存，并同步上报 `reportSettingsSaveState`。窗口重新获得焦点或回到可见时，若没有未保存草稿，则自动重载磁盘内容。
- 在本机桌面端（`isDesktopLocalOriginActive()`）且文件已存在时，提供“打开文件”按钮调用系统默认编辑器；Web 与移动端仅展示路径。

页面上其他控件不走 `useAutosave`，改变时直接调用对应 store 或宿主 RPC。

## Providers

`providers/ProvidersPage.tsx` splits provider settings into two tabs through `useSettingsTabsStore` and `pageTabs.ts`:

1. **Providers (`ProvidersListTab.tsx`, `ProviderModelsSection.tsx`, `CustomEndpointDialog.tsx`).** `useProviderAuth` reads `providerStatus` and subscribes to `provider.changed` and `provider.login`. Built-in providers and custom endpoints share one Connected group so `custom-*` entries never appear twice; remaining built-in providers sort popular entries first in a two-column grid with search and status filters. Every connected provider and custom endpoint is one tile that starts collapsed and carries a model-count chip. Expanding it renders `ProviderModelsSection`: the provider's models from `usePiModelsCatalog`, a max-context field per model, and an inline model filter once a provider has seven or more models. The max-context input is a controlled draft synchronized to `catalog.context`, so an override that arrives asynchronously replaces what the field shows; a write the host rejects puts the last saved value back. A page search that matches a model name or id opens the tile holding that model and the tile can then be closed by hand, which writes an explicit open-or-closed choice per tile. A tile without models has no disclosure. `CustomEndpointDialog` owns creating and editing custom endpoints in a dialog with structured model rows (ID, optional display name, image-input toggle), manual model entry, and on-demand `/models` discovery with selectable import. Saving always sends the explicit `models` array so clearing all models persists.
2. **Host and transport (`ProviderHostTab.tsx`, `PiHostSettingsFields.tsx`).** Holds Pi transport (`auto`, `sse`, `websocket`, `websocket-cached`), request retry settings, prompt cache warming (`off`, `streaming`, `idle`), and host environment variables with the effective agent directory and restart badge.

`shared/ProviderLoginDialog.tsx` renders a host-pushed login. It distinguishes API key logins from OAuth copy, submits on Enter, allows blank submissions for optional `text` prompts (such as GitHub Enterprise domain or AWS credential-chain confirmation), shows the authorization URL and device code when present, and keeps a single input when both a host prompt and an MCP redirect exist. `useProviderAuth` clears stale login state when starting a new flow and preserves a pushed prompt if the `provider.loginStart` response settles after the push.

## MCP

`mcp/McpSettingsPage.tsx` is a page in the `host` group with no project
context: it reads `mcp.status` without a directory, so it lists user servers
and offers the user-level actions. `McpWorkbench` holds the list, editor and
login flow, and the project capability tab renders the same workbench with
the project directory. The workbench subscribes to `mcp.status` pushes only
for its own directory, reloads on `catalog.changed` for the global scope or
its own directory, and reloads on reconnect. Rows group under User
(`~/.pi/agent/mcp.json`) and Project (`<directory>/.agents/mcp.json`). A project
entry that still lives in the legacy `<directory>/.pi/mcp.json` shows its own
file in the row detail, and editing it moves the entry into `.agents`.

Each group is a `CapabilityTable`: name with a state dot, the command or URL the
entry starts, the approved tool count, and the switch. The command stays visible
because it is what tells two servers apart and what a person checks before
toggling one; transport, exposure, the config path, approved tool names and the
test result sit under the row that its name button expands. The group header
already carries the config path, so a row does not repeat it.

The states are `connected`, `connecting`, `needs-auth`, `disabled` and `failed`.
Only a state other than `connected` adds its label beside the dot. A row shows a
warning when an env or header value is a command, and the per-file `configErrors`
appear above the list. A row whose
server is off in the global scope says so and disables its switch; the row
offers the global MCP page. A host snapshot without `globalEnabled` shows the
host-version note and keeps project switches disabled.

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

`skills/SkillsPage.tsx` is a page in the `host` group with two tabs: skills and
prompt templates. It has no project context, so it lists user and built-in
skills, creates and imports at the user level, and leaves project switches to
the project capability tab. `SkillsWorkbench` holds the shared list, editor,
import panel and prompt templates; the project capability tab renders it with
the project directory and without its own tab strip.

The skills tab uses `skills.listManaged` and groups entries as Built-in, User
(`~/.pi/agent/skills`), Project (`<directory>/.pi/skills`) and Alias
(`.claude`, `.github`, `.gemini`). Each row starts with a 32×32 source mark
(GitHub import, built-in, package, or local file), then the name with one
status pill, a two-line description, and a muted metadata line that carries
the GitHub origin and the secondary chips (`manualOnly`, `readOnly`,
`packageSource`). The file path appears in the editor dialog, and the group
header already names the folder. A pane narrower than 24rem (the project's
three-column settings layout) stacks the switches under the text instead of
pushing the name out. User and built-in entries have a global switch on
the global page only; the project capability tab gives them a project switch
plus Inherit global. A project switch is disabled while the global id is off,
and the row shows Disabled globally with a link to the global Skills page.
Project and alias entries have a project switch. Package entries show their
package source and follow the package switch, so they have no row switch.
Read-only entries open the editor in preview mode.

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

The prompt templates tab uses `prompts.list`, `prompts.read`, `prompts.save`
and `prompts.remove` against `~/.pi/agent/prompts` and
`<directory>/.pi/prompts`. Package templates are read-only. Search entries
`skills.create`, `prompts.list` and `prompts.create` open
`skills.installed`; `useSkillsTab` switches to the prompts tab before
`SettingsView` reveals the anchor.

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

`plugins/PluginsPage.tsx` exports `PluginsWorkbench` and renders `PluginsPage` in the `host` group for global built-in and user plugins (`directory={null}`, `scope="user"`). Project-installed plugins and local project extensions live in `ProjectCapabilityTab` (`scope="project"`), matching Skills, MCP, Prompts, and Roles.
`BuiltinPluginsSection.tsx` renders the user-facing built-in plugins;
`InstalledPluginsSection.tsx` renders installed packages and standalone local
plugin files. `builtinPlugins.ts` and `installedPlugins.ts` hold the plugin
table, the search matching and the grouping, so both stay testable without a
component.

- `packages.list` fills both sections. Install, update, remove and enable
  map to `packages.install`, `packages.update`, `packages.remove` and
  `packages.setEnabled`. A local plugin's switch stores `extension:<path>`
  through `packages.setResourceEnabled`, scoped by where the file lives.
- Every built-in plugin has one switch, routed to the store that owns it.
  `builtin:subagents`, `builtin:subsessions` and `builtin:tool-search` go
  through `packages.setResourceEnabled`; Code Mode goes through
  `usePiSettingsStore.update`, which writes `~/.pi/agent/settings.json`; the
  Pialo tool switches write `useUIStore` and autosave. The three
  catalog-driven switches are disabled while their catalog entry is missing.
  Built-in cards render in a two-column `@2xl` grid with a leading icon tile
  and show status pills only for non-steady states (`saving`, `applying`,
  `failed`, `loading`), leaving steady on/off state to the switch itself.
  Each card's title row carries the plugin's origin: Code Mode and tool search
  are Pi SDK built-ins, the other six are extensions this host registers, and
  the static table in `builtinPlugins.ts` holds that split because the wire
  catalog does not report which side shipped a `builtin:` entry.
  Single-tool built-in cards display the tool identifier inline, while
  multi-tool cards keep the tool list collapsed behind a count toggle so the
  grid stays compact.
- A plugin's own setting lives inside its card. Subsessions embeds
  `subsessionNewTaskPrompt` in the card footer and disables it while the plugin
  is off; subagents link to the Roles page from the card footer. Code Mode
  shows the store's error and a retry while its settings are unreadable, and
  never blocks the other cards.
- Packages group as Enabled and Disabled together with local plugins. A
  package claims the extensions whose `packageSource` and scope match it, so
  one package installed twice never claims the other scope's files; without
  `packageSource` it falls back to an `installedPath` prefix match. Claimed
  extensions add their tool and command counts to the package card and do not
  appear again as local plugins. A local file the Pi settings exclude is
  listed as read-only.
- On the global page, the scope filter counts built-in and user plugins; `all` is
  their sum. On the project Capability tab, only `project`-scoped packages,
  local extensions, failures, and updates appear. Search matches the active
  sections and leaves only the hits.
- Install failures from the catalog's `installFailures` and extension load
  errors appear in an attention section above the two sections.
- 子智能体与子会话使用全局插件开关。无项目时仍可查看和切换。目录分别提供已保存的目标和宿主应用状态。插件页在 `catalog.changed` 或重连后重新读取目录。重载失败时，重试会重新提交已保存的目标。
- The update bar runs `packages.checkUpdates`, lists available updates and
  runs `packages.update`; `plugins.updates` is the search anchor.
- `setPackageEnabled` is followed by `listPackages(directory)`. The server's
  own response is resolved without the current directory and can drop project
  packages and extensions, so the workbench replaces it with the authoritative
  directory catalog when `directory` is present.

The page turns on the shared save indicator: the instance switches, the
embedded subsession setting and Code Mode all persist through it.

## Project settings

`projects/` owns the Projects page and `ProjectSettingsPanel`.
`ProjectsPage` lists projects and opens a project's worktrees.
`ProjectSettingsPanel` splits into four tabs (`general`, `capability`,
`workflow`, `environment`) through `projectSettingsTabs.ts`.

- General edits default model and thinking level (`ChatDefaultsSection`) using a
  provider-grouped `Select` that falls back to global providers when the
  selected project has no cached directory catalog yet. Below it,
  `ProjectTrustSection` unifies `.pi`/`.agents` resource trust, alias-skill
  acknowledgements, and `.pialo/project.json` team command trust in one place;
  `useProjectTrust` reads and writes `projectTrustSummary`,
  `project.setPiResourceTrust`, `project.setAliasSkillTrust`,
  `project.acknowledgeAliasSkills` and `project.deferTrustReview`, ignoring
  stale directory responses and preserving the last summary on failure.
  Header identity changes (name, icon, color) and default model/thinking
  autosave after 450 ms via `useProjectIdentityAutoSave` and report state
  through `reportSettingsSaveState`.
- Capability renders `ProjectCapabilityTab` for the selected project, with
  Skills, MCP, Prompt templates, Roles, and Plugins sub-views through
  `useProjectCapabilityViewStore`. Each sub-view reuses the global workbench
  (`SkillsWorkbench`, `McpWorkbench`, `AgentsWorkbench`, or `PluginsWorkbench`)
  with the project directory. A search target selects the sub-view through
  `projectCapabilityViewForSearchTarget`, and the container carries the live
  `projects.capability.*` anchor.
- Workflow (`ProjectWorkflowTab`) combines `ProjectActionsSection` (editing
  project action commands through a single-column `ProjectActionEditorDialog`
  with collapsible advanced options) and `ProjectWorktreesSection` (hidden for
  non-Git folders, ordered as setup commands with the Manage worktrees header
  action, teardown commands, and a collapsible custom create-command
  disclosure).
- Environment (`ProjectEnvironmentSection`) edits the project's environment
  variables, shows the scope boundary (Git, terminal, and project actions only;
  not passed to AI agents) with a link to Providers host settings, and keeps
  the optional environment command inside a collapsible disclosure when empty.
- `ProjectTrustBanner` explains a missing trust decision when one blocks the
  project. It reads the same `useProjectTrust` state, offers the quick trust
  actions, and opens the project's General tab trust section (`projects.trust.pi-resources`).
  `Review later` calls `project.deferTrustReview`, which persists the pending
  items per project.
- Opening a project's edit dialog from the session sidebar (`ProjectEditDialog`)
  renders a lightweight identity modal (name, color, icon) reusing
  `ProjectIconPreview` and `ProjectAppearancePicker`, with a link to open the
  full Projects settings page.

## Git identities

`git-identities/` owns `GitIdentitiesSection.tsx` and
`GitIdentityEditorDialog.tsx`. The section is the Development tab of the
General page, because a Git identity is global development environment
data rather than a page of its own. `useGitIdentitiesStore` loads profiles, the
global identity and the default profile id. Creating, editing, deleting and
setting the default profile each call the store and report success or failure
with a toast. The editor dialog handles name, email, signing key and the
profile fields the store accepts.

## Remote instances

`remote-instances/` owns the Instances tab of the Remote access page for the
desktop shell. `RemoteInstancesPage` shows saved instances, their status,
forwards and logs, and imports candidates from the SSH config.
`useSshConfirmation` asks before a forward binds to all interfaces and before an
SSH or Pialo password is stored in settings.

## Agents

`agents/AgentsPage.tsx` 是“主机”组的一页，在 Behavior 之后。它列出 `Agent` 工具可以使用的角色，按内置和用户两组显示，并打开 `AgentEditorDialog.tsx` 编辑。`AgentsWorkbench` 是页面和项目能力页共用的列表：全局页传 `directory={null}` 和 `scope="user"`，项目页传项目目录和 `scope="project"`。

- 全局页只管用户级角色，不跟随设置目录里的项目；项目角色在项目设置的能力标签里管理，入口是 `projects.capability.agents`。两边都通过 `agents.list` 读取，区别只在传不传 directory。
- 一张卡对应一个角色名。同名的高优先级文件覆盖内置角色时，内置卡显示覆盖文件的描述和路径，并标出“已被用户角色覆盖”或“已被项目角色覆盖”，不再单独列出被覆盖的内置行。项目页上，内置角色只在被项目文件覆盖时出现；用户角色不属于项目页，不显示。快照里的 `diagnostics` 作为“配置问题”显示在列表上方，因为一个无效文件会让同名的角色无法运行。
- 卡的排列和技能页一致：左侧是类型图标，名称一行截断，描述最多两行，路径和工具在下面。有文件的角色在右侧显示“在文件夹中显示”图标按钮，点击走运行时的 `files.revealPath` 打开文件所在文件夹，失败时提示。内置角色没有文件，不显示这个按钮；在浏览器里访问服务时也不显示，因为打开的文件夹在运行服务的那台机器上。
- 编辑器编辑名称、描述、模型、思考强度、工具和提示词。顶部标题行收起大段磁盘保存与覆盖说明至单个 `SettingsInfoHint`（无障碍 `DialogDescription` 以 `sr-only` 保留），覆盖内置角色时在标题旁以 `SettingsCardPill` 标出“覆盖内置”。模型与思考强度桌面端并排联动：模型下拉框第一项是“继承主会话”，其余来自 `model.list` 的 `provider/modelId`；思考强度第一项是“继承主会话”，继承模型或目录未命中时列出全部 7 档（运行时由宿主钳位），选择具体推理模型时按 `WireModel.thinkingLevels` 展示，选择非推理模型时禁用并提示不支持，主动切换模型且新模型不支持当前强度时自动回退为继承并提示；编辑已有文件时不静默清空磁盘中已有的不匹配值。工具区第一项是“继承父聊天的工具”，选中时文件里不写 `tools`；取消后勾选允许的工具，一个也不勾就写入 `tools: []`。候选是 Pi 自带的 7 个工具（`roleTools.ts`），不含 `codemode`、MCP 工具和宿主自己注册的 `TodoWrite`：子智能体的会话不挂 todos 扩展，列出来勾了也调不到。只读角色由快照的 `readOnly` 字段标出，宿主按角色名决定；编辑器对它们只列出 read、grep、find、ls，并在工具区下方说明原因。宿主不带这个字段时编辑器按普通角色列出全部工具。
- 文件里有候选清单之外的工具名时（MCP 工具、扩展工具），编辑器保留它们并在工具区下方列出，保存时原样写回。只读角色也一样：编辑器只把清单内的工具限制在四个只读项，清单外的名字不动，因为宿主对只读角色也是这样处理的：直接调用的工具钉死在四个之内，带只读标记的 MCP 工具按文件声明放行。
- `agents/agentSaveInput.ts` 把编辑器的草稿变成 `agents.save` 或 `agents.remove` 的请求。对话框只收集表单里的值，请求里带哪些字段由这个纯函数决定。
- 有文件的角色可以在编辑器里删除，删除前弹确认框。文件覆盖了内置角色时，按钮改为“还原”：同样是删掉文件，但文案说明内置角色会重新生效。内置角色本身没有文件，第一次编辑时只有“保存”。删除走 `agents.remove`，带上读取时的版本；宿主发现文件已被外部修改时返回 `SESSION_CONFLICT`，编辑器保持打开并显示原因。
- `agents.save` 和 `agents.remove` 之后，页面用宿主返回的快照替换列表。其余时候，列表只在手动刷新、重连和 `catalog.changed` 推送之后重新读取。
- 角色页不读取子智能体与子会话插件的开关。插件关闭时角色照常保存，重新开启后在聊天的下一回合使用。
- 手机端的全局角色页和项目设置页都在白名单里，两个入口都能到达；编辑弹窗在手机上是对话框而不是底部弹层，和现有的技能编辑器一致。

`agents/ModelSelector.tsx` 仍是 `provider/model` 的纯文本输入，供定时任务和待办发送的对话框使用。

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

`DefaultsSettings` 通过配置 store 和 Pi 宿主读写全局默认模型与思考级别。两者都是下拉：
模型按提供商分组列出目录里的模型，第一项是「无」；已保存的模型不在目录里时仍作为一项显示，
并在行下提示它已不可用。思考等级是「跟随模型默认」加 Pi 的 7 个等级。两个下拉的「无」都用哨兵值，
因为 Radix Select 不接受空字符串；选项到宿主更新的映射是导出的纯函数。页面并导出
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
- `SettingsColorField`, `SettingsInfoHint`, `SettingsInlineLink`,
  `SettingsNewBadge` and `SettingsSidebarItem`.
- `SettingsFieldRow`、`SettingsStackedField`、`SettingsCheckboxRow`、`SettingsRadioGroup` 和 `SettingsChipGroup` 是每个设置界面共用的行与选择控件，对话框也用它们。选项不是一个受控值时，用 `SettingsChipTrack` 和 `SettingsChip` 自己组合，它们是 `SettingsChipGroup` 的轨道和按钮。
- `EnvironmentVariablesEditor`, shared by host, project and desktop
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

### 为什么外观页只剩主题、字体和间距

聊天字号跟随界面字号，时间格式和每周起始日跟随地区，运行中会话的动画跟随系统的减少动态效果设置，
PWA 安装选项只在浏览器里出现。无框的 Windows 和 Linux 窗口控件固定在右侧、经典样式。字体区保留界面字体、
代码字体、界面字号、代码字号、界面字重和间距密度：终端和编辑器原来各有一个字号，现在共用代码字号，
读到的旧值（任一字号）在用户选新值之前当作合并值。字重和间距密度按用户要求保留。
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

技能、MCP、提示词和角色早已在“项目 -> 能力”中按项目作用域管理，唯独项目级插件与本地项目扩展还混在全局“插件”页的“项目”筛选里。拆分后，全局“插件”页只负责内置插件与用户级插件，“项目 -> 能力”新增“插件”子视图，专门管理当前项目安装的包与本地扩展，模型切换项目时作用域边界也更清晰。

### 为什么操作与工作树合并为「工作流」标签

项目操作和工作树初始化、清理命令都服务于当前项目的自动化与运行环境生命周期，且共同读写 `.pialo/project.json` 中的团队命令；分开成两个标签后，“操作”页往往只有一个列表，而打开非 Git 目录时“工作树”标签又成了一页空占位。合并为“工作流”标签后，非 Git 目录只需隐藏工作树区块即可，配置结构也与团队命令文件保持一致。

### 为什么侧边栏的编辑项目弹窗只保留身份信息

从会话侧边栏打开编辑项目弹窗时，用户通常只想快速修改名称、图标或颜色；在窄弹窗里嵌套完整的 4 标签设置面板不仅与“项目”设置页重复，还容易误改默认模型或命令设置。精简为纯身份弹窗后保留原有默认值字段并在底部提供“完整项目设置”跳转链接，需要进一步配置时直接打开项目设置页。

### Why packages and extensions share the Plugins page

A package is what a user installs; the extensions it loads are how it takes
effect. Splitting them makes a package row that says nothing about its tools and
an extension row whose source is hard to find. The page links them by
`packageSource` and scope, falling back to `installedPath`, groups packages and
local plugin files by enabled state, and keeps built-in plugins in their own
section above.

### Why the catalog-driven built-in switches are disabled while the entry is missing

Subagents, subsessions and tool search read their on-state from the catalog.
Before the first `packages.list` answer, after it fails, or on an older host
that omits the entry, there is nothing to show. Rendering the switch as on would
promise a state the page does not know, and rendering it as off invites a toggle
that re-sends the saved target. The switch waits for the entry instead, and the
other six plugins stay usable because they read their own stores.

### Why Code Mode reads its own store instead of the catalog

Code Mode lives in `~/.pi/agent/settings.json`, the file Pi itself reads, so it
is the one built-in plugin that `pi-trust.json` does not own. The card binds to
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

### Why notifications, Git identities and diagnostics live on the General page

After the earlier cleanup each of those pages was one short block, and three
sidebar entries for them crowded a sidebar that already runs past a screen.
They belong to the same subject as the page that absorbed them: the app's own
behavior, a machine-level development setting and what a user troubleshoots on
this device. The three tabs keep the page from turning into one long list. The
Development and Diagnostics tabs carry the rows, so a search result or a
Settings link opens the tab that renders its anchor.

### 为什么默认模型、权限、消息调度和压缩迁到行为页，聊天与会话改为单页

此前行为页只剩全局 `AGENTS.md` 一个输入框，而决定智能体怎么执行的默认模型、思考级别、权限模式、上下文压缩和运行中消息调度散在聊天与会话页。把这组智能体执行规则统一收进“行为”页后，单页按短区块在上、长文本框在下的顺序排布；聊天与会话页只剩消息展示、输入习惯和会话自动归档三个区块，不再需要为了自动归档单开第二个标签页，直接合并为单页。项目级 `AGENTS.md` 同步落到项目设置的能力页，与技能、MCP、提示词、子智能体和插件对称。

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
