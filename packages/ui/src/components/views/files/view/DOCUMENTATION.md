# Files view composition

## Ownership

`FilesView.tsx` composes the file surface from this folder. Runtime adapters,
the tab store, shared editor helpers and artifact implementations remain owned
by their existing modules.

Each operation owns its state. Directory listing owns its request coordinator
and snapshots; file operations own create, rename and delete dialogs and
mutations; comments own selection and comment UI; tabs own selection and their
overflow observer. Saving, canvases, preview modes, editor configuration and
navigation each declare their state in their owning module. The loaded
document model holds the read baseline shared by opening, saving and freshness.

`FilesView` passes named domain dependencies explicitly. A consumer takes only
the part of each domain it uses, with no combined surface-state object.
File-kind derivation performs no reads, navigation or editor-panel effects.
Image-folder navigation owns its own listing, and pending navigation owns its
editor mask. Mobile keyboard clearance and editor shortcuts are independent
of pending line navigation.

The toolbar composes mode actions, source tools, clipboard feedback, speech,
open-in-app items and save status. The docked viewer composes rendered slots;
Markdown, HTML, source editing, tabs and the discard dialog have their own
render functions.

## Invariants

- Position memory retains coordinates only, without editor instances or file
  contents. Editor positions are read before DOM teardown collapses offsets;
  preview cleanup keeps the last scroll event's coordinates.
- 切换文件时，只要 `loadedFilePath !== selectedFile.path` 且不是同文件原地重命名（`pendingPathMoveRef.current?.to === selectedFile.path`），在 `fileError` 分支之后、`artifactPreview` 之前立即渲染加载占位，避免在新文件就绪前用上一份大文件内容驱动新文件类型的预览或编辑器。
- Local open-in-app actions exist only for paths on this machine. Remote hosts,
  including WSL, cannot hand their paths to this machine's default application.
- The unavailable-HTML action changes only the current file's mode. It cannot
  persist a code-first preference that follows the user to a direct connection.
- Markdown preview containers accept programmatic focus without entering the
  tab order, so their scoped find shortcut works after opening or clicking them.
  The find controls mount with the row even when their trigger moves into More.
- Mobile line comments collapse native text selection while the comment bar is
  open because the system copy/paste toolbar would cover it. The line-range
  decoration preserves the selected range; desktop keeps native selection.
- Git gutters accept an empty baseline only for a status-listed new file.
  Ignored and untracked-by-HEAD files can also return an empty original and must
  not appear wholly added. Refetch keys include the file's own status and branch,
  so unrelated status refreshes do not reload the baseline.
- Shiki token colors replace Lezer colors when enabled, while Lezer's language
  remains for indentation and folding. Competing highlighters cannot both color
  the same source.
- Phone search clears match options unavailable in its compact find bar, so a
  desktop option cannot silently narrow results without a way to change it.
- A file's freshness baseline advances only after an observed read. Unsaved
  text or draw.io edits and failed reads leave it pending. Text that becomes
  binary takes the full reload path so binary guards run before rendering.
- Known binaries never load as UTF-8 because a later autosave could corrupt
  them. 服务端返回 `X-File-Encoding: unknown` 的文本文件同样以只读模式打开并显示提示横幅，避免无法识别的字符在保存时被写回为替换字符；所有文本保存都携带读取时识别到的编码，服务端在磁盘编码已变化或出现目标编码无法表示的字符时拒绝覆盖。Enterprise mode shows draw.io XML because its external frame would
  receive document contents.
- Virtualized code-preview keys include worker readiness and row height. The
  worker becoming ready or metrics changing must remount the file because Pierre
  reads those inputs at mount; pending highlights cannot stay on the main thread.
- 未保存文本归属于各个文件，由 `editDraft` 同步到内存态的 `lib/fileDrafts`，保存成功后清除，重新打开文件时恢复覆盖读到的磁盘内容。从文件树、标签栏或行号跳转切换到其他文件时不再弹窗也不丢弃草稿；标签栏通过圆点标记存在未保存草稿的文件。重命名或移动文件时由 `filePathMoves` 联动迁移草稿路径，删除文件或目录时同步清理对应草稿。
- 只有关闭标签页才会放弃未保存文本，所有用户关闭路径（标签关闭按钮、右键关闭其他/左/右/全部、关闭快捷键、编辑器内关闭）都经过 `closeFilesKeepingDrafts`。程序化关闭（`closeContextPanelTabs`）会在没有其他项目面板打开同一文件时一并清理草稿；持有草稿的预览标签会自动固定，不会被下一次点击替换。
- 开启自动保存后，切换文件会先逐个写出滞留在其他文件中的草稿，关闭标签页会通过 `useFileDraftAutoSaver` 注册的保存器写出草稿并直接关闭，仅在写入失败或写入期间又有新输入时弹窗确认。同一文件的全部写入（包括编辑器保存与 draw.io 保存）通过 `queueFileWrite` 串行排队，且在轮到自己时读取最新草稿，防止旧写入覆盖新内容。
- The unsaved-change prompt stays modal without a separate Cancel action.
  关闭草稿标签页时弹窗会列出将受影响的文件名；画布修改驻留在画布中无法暂存到文本草稿，切离前仍先询问。Guarded save or discard permits one navigation without reopening the prompt.
