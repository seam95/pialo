# UI Stores

## Purpose

`packages/ui/src/stores` holds app-level Zustand stores for persistent
preferences, runtime state and feature caches. A store belongs here when state
is shared across distant surfaces, keyed by runtime identity, or updated from
several components. Local component state stays with its component.

`stores/useConfigStore.ts` composes the configuration slices under `config/`.
`stores/useUIStore.ts` composes the preference slices under `ui/`. Both retain
their public import paths. Their own documents describe slice ownership and
persistence versions.

旧版输入历史中的 `vscode-file` 附件仍可恢复和重发。

## Store inventory

| Group | Files | Owns |
|---|---|---|
| Configuration | `useConfigStore.ts`, `config/*` | Directory-scoped provider catalog, model and effort selection, defaults, connection state, voice settings |
| Catalogs | `piCatalog.ts`, `configCatalogCache.ts`, `skillVisibility.ts`, `skillSwitch.ts`, `useModelPickerSectionsStore.ts` | Commands and skills per directory, cached catalogs, alias-skill filtering, integration-policy switches, model picker sections |
| Session lists | `useGlobalSessionsStore.ts`, `globalSessionStructure.ts`, `globalSessions.ts`, `listedSessions.ts`, `sessionLineage.ts`, `sessionListProjection.ts`, `useSessionFoldersStore.ts`, `useSessionDisplayStore.ts`, `useSessionMultiSelectStore.ts`, `useSessionPinnedStore.ts`, `useSessionTabsStore.ts` | Global active and archived sessions, directory and parent indexes, folders, grouping, pins, tabs, multi-select |
| Session content | `contextStore.ts`, `messageQueueStore.ts`, `permissionStore.ts`, `useInputHistoryStore.ts`, `useInlineCommentDraftStore.ts`, `useMessageSelectionStore.ts`, `useBtwStore.ts`, `useSessionDraftsStore.ts`, `useSessionTodosStore.ts`, `useVisualizationStateStore.ts`, `useVisualizationTweakStore.ts` | Context usage, queued messages, permission modes, input history, inline comments, message selection, BTW picks, drafts, session todo snapshots, visualization widget state per frame, uncommitted tweak drafts per frame |
| Directories and files | `useDirectoryStore.ts`, `useFileSearchStore.ts`, `useFilesViewTabsStore.ts`, `useOpenInAppsStore.ts`, `useProjectContextStore.ts`, `useProjectsStore.ts` | Current directory, file search, open editor tabs, external apps, project context, project registry and settings |
| Git | `useGitStore.ts`, `gitStatusRead.ts`, `useGitBaseBranchStore.ts`, `useGitIdentitiesStore.ts`, `useCommitSelectionStore.ts` | Status, branches, diffs, git identities, base branch and commit selection |
| Git status 并发隔离 | `gitStatusRead.ts` | 共享 `fetchStatus` 结果返回 `{ changed, failure }`，仅对传入 `throwOnError: true` 的调用方抛错，静默后台刷新不再因他方发起的严格读取收到未捕获异常 |
| UI and runtime | `useUIStore.ts`, `ui/*`, `useTerminalStore.ts`, `useDesktopSshStore.ts`, `useUpdateStore.ts`, `appLinkTrustStore.ts` | Interface preferences, context tabs, terminals, SSH hosts, desktop updates, app-link trust |

`utils/` holds shared helpers for storage, permissions, tokens and
notifications. `types/sessionTypes.ts` holds shared session-side types.

- `useUIStore` 将右侧/左侧/底部面板的展开态保存在窗口级非持久化字段 `expandedContextZone` 中，使展开后切换项目目录保持展开态，且重载页面后恢复正常面板宽度与侧边栏可见性。

## Architecture

Every store that caches server state is scoped by the runtime key from
`lib/runtime-switch`. A response or write captured under one runtime cannot
publish into another. Stores with directory-scoped data also key their maps by
a normalized directory.

### 会话文件夹为什么在订阅时才同步

组件脚本也能提供 `window`。导入时就请求服务端会让脚本因重试定时器无法退出。文件夹存储在导入时读取本地数据，等应用订阅当前运行时后才与服务端同步。取消订阅会清除重试和延迟上传定时器，迟到的响应不能重启同步。

超时和临时网络故障沿用退避重试。地址无效时暂停该端点的读写，保留本地文件夹和待上传修改。手机连接同一台设备时也可能更换服务地址，因此暂停只对当前端点配置生效。地址变更后，即使运行时标识相同，下一次同步也会继续处理队列。同源网页和中继连接可以使用空的 API 基址。

### 停止后恢复的消息

停止运行时，Pi 宿主取出尚未交付的消息，并返回给当前客户端。消息队列存储保留这些本地条目，直到用户发送、编辑或移除它们。宿主推送只更新宿主持有的条目。

