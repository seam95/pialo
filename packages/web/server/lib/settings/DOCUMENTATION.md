# Settings

## Ownership

This module owns Pialo's settings persistence: the instance and profile files, their migrations, path and record normalization, request sanitizing and response shaping, and the generated registry snapshot `settings-registry.json` (`bun run settings-registry:generate` writes it from the UI registry). `GET` and `PUT /api/config/settings` are registered by `../server-frame/feature-routes-runtime.js`, which receives this runtime from server composition. What a setting means belongs to the feature that reads it.

## Invariants

- 所有 settings.json 与 preferences.json 的写入（服务端、桌面主进程、SSH 管理器与 CLI）共享同一数据目录内的 `.settings-write.lock`。锁以独占创建获取，遗留超过 60 秒的锁视为失效；同一调用链重入时直接执行，不会自锁。
- 每次保存都在锁内重新读取磁盘文档与修订（内容哈希、大小），只把自己的顶层字段合并到最新磁盘状态之上，写前再次核对修订；修订变化时最多重试三次。因此两个进程或外部编辑器并发保存不会互相丢字段。
- 设置与偏好文件的读取统一通过 `parseJsonFileText`（`shared/json-values.ts`）剥离前置 UTF-8 BOM，避免带 BOM 的外部编辑器保存后被误判为损坏。
- Preferences 的可用状态只来自本轮的读取结果，不再使用模块级标志；非空非法 JSON 的 settings.json 或 preferences.json 一律拒绝覆盖并抛出带未保存字段名的错误。没有 `value` 也没有 `surfaces` 的空偏好条目会被跳过并在下次保存时清理，但畸形的 `surfaces` 仍会拒绝文件。
- 仅含 NUL、空白或单独 BOM 的 settings.json / preferences.json 视为损坏：在获取 `.settings-write.lock` 后二次确认仍为空白时重命名为 `<name>.damaged-<timestamp>` 并按缺失处理，避免与并发写入竞态时误移走新文件；并记入一次性 set-aside 列表，`GET /api/config/settings` 的首次响应带出该列表。
- 临时文件写入后先 `datasync`（不可用时 `sync`）再重命名；重命名失败会清理临时文件，旧文件保持可读。保存指向符号链接（含悬空符号链接，最多解析 40 层）的设置文件时，会先解析到实际目标路径并在目标目录写入临时文件再替换，保留原有符号链接。
- 旧客户端保存 `projects` 列表时，按 `id` 和 `path` 合并持久化条目并保留其他设备新增的项目；只有请求显式传入 `removedProjectIds` 时才移除对应项目。匹配条目保留较早的 `addedAt`、较晚的 `lastOpenedAt` 以及更新的 `iconImage`。
- Settings callers that regenerate persisted identity use the strict reader: only ENOENT means first run. Corrupt JSON, non-object content, and I/O errors throw so a transient read failure cannot replace pairing keys and orphan devices.
- Settings writes replace complete files atomically because Electron and SSH readers can treat a partial JSON read as an empty document and then overwrite the user's settings. Only directories created by the write receive tightened permissions; existing administrator permissions and ACLs remain intact.
- Project validation preserves entries after permission or transient filesystem failures. A project ID change moves the project's storage folder rather than merging it, because a directory move has one destination per project.
- Project-folder migration also checks raw names that the filesystem can hold because older IDs can still have data there. Orphan recovery uses a unique setup-command match against an otherwise empty canonical project; an orphan's folder is named by its actual raw filename.
- 旧的通知模板设置保留在文件中，通知使用内置的本地化文案。
- 项目知识功能删除后，首次读取设置时清理它写过的磁盘数据：`session-pins.json`、每个项目的 `context.json` 与 `plans/`。不存在的文件是常态，只有真正的失败记一条 warn 日志，且不阻塞启动；`session-metadata.json`、`memory.json` 和项目配置文件不动。
- 旧的会话清理配置（`sessionRetentionOnlyArchived`、`sessionRetentionAction`、`sessionRetentionIncludeInWork`）在首次读取时删除。精简后的自动清理只归档未归档会话，所以原来删除会话或只清理已归档会话的配置把 `autoDeleteEnabled` 迁移为关闭，由用户在会话页重新启用；原来就是自动归档的配置保持启用。
- Settings logs contain changed field names only because values can include credentials. Device keys remain local to the client, and each failed queued save rejects only its own caller so later saves can still run.
- A missing model-variant entry means the client never sent a selection; explicit null means Default. A variant without its model is discarded, and an empty dreaming-model selection remains a choice of the default model. Model IDs can contain slashes after the provider separator.
- 旧的工作步骤展示值（`collapsed`、`summary`、`verbose`）仍被请求校验接受并原样存回；客户端读取时归一化为 `detailed`。
  已移除的 `activityCollapseTiming` 仍被 `sanitizeActivitySettings` 接受，但注册表闸门不再持久化它，因此旧客户端保存不会失败。