- Hooks run unconditionally in the order shown in `FilesView`, including mode
  defaults before pending navigation.
- State, refs, effect dependencies, editor keys and lazy preview lifetimes
  survive the split unchanged.
- Docked and fullscreen render functions return the existing element trees.
  Exactly one guest canvas mounts, with its existing handoff and remount keys.
- `useActiveSessionPlanFile` 按当前运行时、当前会话 ID、规划状态（或运行中的评审）以及完整规范路径（`directory + planPath`）判定计划归属。只有活跃规划会话打开其自身绑定的计划文件时才显示 `PlanFileBar` 与 `PlanReviewDrawer`；插件关闭时，绑定页签仅保留运行中评审的停止入口，普通会话打开历史计划文件不会显示任何 Plan 操作栏。
- 文本读取（`GET /api/fs/read` 的 `X-File-Sha256`）与文本保存（`POST /api/fs/write` 的 `sha256`）返回原始字节的 SHA-256 哈希，并与 `loadedFileSha256` 一并受 `isCurrentLoad()` / `loadedFilePathRef.current === targetPath` 守卫保护；内容缓存命中时一并透传 `sha256`。保存完成、新鲜度轮询应用新内容或重新打开文件时，若当前会话处于 `planning` 状态会同步调用 `loadSessionPlan` 核对权威版本。未保存草稿优先保留，不会用新磁盘哈希配对旧预览或覆盖用户编辑。
- 从 Plan 状态条或主会话计划卡片打开计划文件时通过一次性 `pendingMarkdownPreviewPath` 提示在独立 effect 中将当前文件切至 Markdown 预览并立即清空提示，不修改全局 `localStorage['pialo:files:md-viewer-mode']` 默认偏好，也不触发其他文件类型的模式重置。
- `PlanFileBar` 与 `PlanReviewDrawer` 在 `FilesView` 中按普通渲染槽传给 `renderFileViewer` 与 `renderFullscreenFileViewer`（保持函数调用而非新增包裹组件，避免重挂载编辑器），且同一时刻仅在当前激活视图渲染一份；同时通过 `variant`（`card-footer` / `card-header`）、`leadingAction` 与 `placement`（`card`）复用至主会话 `SessionPlanCard`。评审和执行请求携带当前预览的 `expected`（含 `loadedFileSha256`）与 `expectedLeafId`；脏工作区弹窗（`PlanDirtyWorktreeDialog`）明确警告 `carry_all` 会移走原工作区未提交改动，选择后复用触发弹窗时的原始 `expected` 与 `expectedLeafId` 重发，`SESSION_CONFLICT` 不自动批准新版本，仅在返回 `ok: true` 且 `targetSessionId !== sessionId` 时切换会话。
- `PlanReviewDrawer` 默认勾选 `high` 与 `medium` 意见、不勾选 `low`，通过 `source: 'plan'` 追加到 `useInlineCommentDraftStore`，与已有划词批注并存且不覆盖输入框草稿；`rawFallback` 支持直接发送修订，运行态可通过 `openPiSubagentTab` 查看评审子智能体过程。
- The file position cache remains module-scoped and bounded to 100 entries.
- Runtime and directory guards still belong to the operation performing the
  read or write. Moving an operation does not change its authority.

## Decisions

### 为什么未保存文本按文件暂存且切换文件不弹窗

文件树、标签栏和行号跳转都直接更新标签页 store 而不经过编辑器回调，原本挂在编辑器选择回调上的未保存弹窗无法拦截这些入口，导致切换时静默丢弃草稿。将未保存文本按文件保存在内存 store 中，所有切换入口都能安全保留编辑内容，仅在关闭标签页且无处可回时才提示确认。

### 为什么暂存草稿优先于磁盘上的外部修改且仅保存在内存中

切回已有暂存草稿的文件时优先展示用户草稿，与当前打开文件存在未保存修改时新鲜度轮询不覆盖草稿的行为保持一致；开启自动保存后切离文件即刻落盘，冲突窗口极短。`lib/fileDrafts` 刻意不做持久化，页面刷新或重启应用仍按既有语义丢弃未保存内容，避免把源代码静默存入浏览器本地存储。

### Why render functions preserve the element tree

The docked viewer, fullscreen viewer and tree panel are render functions.
Adding component boundaries would change the editor's position in React's
tree and could remount it during a file or mode switch.

### Why state declarations precede the operations that use them

Opening, saving and freshness share the loaded document and draft. Canvas
handoff also calls saving through the existing ref. Their state declarations
run before those operations, in the module that owns each state, so the split
keeps that lifecycle without introducing a surface-wide state container.

### Why the keybind reads Markdown mode through a callback

The keybind registration precedes file-kind and preview-mode derivation.
Its callback reads those values only when a key is pressed, preserving the
original closure's evaluation time without moving the registration.

### Why lazy artifacts have a separate module

Lazy component identities are created once per module load. Keeping them out
of the preview hook preserves their lifetime and React Fast Refresh's
component-only module boundary.
