# Settings

## Purpose

`packages/ui/src/lib/settings` owns what an Pialo setting *is*: its key, its scope, how a value is parsed at the boundary, and where the UI keeps its live copy. The storage and sync mechanics (debounced writes, mirrors, bootstrap adoption) live in `lib/persistence.ts` and consume this module; the Settings pages consume the stores.

## Modules

- `registry.ts` — the settings registry. One `SETTINGS_REGISTRY` table plus two key lists (`LOCAL_DEVICE_KEYS`, `DESKTOP_SHELL_KEYS`) and the derived helpers other modules use: `DesktopSettings` (the document type), `parseSettingsDocument`, `applySettingsToStores`, `AUTO_SAVE_KEYS` / `readAutoSaveSnapshot`, `MIRRORED_KEYS`, `buildSettingsRegistrySnapshot`.
- `parsers.ts` — value-level boundary parsers (zod schemas wrapped as `SettingsParser<T>`). `undefined` means "reject", never "default".
- `registry-snapshot.ts` — renders the plain-JSON snapshot for the consumers that cannot import the UI's TypeScript: the Pialo server (`packages/web/server/lib/settings/settings-registry.json`). Regenerate with `bun run settings-registry:generate`; `registry.test.ts` fails when a checked-in copy is stale.
- `metadata.ts`, `search.ts` — Settings page metadata and the search index (unchanged by the registry; see `.agents/skills/settings-ui-patterns`). A title is a key with optional params, or a literal for a product name. `pageTitle.ts` maps each page slug to its translated title; the metadata's English title serves code and search keywords, and every user-facing title comes from that map, so Settings and the command palette name a page alike. Search availability mirrors the control's render guard, since an entry for a control the device hides would take the user to an empty spot; shortcut entries are generated for every in-app action.
- `newSettings.ts` owns the "new" badge and its best-effort browser-storage baseline (`pialo.settings.newBadgeSeen.v1`). It compares static search anchors with that baseline once per load, then filters pending anchors by current device availability. `getNewSettingPages` returns pending pages and `acknowledgeNewSettingPage` acknowledges available anchors on one page. `isNewSetting` retains the load-time answer for row badges, which the shared Settings rows read for their `settingsItem` through `SettingsNewBadge`. That badge shows only under the anchors `SettingsView` provides as available on this device, so an opener never announces a control the device hides and nothing outside Settings carries one.

## Invariants