- `agentVisualizeEnabled` 每次响应都带解析后的值：显式值优先，未显式配置时继承已退役的 `agentRenderToolEnabled`，两者都缺省为 `true`。旧键已不在注册表里，所以 `sanitizeSettingsUpdate` 不再接受它，它只是读取回退。`visualizeOfflineOnly` 与 `visualizeOfflineOnlyLocked`/`visualizeOfflineOnlyLockReason` 的关系是单向的：锁只由 `PIALO_VISUALIZE_OFFLINE_ONLY` 决定，经 `getVisualizeNetworkPolicy` 计算，与沙箱 CSP 读的是同一个函数；锁定时开关值仍可存，只是不生效。
- Sidebar-order saves from older clients preserve omitted built-in sections beside their stored neighbours. The generated settings registry remains authoritative for writable keys; its JSON snapshot is loaded with `createRequire` because the server runs plain ESM across Node versions with differing import-attribute support.

## Decisions

### Why the retired render switch is resolved on read and not migrated onto disk

把 `agentRenderToolEnabled` 改写成 `agentVisualizeEnabled` 需要写用户的 `settings.json`，而两个键含义相同，只差一个名字。读取时回退不写盘，在只读文件、损坏文件和首次启动上都一样工作，新值一旦被写入就自然接管。代价是旧键会一直留在文件里，没有新值的用户每次读取都按它解析。

### Why an unchanged settings text skips the parse

`settings-file-state.ts` keeps the last accepted text and document per file. When a read returns the same bytes, it hands back a `structuredClone` of the accepted document instead of parsing again, so a status poll or a settings page open does not rebuild the document each time. The comparison is on the text, not on `mtime`, because two writes can land in the same millisecond. The clone keeps a caller that edits the returned object from poisoning the cache, and a text change, a missing file or invalid JSON clears the entry.

### Why every save re-reads instead of trusting the caller's document

调用方通常在请求开始时读取设置，再提交自己修改过的整份文档。若直接写入这份快照，另一个请求、relay 更新或外部编辑器在这段时间写入的字段会被旧值覆盖。保存因此在持锁后重新读取磁盘，只合并自己声明的字段（用户保存用 `changedKeys`，relay/push/publicOrigin 用 `ownedKeys`，迁移写入整份文档），再核对修订后落盘。

### Why damaged files are set aside instead of repaired

断电后出现的全 NUL 文件没有可恢复的用户内容，继续拒绝保存会让每次修改设置都失败。改名留下证据，随后按缺失重建；含真实内容的语法错误仍拒绝覆盖，因为那可能是用户手写内容。

### Why request values and sanitized settings have separate types

`settings-helpers.ts` keeps unchecked settings fields schema-derived and unknown;
`SanitizedSettings` describes only the fields its checks establish. In particular,
notification templates are passed through after an object check that also accepts
arrays, and provider logo MIME types keep the schema's inferred string type.
Merged disk settings remain unchecked because migrations preserve legacy keys.
The path normalizers preserve non-string inputs unchanged. Their conditional
return types express that passthrough, while string callers receive strings.
Normalized projects, model references and skill catalogs are owned by
`settings-normalization-runtime.ts`; tunnel presets use the existing contract
from `tunnels/managed-config.ts`.

Usage-group property reads retain JavaScript's primitive boxing and nullish
`TypeError`. Optional unknown properties describe those
reads without claiming that unchecked entries are valid group configurations.
Falsy custom-group entries still short-circuit before reading their properties.

### Why Zod's undefined catch has a local declaration

Zod accepts `catch(undefined)` at runtime and returns undefined on failure, which
the effort sanitizer discards. `zod-catch.d.ts` adds that overload without changing
the schema. Its output includes undefined and keeps object fields optional;
it does not claim an optional inner schema or an `unwrap` result the runtime
does not provide.