Queue 模式下在忙碌会话输入 `/compact` 时，客户端将它存为本地 `action: 'compact'` 条目（保留已捕获的模型与指令参数），不经宿主消息队列发送也不消费行内评论或附件；宿主 `queue_update` 推送会保留这些本地动作条目，`takeForSend`、`ArrowUp` 与编辑器发送按钮也跳过它们。

### Catalog freshness

The sync layer marks a catalog stale after a Pi catalog event.
`config/catalogLifecycle.ts` owns the rule:

- `config`, `provider`, `model` and `credential` mark the provider snapshot
  stale for the affected directory.
- A directory argument scopes the mark to that directory. A null directory
  marks every directory.
- A read takes the current `catalogLifecycle.revision`; a result that began
  before a newer mark does not establish freshness.

`piClient` caches the provider catalog for 30 seconds. `configCatalogCache.ts`
keeps a persisted snapshot per runtime and directory, so the composer opens
with the previous list while a live read runs. A successful live read replaces
the snapshot; a failed read keeps what is already on screen.

`piCatalog.ts` holds the command and skill lists per directory. Commands keep
the Pi source (`builtin`, `extension`, `prompt` or `skill`) so the menu can
label each row. The separate skill list filters skills whose
`disableModelInvocation` is set, because that list answers which skills the
composer may reference inline. The command list still includes those skills as
`skill:<name>` entries for manual invocation. `revision` is a cheap change
signal for consumers. A worktree draft whose start directory is unresolved
returns a pending command target from `resolveCommandDirectory`.

### Host defaults

The configuration store keeps three layers of defaults. Project defaults come
from project settings, settings defaults from this device, and host defaults
from the Pi host config through `applyHostConfigDefaults`. The host layer fills
`hostDefaultModel` from `config.model`.

Selection precedence follows the same slices. Model precedence is the project
default model, the settings default model, the host default model, the last
selected model, then the first visible catalog model. A manual pick by the user
keeps its existing precedence over every resolved default.
`applyHostConfigDefaults` writes the host layer into both the active state and
the directory snapshot.

### Skill visibility and switches

`skillVisibility.ts` filters skills loaded from `.claude` and `.agents`
against the runtime's integration flags. Pi-native skills always pass. Alias
skills are dropped when all aliases are disabled, and Claude skills are
dropped when Claude aliases are disabled. A duplicate name from `.agents`
replaces the `.claude` entry.

`skillSwitch.ts` reads and writes integration policies for `skill:<id>`. A
deny rule switches a skill off. `applySkillSwitch` appends a deny policy with
the changed path or removes the matching deny rule. `keepSwitchedOffSkills`
keeps a denied skill visible in Settings after the host stops listing it, so
the user can switch it back on.

### File search

`useFileSearchStore.ts` answers project file search. It caches results for 30
seconds with at most 40 entries and deduplicates concurrent reads for the same
key.

The read uses `runtimeFs.searchFiles` for the host index. When the runtime
exposes `RuntimeAPIs.files` and the request includes hidden paths or ignores
gitignore, it also runs an indexed search through that API and merges the walk
results. A failed supplemental walk keeps the indexed answer and is not cached
as a complete result.

### Session list projections

`globalSessionStructure.ts` builds the active root, child and directory
indexes from entities. `sessionLineage.ts` answers ancestor and descendant
questions. `sessionListProjection.ts` memoizes a list projection by its inputs,
so a store update that does not change ids or ordering keeps the same array.

The global sessions store keeps authoritative pages, mutation revisions and a
persisted snapshot. A partial page adds or updates records. Only a complete
list sets `authoritativeSessions` and removes missing sessions.
`applySnapshot` replaces the list as given; a caller that passes host summaries
merges them with `mergeListedSessions` first, as the load paths do.

The host owns two session facts the transcript does not carry, and the list
brings both back on every load: the archive stamp (`time.archived`) and the
completion receipt (`completion`, with its `unread` flag). A restart therefore
finds archived sessions archived and read sessions read.

### Why a listed record keeps an archive the summary does not mention

The host summary carries the archive stamp, so a load takes the host's answer.
A live fallback record and a host that predates the stamp carry none, and a
refresh with such a record would return an archived session to the active list
unless the listed record kept the archive the client already knows. The list
paths in `useGlobalSessionsStore.ts` add it before splitting active and archived
records. Putting the rule inside `mergeSessionRecord` was rejected: an unarchive
delivers a record without the field, and the same merge would put the archive
back.

### Why a renamed or metadata-patched record keeps the tracked archive

`updateSessionTitle` and `patchSessionMetadata` re-read the session from the
`piClient` cache and upsert the whole record. The cache learns an archive
change only from its next list, so after a restore from the archive page it
still carries the stamp, and the upsert would move the session straight back.
Both paths therefore keep the stamp the store already tracks
(`withTrackedArchive` in `globalSessionStructure.ts`): the archive routes and the
`pialo:session-archived` event land in the store first, so that stamp is the
newest the client has. A session the store does not track keeps the cache's
answer.

