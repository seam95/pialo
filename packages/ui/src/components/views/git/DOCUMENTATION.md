# Git view controls

## Ownership

本目录拥有工作区 Git 状态控制器（`useGitWorkspaceController.ts`）、共享弹窗组合（`GitWorkspaceDialogs.tsx`）、窄栏折叠提交条（`CompactCommitBar.tsx`）、本地更改列表（`ChangesPanel.tsx`）、分支对比辅助、传输恢复卡片与提交图谱。桌面端统一的「更改」面板（`DiffView.tsx`）与移动端 `MobileChangesSurface` 复用这些控件；共享视图生命周期、仓库选择和对比范围见 [`../DOCUMENTATION.md`](../DOCUMENTATION.md)。Git 执行与传输契约属于运行时 API 和 `lib/gitOperationRecovery.ts`。

## Invariants

### Comparison references

- A comparison base must resolve to an existing ref and must differ from the
  current branch. A guessed `main` cannot make a comparison available by itself.
- Remote branch matching compares the whole branch name after the remote
  prefix. A suffix match would mistake `origin/feature/main` for `main`.
- The repository default read from `remote/HEAD` has authority over conventional
  branch-name guesses. It stays separate from the root worktree's current
  branch hint because those inputs answer different questions.

### Branch switching

- A dirty branch switch requires an explicit commit-or-revert choice before
  checkout, so local work cannot silently follow the switch or be lost. Cancel
  leaves the working tree untouched; an empty commit message uses the commit
  panel's generation pipeline.
- Merge and rebase run against a resolved commit. Choosing a remote target
  fetches that exact branch and resolves the updated tracking ref before integration.

### Recovery and repository resolution

- An unreadable repository shows Git's diagnostic and retry. Initialization is
  unavailable because failure to read a repository does not establish its
  absence. Home and disk roots also exclude initialization because a repository
  there would cover every file.
- A saved clone or repository transfer stays visible until it resolves. The
  recovery card reserves its space for failures and unknown outcomes, and the
  person can check or cancel it; the panel never repeats a transfer on its own.
- Nested resolution keeps loading while a discovered repository awaits
  selection or probing. An unsupported discovery runtime shows the plain
  not-a-repository state because retry cannot provide the missing capability.
- The repository picker includes a repository root even before its first
  commit, so selecting a nested repository does not remove the route back.
- Conflict resolution uses prompts from the repository's project even for a
  temporary worktree. Failure to read those prompts leaves the dialog open
  without opening a session or filling its input.

### Graph search

- A chosen branch or tag replaces the unfiltered `--all` history with that ref's history, and the lanes stay continuous. Content filters (text, author, path, date range, merge toggle) remove commits from the middle of that history, so the dialog draws a compact list instead of guessing lanes across gaps.
- A filter that matches nothing shows an empty state with a clear action. A request that fails shows the failure and a retry, never the empty state.
- 图谱使用服务端返回的续页位置追加提交。分支选项使用完整引用，菜单和触发器显示短名称。
- 搜索高亮与结果使用同一组筛选条件。图谱显示提交者日期，日期筛选按用户所在时区的日界线查询。

### Interaction and layout

- Revert actions require confirmation because they sit beside staging actions
  and an adjacent click must not discard work. Revert-all deduplicates paths
  shared by staged and unstaged groups.
- Prefetch starts at the first visible row, excluding overscan above the scroll
  offset, so offscreen files cannot consume the visible-path budget.
- Collapsed directory chains retain the deepest node's expansion key. A
  directory path's trailing slash remains meaningful to its displayed name.
- Mounted commit previews keep a live clock because the Git panel can remain
  mounted for hours.
- Integration cannot be cancelled or closed while its operation runs; its
  dialog remains available to show progress.

## Decisions

### Why qualified remote bases and not bare local names

The range API uses refs literally, so a bare base resolves to a remote-tracking
copy before a local branch. Explicit `refs/heads/` choices stay local, and refs
on other remotes are rejected because matching names can belong to different
projects. The shared base-selection precedence remains documented in the parent.

### Why a recovery card and not another progress indicator

The initiating control already shows a running transfer. The card reserves its
space for saved operations, failures and unknown outcomes, retaining the
operation ID so the person can investigate outside the app.

### Why a measured wrapper and not canvas intrinsic sizing

The history graph measures a plain wrapper and absolutely insets its canvas.
A canvas in flex flow contributes its default 150px intrinsic height and changes
the commit row's height. Reused parent lanes keep their vertical passing segment
through merge rows because dropping it breaks continuity between commits.

### Why positioned virtual rows and not flow stacking

Changed-file rows use their virtual offsets because variable-height flow rows
can drift from the computed total height before measurement. In tree mode,
line statistics stay visible beside a reserved action slot whose icons brighten
on hover or selection, so row geometry stays stable without hiding counts.

### 为什么提交列表增加细轨、前缀标签与行内代码芯片

`CommitComparisonSelector` 在保留完整提交信息 `textContent` 与键盘搜索契约的前提下，为列表左侧增加时间细轨与当前选中节点圆点，将 Conventional Commits 前缀渲染为低饱和语义标签，并把反引号包裹的路径或分支渲染为等宽浅底芯片，提升长列表的扫描效率。

### 为什么 `HunkActions` 展示短词标签与块计数

旧版仅有两个无字图标，难以区分块级暂存与丢弃入口。新版在胶囊内展示当前块序号、增删计数及紧凑短词标签，静息态隐藏以避免遮挡长代码行，悬停或按 `J`/`K` 聚焦时以不透明抬升表面呈现，同时保持原有 `aria-label` 与互斥禁用锁。

### Why retained input focus and not immediate form collapse

The phone's commit form stays mounted while focused even after its draft clears,
so typing cannot remove the field and keyboard. Commit input sizing runs in the
layout phase against a reset baseline to avoid mount flicker.

### Why visible identity failures and not hidden menu choices

Ineligible identities stay listed with the transport mismatch that explains the
choice. Identity and comparison menus scroll within their available popup height
because a low trigger and a growing list cannot assume space below the form.