### Why persistence readers keep unchecked field values

Instance reads accept every non-null object, including arrays. Preference reads
reject arrays as containers, check the version and entry layout, and leave each
stored value unchecked. Both readers therefore use the schema-derived
`SettingsDocument` fields. A successful file read does not establish sanitized
projects, tunnel presets, notification text or permission modes.

Property guards preserve primitive boxing where legacy code reads optional
properties. Null project entries and non-list tunnel presets still fail during
queued persistence. Array checks and own-property checks remain at dictionary
and file boundaries, including token string checks that reject inherited object
members. Internal migration inputs and sanitized project paths no longer need
object or string rechecks. Filesystem error-code guards retain the existing
object acceptance rule. Temporary-file cleanup and an invalid legacy directory
remain best-effort operations.

### Why orphan recovery runs once and not on every settings read

Unmatched orphan files remain on disk, so repeating the scan adds filesystem work without new evidence. The process remembers the first attempt, including before its first await, to prevent concurrent and frequent settings reads from repeating it.

### Why settings project validation runs only on project updates

Validation probes every project's filesystem path. Theme and window-state saves need no such work, so unrelated updates preserve the project list without revalidating it.

## Modules

- `packages/web/server/lib/settings/settings-runtime.js`: Settings persistence runtime (disk IO, migrations, normalization, project validation, and persisted update serialization). With no project stored, the legacy migration turns a stored `lastDirectory` into the first project, except a folder inside the chats roots (`chatRoots` dep, compared lexically and by realpath): with no project open the UI's last directory is usually a chat's, and a chat belongs to no project.
- `packages/web/server/lib/settings/settings-helpers.js`: Settings payload sanitization/format helpers runtime for response shaping and persisted merge prep. `lastDirectory: ''` is kept as written: the UI sends it when the last project is removed, and every reader (the warm-up, the legacy last-directory-to-project migration, request directory resolution) treats it as unset.
- `packages/web/server/lib/settings/settings-normalization-runtime.js`: path/settings/tunnel normalization and sanitization helpers runtime used by settings/routes/config wiring. Project records keep `labelSource` beside `label` so every client can tell a derived label from one the user typed; an unknown value, or a source without a label, is dropped.

## Public exports (settings-runtime.js)
- `createSettingsRuntime(dependencies)`: creates settings lifecycle runtime for read/migrate/persist concerns.
- Returned API:
  - `readSettingsFromDisk()`
  - `readSettingsFromDiskMigrated()`
  - `writeSettingsToDisk(settings)`
  - `persistSettings(changes)`
  - `registerSessionProject(resolveProject)`: resolves one project against the
    latest registry inside the settings write queue and appends only if absent.
    It preserves unrelated keys and navigation pointers, writes only the instance
    document, rejects malformed input settings and reports success after the
    atomic write. Trust checking belongs to the session destination route.
- Persistent per-session permission modes are stored under `permissionAutoAccept`, and the mode for new sessions under `permissionDefaultMode`.
- Shared sidebar preferences are stored as validated top-level fields: `sidebarProjectDisplayMode`, `sidebarSessionGroupingMode`, `sidebarListSessionGrouping`, `sidebarProjectSortOrder`, `sidebarShowChatsSection`, `sidebarShowWorkSection`, `sidebarShowPinnedSection`, `sidebarDetailedZoneRows`, `sidebarShowSessionTime`, `sidebarGroupWorktreeSessions`, and `sidebarWorktreeNameByBranch`. Device-local picker selection and sticky-header state do not enter either settings file.
- Two files (`settings-files.js`): `settings.json` holds instance facts and any legacy or unknown keys; `preferences.json` beside it holds every key the generated registry snapshot (`settings-registry.json`) marks `profile`, as `{ version: 1, fields: { key: { value, updatedAt, surfaces? } } }`. Keys the snapshot marks `perSurface` are stored per surface kind: `GET`/`PUT /api/config/settings` read the client's kind from the `surface` query parameter (`settingsSurfaceOf`; the legacy `x-pialo-surface` header is still honoured, but a header forces a CORS preflight that cross-origin shells and older instances refuse, so clients must not send one) (`web`, `desktop`, `vscode`, `mobile`; anything else means base), `persistSettings(changes, { surface })` writes a changed per-surface key under `surfaces[surface]` and never touches its base, and `readSettingsFromDisk({ surface })` resolves that kind's value first, the base otherwise. A write only clears a per-surface key its own view held: a key set from one kind alone has no base, so another kind's write or a base write never sees it and must keep it (`buildPreferencesFields`); dropping it there once wiped a fresh setting on every unrelated save. Callers without a surface (migrations, the seed, server-side feature writers) read and write the base. `readSettingsFromDisk()` returns the merged document and seeds `preferences.json` once from an existing `settings.json` (which it leaves intact). An existing `preferences.json` that fails to parse is a failure, not an empty profile: it is never seeded or overwritten, the merged read serves the instance part, and `persistSettings` drops profile keys with a warning until the file is fixed or removed. `writeSettingsToDisk(document)` splits by scope and writes `settings.json` as the instance part plus a copy of the profile's base values (`legacySettingsDocumentOf`): a build from before the split reads only that file, so a rollback keeps the user's preferences, while current builds ignore the copy because `preferences.json` wins in the merge; device keys are dropped from writes. Modules that read one profile key off the disk on a hot path use `readMergedSettingsSync`.