- **A key that is not in the registry does not persist.** `parseSettingsDocument` drops unknown keys on the way in; `updateDesktopSettings` sends only registry keys that are not `computed`; the server drops anything the snapshot does not list.
- **Every key has exactly one scope.** `instance` (a fact about the machine the server runs on, never synced), `profile` (the person's preference, shared by every client of the instance), `device` (state of this install/surface). `LOCAL_DEVICE_KEYS` are device fields that only ever lived in `useUIStore`'s persisted slice; `DESKTOP_SHELL_KEYS` are instance facts the Electron main process writes straight into `settings.json` and no client reads.
- **Per-surface profile fields** (`perSurface: true`) are a fixed, owner-decided set: the theme ids and mode, the chat-layout switches that depend on screen size, the typography sizes, and the sessions sidebar view mode (`sidebarViewMode`: every kind defaults to the timeline, and a choice made on one kind must not flip another), the List view's session layout (`sidebarListSessionGrouping`: by project or by time) and its section and row toggles (`sidebarShowChatsSection`, `sidebarShowWorkSection`, `sidebarShowPinnedSection`, `sidebarDetailedZoneRows`, `sidebarShowSessionTime`), and which of the user's own sidebar sections the surface hides (`sidebarHiddenSections`; the sections themselves, `sidebarSections`, are one arrangement for every surface). A change made on one surface kind is stored for that kind only: every settings request carries the client's kind as the `surface` query parameter, never a header, so the request needs no CORS preflight from the cross-origin desktop and phone shells and works against older instances (`surface.ts`: `desktop`, `mobile` for the phone app and the hosted mobile shell alike, else `web`), the store writes the value under `fields[key].surfaces[<kind>]` and leaves the base untouched, and a read resolves that kind's value first, the base value otherwise, or nothing (the client keeps what it holds). Writes without a surface (migrations, the one-time seed) set the base. The Settings UI is unchanged; the difference is only where the value lands.
- 旧版 `vscode` 设置分组仍可由服务端读取。当前客户端只请求 `web`、`desktop` 和 `mobile`。
- 工作步骤展示保留 `compact`、`standard`、`detailed` 三档；旧值 `verbose`、`summary`、`collapsed` 和旧 Sorted 聊天模式都读作 `detailed`，非法值被忽略。`activityCollapseTiming` 与收起后回复范围都不再注册，读取时忽略。
- 保存回包只包含旧宿主仍认识的字段时，被丢弃的新值回包会等于保存前的已知值。此时保留用户刚选的值并把这次保存报告为失败，不把旧值当作权威结果写回界面。
- **Missing is not default.** `applySettingsToStores` writes only the fields the snapshot carries; an omitted field leaves the store as it is. Defaults live in the stores' initial state, not in the registry.
- Project request paths use `lib/pathNormalization.ts` at the parser boundary, matching project stores and the SDK adapter. Parsing and serializing a Windows drive root preserves `C:/`; comparison or ID formatting must not turn it into a drive-relative request path.
- Project parsing preserves `labelSource` (`auto` or `manual`) only beside a non-empty label. Unknown sources are dropped without rejecting the project. Save echoes and subsequent reads must retain manual provenance so the store's legacy auto-label migration cannot change a user's rename.
- **Writes carry intent.** Fields with `ui.autoSave` are watched by `lib/appearanceAutoSave.ts`; changes made while `isApplyingServerSettings()` is true (a sync copying server values in) are a new baseline, not a write. The model-preference fields are watched by `lib/modelPrefsAutoSave.ts`, which delegates to the shared settings debounce, and are therefore `autoSave: false` here. Fields whose store setters already write through `updateDesktopSettings` (the config store), or are owned by a dedicated auto-save, are `autoSave: false` too.
- **Sibling-dependent applies are explicit.** A `ui.write` receives the parsed snapshot as `SettingsSiblingView`, which names the only siblings a write may consult (`workStatusHiddenSectionsExplicit`, `workStatusSectionOrderExplicit`). Extend the view when a new field needs one.
- **Device fields never cross the wire.** `updateDesktopSettings` drops `device` keys before the debounce, the server drops them again, and the mirror never held them. Their home is the local store (`useUIStore` persisted slice, `mobileKeyboardMode` browser storage, `desktopSplashColors` in the desktop shell's own store via the window-theme IPC). A server document that still carries device keys from before the split is applied exactly once per runtime as a seed (`pialo.deviceSeeded.v1:<runtimeKey>` in browser storage) and ignored afterwards.
- **Two files on the instance.** `settings.json` keeps instance facts and legacy keys; `preferences.json` beside it holds every `profile` key as `{ value, updatedAt }` (`version: 1`). The server (`packages/web/server/lib/settings/settings-files.js`) seeds `preferences.json` once from an existing `settings.json`, keeps a copy of the profile's base values in `settings.json` on every write (a build from before the split reads only that file, so a rollback keeps the user's preferences; current builds ignore the copy because `preferences.json` wins), and never touches a `preferences.json` it cannot parse; clients see one merged document and never address the files. Server modules that read a profile key off the disk (small model, session goal/assist, walkthrough) use `readMergedSettingsSync`.
- **Markers, not code, carry the special cases.** `adopt: 'bootstrap-only'` (workspace pointers), `derived` (computed by the writer from other fields), `secret` (accepted on write, never returned), `computed` (server-emitted, never persisted), `surfaces` (which surface kinds have the field).
- `visualizeOfflineOnlyLocked` 是 `computed` 字段：服务端在每次 `GET /api/config/settings` 里根据环境变量重新算，客户端只写进 store 供插件页禁用子开关，它不进写入、不进本地镜像、也不自动保存。`agentVisualizeEnabled` 与 `visualizeOfflineOnly` 是普通实例开关，跟其他插件开关一样写 `useUIStore` 并自动保存。
- **Parsers are plain functions over `unknown`.** Each receives the untrusted document and returns a value or `undefined`; `undefined` rejects, never defaults. Malformed entries inside a collection (a project, provider logo, shortcut, model reference, tunnel preset, skill catalog) are dropped individually, so one bad entry does not reject the rest. Hidden-section ids no longer known are dropped because they would hide nothing and accumulate forever.
- **Empty and whitespace stay meaningful.** `parseTrimmedString` keeps `''` because some keys use it as unset; `parseTextUpTo` keeps whitespace because it is content; `parseStringList` keeps duplicates and order because they are the user's, while `parseStringSet` deduplicates.
- 会话权限模式仍接受旧版本的布尔值，服务端在首次读取时转换。
- **Some instance facts are owned elsewhere.** `serverUpdateChannel` is the npm-installed server's own channel (Settings → About in its browser page); the desktop app uses `desktopUpdateChannel`. `desktopKeepAwakeMode` stores the desktop shell's keep-awake mode (`off`, `working`, `plugged`, `working-or-plugged`, `always`) while keeping `desktopKeepAwakeEnabled` synchronized (`mode !== 'off'`) for compatibility. `pwaAppName` and `pwaOrientation` are instance facts because the server serves the PWA manifest from them, even though only the installed web app shows them. `browserProvider` names `builtin` or an installed extension id, and the server falls back to `builtin` when that extension cannot serve. `customProviderLogos` is written by the server's provider-logo routes together with the image file; the client only reads it.
- `selectionQuickReplies` 是共享的 profile 偏好，在聊天输入框设置中编辑。默认包含一条点赞回复 `Sounds good`，最多 5 条 `{ icon, prompt }` 预设。点击按钮把所选内容和去除首尾空白后的回复文本附加为 `chat-quote` 草稿，不自动发送。显式空列表隐藏全部快捷回复；校验时只保留已知图标并限制回复长度。
## Adding a setting


1. Add one entry to `SETTINGS_REGISTRY` with `scope`, a parser from `parsers.ts`, and a `ui` binding when a store holds the live value. Use an existing setter so its side effects run.
2. Run `bun run settings-registry:generate` and commit the generated JSON snapshot.
3. If the server must validate the value beyond the registry gate, add its branch to `sanitizeSettingsUpdate` in `packages/web/server/lib/settings/settings-helpers.js`; the drift test in `settings-helpers.test.js` needs a valid sample value for the new key.
4. Add the Settings control and search entry per `.agents/skills/settings-ui-patterns`.
5. The "new" badges follow from the anchor. The shared rows (`SettingsSection`, `SettingsControlGroup`, `SettingsStackedField`, `SettingsFieldRow`, `SettingsCheckboxRow`) render `SettingsNewBadge` for their own `settingsItem`; a control built without them puts `<SettingsNewBadge items={['<anchorId>']} />` next to its label, or the page badge points at a row that says nothing. A new control the page hides until something is opened carries its badge on that opener: the tabbed Settings pages and the project tabs badge the anchors their tab holds, the notification switch badges the event rows, a tool's switch badges the options it reveals (`reveals`). Page badges count only available controls. Opening a visible page acknowledges the available anchors of the tab it shows; the other tabs keep their anchors pending, and each tab carries its own badge. Hidden anchors remain pending. Row badges stay for the rest of the load. On mobile the title badge appears only on the navigation stage and counts visible pages. A fresh install seeds every build anchor and starts without badges.

`DesktopSettings`, `SettingsPayload`, the client sanitizer, the mirror, the apply step and the auto-save all follow from step 1; no second list has to stay in step for persistence.

## Decisions

### Why the old approval prompt stays readable

`selectionApprovalText` 仅用于把升级前保存的旧配置或本地 UI 快照迁移为单条点赞快捷回复。显式保存的 `selectionQuickReplies`（包括空数组）始终优先，因此清空全部快捷回复后不会重新恢复旧文本；新编辑只保存 `selectionQuickReplies`。

### Why the Settings view passes its voice availability snapshot

Search and new-setting badges receive the voice fields the view subscribes to, so memoized results refresh when those fields change. Non-React callers can omit the snapshot and read the current config store; separate invalidation-only dependencies hid this relationship from hook checks.

### Why badges use item-level availability

Badges and acknowledgment use the search registry's page and item availability predicates with the current device context. Hidden controls remain pending until opened on a device that can show them. Filtering only whole pages would announce and acknowledge controls the user cannot see. The initial baseline still seeds every build anchor so a fresh install starts without announcements.

### Why row badges follow the anchor and not an opt-in prop

Page badges count every new anchor, so a row badge each control had to opt into left pages that said "new" with nothing on them saying what. Reading the badge from the row's `settingsItem` keeps the two counts the same set.

### Why the first baseline comes from the build and not from a list of announcements

A client with no baseline seeds every anchor the build has, so a fresh install sees nothing new. The alternative, listing the anchors this release announces, cannot tell a fresh install from an upgrade that predates the feature, and it lights up a new install that has nothing to compare against. The cost is that controls shipped in the same release as the badge are never announced. The seed runs when the client first renders Settings, which keeps the search table out of the startup path; a client whose first render comes after an update therefore seeds past that update's anchors too.

### Why the new-badge state is resolved once per load

Deciding what is new walks the whole search table, and the answer changes only when the user acknowledges a page; reading it again on every row render would repeat that walk for nothing. The load-time `newAnchors` keeps the page just opened showing which of its controls are new, while the next load reads the moved baseline and shows none of them.

### Why settings UI bindings use method syntax

Method syntax keeps `SettingsFieldSpec<T>` assignable to `SettingsFieldSpec<unknown>`, which is what the generic loops iterate. Property-function syntax does not make that assignment.

### Why the config store is reached through the window global

`useConfigStore` imports the shared write path, so a direct import here would be a load-order cycle. The store registers itself on `window.__zustand_config_store__`, which is absent outside a browser.

### Why `getSettingsNavIcon` lives in `metadata.ts`

Light consumers such as the command palette can render settings entries without statically importing the whole settings surface into the eager startup graph.

### Why parsers are plain functions over `unknown` and not schemas

The registry can hold hand-written and schema-derived parsers alike, and its shape can be evaluated for the generated JSON snapshot without a browser.

### Why legacy values collapse onto their closest current value

The removed Sorted chat mode showed only the answers with the work folded away, and Detailed is its closest current match; `chatRenderMode: 'sorted'` wins over a missing or `summary` mode until the user picks one (which retires the key). Fully expanded also maps to Detailed. The old wide layout is today's Full. `queueModeEnabled` is the old follow-up switch, and `'immediate'` is steer. The legacy `server` speech-to-text provider is the OpenAI-compatible endpoint, and `browser`/`wasm` are the local one. The legacy window-controls `auto` never read OS chrome configuration and behaves as `right`. 界面字重的旧档位也按同样方式读取：`regular`、`balanced`、`strong` 分别映射为 400、450、500，新值在 200–800 之间并四舍五入取整。


### Why the offline-only lock arrives as a computed settings field

插件页要把 `visualizeOfflineOnly` 子开关置灰并说明原因，而原因是服务端进程的环境变量。把 `visualizeOfflineOnlyLocked` 作为一个 computed 字段随设置快照下发，卡片和其他开关读的是同一份权威状态，不需要页面额外发一次请求；它不进入写入、镜像或自动保存，所以旧客户端改不了它，切换运行时也不会把上一个实例的锁带过来。另一种做法是页面自己发一次读请求，那会让锁状态与同一页上其他开关可能来自不同时刻的快照。

### Why `appearanceLocale.ts` owns applying a language

The settings registry, the language picker and the document attributes all need the same answer: the locale that actually has a dictionary. Keeping that decision here means a failed chunk is handled once, and no caller can persist a language the app is not showing.