### Why unread follows the host's completion receipt

A session is unread when its last finished turn has an unacknowledged receipt
(`completion.unread`), or when the user marked it unread. The receipt comes from
the host, which records it in `session-lifecycle.json` and clears it through
`session.acknowledgeCompletion`; `sync/session-unread.ts` owns the rule and the
acknowledgement. An earlier rule compared the record's update time with a view
time the client kept in memory and in the localStorage snapshot. The snapshot
dropped archived sessions and older sessions, so every restart turned read
sessions unread again, and a transcript rewrite that only touched its header
also read as an unread turn. The receipt has none of those failure modes.

### Settings pages and the host group

`lib/settings/metadata.ts` groups Settings pages as `general`, `projects`,
`host` and `content`. `providers` and `behavior` are in `host` because their
data comes from the Pi host and its agent directory. The group drives the
Settings sidebar order and search. Page implementations live in
`components/sections/`.

## Invariants

- Closing the last file tab leaves `contextEditorTreeVisible` unchanged. A tree the user hid stays hidden, and a visible one stays visible; the panel does not force it open.
- `useSessionTabsStore.ensureTab` consumes a pending `pinTab` request even when the target session already exists as a preview tab in the entered scope, so `Open in` -> `New tab` asked for before a scope switch promotes that preview tab to a kept tab instead of dropping the pin.
- `useSessionTabsStore` records user-initiated closes (`closeTab`, `closeTabs`, `closeOtherTabs`) in a per-scope `closedTabs` stack capped at 20 entries. Batch closes push entries in reverse tab order so repeated `reopenClosedTab` calls restore closed tabs back to their original slots, while `removeTabs` (done and worktree removal) drops matching entries without pushing them to the stack. `reopenClosedTab` skips ids currently missing from the caller's `canRestore` predicate without discarding them, matching the rule that a partial session list never wipes stored working-set ids.

- One store instance serves every consumer. Compose new slices into the
  existing `useConfigStore` or `useUIStore` instead of creating a second store
  with overlapping state.
- Persist keys, versions and migration order stay as each store declares
  them. A new persisted field needs a migration that reads the old shape.
- A runtime switch clears runtime-scoped maps and rejects responses captured
  from the previous runtime. An older response cannot restore a pre-switch
  list.
- Visualization state keeps `status`/`loaded` owned by the authoritative list
  read. `applyPush` merges one record and never marks the session loaded, so a
  push for one frame cannot stop another frame from loading its persisted
  state.
- Visualization session deletion and loads are runtime-scoped: `dropSession`
  removes only the current runtime's entry, and a read captures the runtime
  endpoint generation before publishing.
- Tweak drafts are pruned only by a full `update` or `removeGroup`, never by a
  single-control `register`: a remounted page reports its controls one at a
  time, and pruning on register would drop drafts for controls not sent yet.
  A registration without an active carousel variant keeps the known variant.
- `resetEditsFor` writes each control's initial value into the drafts instead
  of deleting the key: while a hidden group still holds a draft the preview is
  non-empty, and the sandbox only restores controls that appear in it. A
  draft that already equals the initial value is dropped, so a reset leaves
  nothing behind once the sandbox shows the initial value again.
- Directory keys are normalized. A lookup by a symlinked or trailing-slash
  spelling resolves to the same entry.
- A catalog mark that arrives during a read retires that read's freshness
  claim. It may still publish data, but the next consumer performs a fresh
  read.
- Empty and failed reads stay distinct. An error keeps the previous catalog
  and sets an error state; it does not publish an empty list.
- Selection precedence follows the order in `config/defaultSelection.ts`.
  A manual pick is never replaced by a resolved default.
- File search cache entries are keyed by runtime, directory, query, limit,
  hidden and gitignore flags, and result type. An entry from another runtime
  cannot answer a read.
- A terminal store migration preserves tab ids and project-action tabs. A
  failed storage write leaves the in-memory state intact.

## When editing these stores

1. Decide which store owns the state. Session live data belongs to `sync/`;
   durable preferences belong to `stores/`.
2. Trace every reader and writer. A field read by the composer, Settings and
   a background task needs one owner.
3. Check persistence. A new field either gets a migration or stays out of the
   persisted shape.
4. Check runtime and directory scoping. A cache without either key leaks data
   across a switch or a project.
5. Extend the existing test for the store. Most stores have a colocated
   `*.test.ts`; the configuration store has `useConfigStore.test.ts` and the
   global sessions store has several focused suites.

## Testing

Run a store's suite with:

```sh
bun test packages/ui/src/stores
```

Use `useConfigStore.test.ts` for default resolution and host defaults,
`useGlobalSessionsStore-*.test.ts` for page and mutation races,
`useFileSearchStore` behavior through the store API, and
`skillSwitch.test.ts` plus `skillVisibility.test.ts` for policy filtering.