## Public exports (settings-files.js)
- `parsePreferencesDocument(raw)`, `serializePreferencesDocument(fields)`, `flattenPreferences(fields)`, `buildPreferencesFields(previousFields, document, now)`, `instancePartOf(document)`, `seedPreferencesFrom(document, now)`, `readMergedSettingsSync({ fs, path, settingsFilePath })`, `getSettingsScope(key)`, `isProfileSettingsKey(key)`, `isDeviceSettingsKey(key)`, `preferencesFilePathFor(settingsFilePath, path)`.

## Public exports (settings-helpers.js)
- `createSettingsHelpers(dependencies)`: creates settings helper runtime for settings request/response shaping.
- Returned API:
  - `normalizePwaAppName(value, fallback?)`
  - `sanitizeSettingsUpdate(payload)`
  - `mergePersistedSettings(current, changes)`
  - `formatSettingsResponse(settings)`

## Public exports (settings-normalization-runtime.js)
- `createSettingsNormalizationRuntime(dependencies)`: creates normalization/sanitization runtime for shared settings and tunnel helper logic.
- Returned API:
  - `normalizeDirectoryPath(value)`
  - `normalizePathForPersistence(value)`
  - `normalizeSettingsPaths(input)`
  - `normalizeTunnelBootstrapTtlMs(value)`
  - `normalizeTunnelSessionTtlMs(value)`
  - `normalizeManagedRemoteTunnelHostname(value)`
  - `normalizeManagedRemoteTunnelPresets(value)`
  - `normalizeManagedRemoteTunnelPresetTokens(value)`
  - `isUnsafeSkillRelativePath(value)`
  - `sanitizeTypographySizesPartial(input)`
  - `normalizeStringArray(input)`
  - `sanitizeModelRefs(input, limit)`
  - `sanitizeSkillCatalogs(input)`
  - `sanitizeProjects(input)`

Persistence path normalization (`normalizePathForPersistence` / `normalizeSettingsPaths` / `sanitizeProjects`, reached via the `readSettingsFromDiskMigrated` migration and `persistSettings`) resolves symlinks with `realpathSync` and, on case-insensitive filesystems (`win32`, `darwin`), also recovers the on-disk casing of each path component via `readdirSync` (exact-name match preferred so case-sensitive volumes are never rewritten). `realpathSync` alone does not report on-disk casing on these volumes, so without the readdir step a project stored with the wrong case would never match the real-case `directory` the Pi host reports for its sessions (issue #1913). A corrected path is flagged `changed` and written back to `settings.json`. A path `realpathSync` cannot resolve (missing, no permission) is kept exactly as stored, so case recovery can never swap in a different existing sibling. On macOS only `/` separates components; a backslash is a legal name character. Every settings read runs `sanitizeProjects` three times, so one pass over the project list reads each directory at most once: projects share their ancestors, and reading `/`, `/Users` and the rest again per project made a 71-project settings read about 1,280 synchronous readdirs (#6084). The listings live only for that one synchronous pass, so a later read always sees the disk as it is; a longer-lived cache would need invalidation on a case rename and was not needed once a pass reads each folder once.
