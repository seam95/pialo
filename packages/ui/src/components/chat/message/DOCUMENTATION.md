# Chat messages

## Ownership

This module owns message bodies, transcript notices, selection menus, quote
highlights, attachment previews and message exports. `body/` composes message
actions and renderers. [Message parts](parts/DOCUMENTATION.md) owns individual
part rendering and tool rows; the neighbouring timeline owns virtualization,
turn projection and scroll-follow policy.

## Invariants

- Quote highlights use the CSS Custom Highlight API without modifying rendered
  Markdown. Each column publishes and removes only its own marks; named browser
  highlights merge all owners because several columns can share a document.
  待发送的聊天引用和已发送用户消息里的聊天引用都保留强调色下划线，已发送引用由 `useSentQuoteMarks` 以只读标记发布。
- 待发送引用在 `ChatQuoteHighlightLayer` 中通过 `quoteCapsulePlacer` 在滚动容器内挂载绝对定位的编号胶囊叠加层；胶囊点击或鼠标悬停直接打开对应的 `ChatQuoteMarkPopover`，叠加层自身 DOM 变更被 `MutationObserver` 忽略以避免重排循环。
- 只读（已发送）引用支持鼠标直接点击下划线打开评论浮层，浮层隐藏编辑与删除按钮并提供“跳转到用户消息”操作（按需加载历史并滚至所属用户消息）。
- The highlight layer owns hover, popover and scroll-follow state so highlight
  activity does not re-render the chat column. Streaming mutation observation
  covers marked messages and row mounting, avoiding unrelated live text.
- Revealing a quote uses the timeline controller to release live follow and
  mount virtualized rows. Page frames and lazy Markdown can appear later, so
  resolution waits for them. Long answers advance through their mounted slices
  after releasing the first-row navigation hold to avoid competing scrolls.
- Desktop mark popovers wait for a resting pointer and remain open across the
  corridor between mark and popover. Position checks cross portals reliably.
  Touch taps ending a selection leave it to the selection menu. Page marks use
  click reports because the host cannot observe the pointer inside a frame.
- A page can be inline and full screen at once. The most recently registered
  frame answers reveals, and a page opens only popovers for its own marks.
  Full-screen menus and popovers portal inside the modal to escape its inert
  outside content.
- Only one page selection is active. Dropping the tracked selection clears its
  frame highlight without echoing another selection report. A column removing
  its marks leaves every other column's marks intact.
- A selection spanning long-answer rows belongs to the row where it starts.
  Quote anchors count the entire message text across slices. Page anchors count
  the page's own text and retain the source message and render-part identity.
- Captured quotes survive native selection collapse while a comment input or
  its voice overlay owns focus. `TextSelectionMenu` reads
  `TimelineRowContext.onCommentHold` (safely absent outside `TimelineList`, such
  as the BTW panel), records the spanned `step:<messageId>` or
  `step:<messageId>:<slice>` row keys immediately before clearing native
  selection in desktop and mobile comment entry, and clears them in `hideMenu`
  and unmount cleanup. Mobile composer comment mode keeps the quote until
  attach, cancel or a scope change; changing sessions or starting a new draft
  closes the menu even when no selection event fires.
- `AssistantMessageBody` uses `slice?.endsMessage ?? !slice?.to` to decide where
  message files, errors and footer controls render, keeping them off indented
  standard-mode group child slices and preventing trailing hidden work from
  hiding them.
- Attachment focus belongs to the column's composer before comment images are
  attached. Images from an abandoned comment never enter the composer.
- Hidden user continuations are determined by display normalization, keeping
  neighbouring visible turns continuous. Linked-item display parts preserve
  their context identity and stay client-only; their backing data stays outside
  the ordinary file shape. Provider descriptor changes refresh chip labels.
  文件行区间去重仅在消息确实包含代码评论时才读取文件附件 URL，避免在无评论时把大体积内联图片 `data:` URL 放入 `Set` 做哈希而在 V8 中摊平字符串。
- 当同一条用户消息已携带同名文件时，`normalizeUserDisplayParts` 会隐藏对应的已保存副本说明（`File saved on disk: [name](path)`，由 `savedFileNoteText` 生成并带有 `PATH_NOTE_MEDIA_TYPE` 或经 `withRestoredPathNoteMarker` 还原），避免消息气泡重复显示附件卡片；独立存在的路径说明（替代模型无法直读的文件）保持显示。仅在存在同名已携带文件时才解码匹配的 `text/plain` data URL，避免解析大体积内联附件。
- Message comparison includes tool output, synthetic shell-action state and
  compaction summaries, so streamed state changes reach memoized rows.
- 用户消息操作栏的编辑按钮属于当前聊天列，编辑目标使用持久化的树节点 ID；实时消息尚未带节点 ID 时在提交前重新读取。
- 用户消息操作栏的回退按钮（桌面图标按钮与移动端操作菜单项）仅在非 `peek`、可编辑且存在 `sessionId` 时展示，点击后懒挂载轻量确认弹窗，回退范围和磁盘文件保持不变的说明收在标题旁的 `SettingsInfoHint` 中，并保留 `sr-only` 的 `DialogDescription` 供读屏朗读；确认后按消息 `entryID`（缺失时通过 `piClient.getSessionMessage` 补查）调用 `piClient.navigateSessionTree`；仅当未取消且当前输入框草稿为空时将返回的 `editorText` 追加到草稿，随后通过 `messageLoader.replaceBranchHistory(target, 500)` 刷新分支历史。每次异步返回后核对 `captureRuntimeInstance()`，出错时保留弹窗并弹错误提示。
- A fork action appears only on a completed assistant reply whose finish is not
  `tool-calls`, outside peek surfaces. The dialog prefills the source title plus
  one ` (fork)` suffix and sends a custom title only after the reader edits it
  to non-empty text; the server otherwise reads the latest source title when
  the fork is confirmed. The fork explanation sits behind the `SettingsInfoHint`
  next to the title, with the same text kept as a `sr-only` `DialogDescription`
  for screen readers.
- 图片查看器分为桌面/平板缩放卡片（`ImagePreviewCard`）与手机全屏查看器（`ImagePreviewPhone`）两种视图，通过 `useTabletLayout()` 分流；多图时在下一帧延迟渲染缩略图胶片条（`ImagePreviewStrip`），由 `IntersectionObserver` 按视口可见范围触发解码，全局并发上限 3 路且单张源像素上限 1 亿。
- 图片预览测量结果按 URL 归属；单张图片与受保护字节上限为 50 MB / 1 亿像素，超出后显示过大提示。受保护图片和 `/api/pi/images/...` 引用经 `normalizeGalleryItem` 自动标记为 `protected` 并由 `useGalleryImageLoads` 按需通过 loader 拉取字节（手机模式同时预拉相邻两张），运行时端点切换前自动中止并清空缓存。
- Escape 与移动端返回层接入 `usePreviewDismissLayer(open, close, stepBack)`：放大状态下先回退至适应窗口并复位手机工具栏，已处适应状态时再关闭灯箱；`closeAllBackLayers()` 直接走 `onDismiss` 跳过分步回退。桌面端在灯箱打开期间接管 `pialo:zoom` 缩放命令，`useComposerAbortEscape` 在 `isImagePreviewOpen` 为真时重置中止计时器。
- 全局 `isImagePreviewOpen` 标志由 `ToolOutputDialog` 自身的挂载与显隐生命周期同步，打开时置为真，关闭、卸载或随 `KeepAlive` 会话隐藏时自动复位，调用方无需重复维护该标志。
- 纯空白或不含附件与提示来源的用户消息默认视为隐藏消息，不渲染空白气泡；带有文件附件或显式 `promptOrigin`（如计划模式提示）的消息仍保持可见。
- A quote popover's shadow belongs to the outer box that hugs its card. Keeping
  it off the backdrop-filter element preserves the card's matching radius.
- 图片下载与手持浏览器 Web Share 统一走 `usePictureActions`：读取条目自带的 `blob`、owner 提供的 `load`、`fetchPiImageBlob` 或内联 data/blob URL，不主动抓取任意远程 URL。导出几何与运行时保存契约见 [message parts](parts/DOCUMENTATION.md#turn-footer-copy-and-image)。
- 图片灯箱批注层（`ImagePreview` / `useImageAnnotation` / `ImageAnnotationCanvas` / `ImageAnnotationTools`）仅在可导出图片（已有 `blob`、非受保护的 data/blob 或同源 URL）上显示入口，以 SVG 矢量形式叠加在原始图片之上并维护 100 步撤销/重做历史。导出时将原图与序列化 SVG 叠加层绘入 Canvas，优先输出 PNG，超过 `MAX_INLINE_ATTACHMENT_BYTES` 时自动转为白底 JPEG 并按 0.8 逐级缩小直至落入限制；若导出过程中切图、关闭或信号中止，立即丢弃结果不污染草稿。批注副本通过 `useAnnotationDelivery` 附加到当前聊天列草稿并写入 `[文件名]` 引用（不自动发送）；存在未保存批注时切换图片或关闭灯箱会弹出保留/放弃/添加确认弹窗，而 `closeAllBackLayers()` 触发的强制离开会直接关闭以避免阻塞全局导航。Escape 在批注模式中按“确认框 → 文字输入 → 颜色面板 → 绘制中笔划 → 选中图形 → 脏状态确认 → 退出批注 → 还原缩放/关闭灯箱”逐层退回，输入法合成期间不拦截 Escape。
- 用户消息正文中已经以 `[文件名]` 或匹配附件名的本地路径链接 `[文件名](/path)` 引用的附件（包括文本附件与图片），顶部 `MessageFilesDisplay` 不再重复绘制卡片，统一通过正文或可见评论上下文中的可点击 chip 打开预览弹窗。未在可见正文或评论中引用的附件（以及仅出现在代码块或行内代码中的字面文本）仍显示在顶部卡片区。
- 划词工具栏的快捷回复组最多读取 5 条 `selectionQuickReplies` 预设（忽略空白文本项，全空时整组不渲染）。点击预设把选中内容与对应回复文本作为 `chat-quote` 草稿附加到当前聊天列的评论作用域并保留已有草稿和附件，绝不自动发送或入队；目标缺失、运行时不匹配或草稿槽已满时保留当前选区并提示错误。桌面端附加后聚焦输入框，移动端不主动拉起键盘且在 1 至 2 条时显示文字标签、3 至 5 条时改为等宽单行纯图标。
- 后台命令完成通知（`background-command-completion`）由 `BackgroundCommandNoticeRow` 与 `BackgroundCommandNoticeGroup` 渲染：连续 2 条及以上通知折叠为 1 行汇总（存在失败时标红显示失败计数，全部停止时显示已停止，否则显示已结束），展开后按左侧细竖线列出逐条结果；单条通知不套外层分组。收起态优先读取 `useBackgroundShellsStore` 中已缓存的命令首行、退出码与耗时，缺失时回退短 ID（如 `bg-9ea652`）并从原始文本提取退出码，完整 UUID 仅保留在 `title` 与展开详情中；展开态按需调用 `useBackgroundCommandOutput` 读取真实日志并复用 `BackgroundLogDialogContent` 查看完整日志，未读取到日志或记录已过期时回退显示历史原文。

## Decisions

### Why HTTP Mermaid sources use runtime URL classification

A Mermaid source URL can name the UI origin, the active remote server or an external host. `runtimeFetch` owns that distinction so active-server reads retain authentication even when the UI has another origin; external URLs keep their destination without runtime credentials. Inline data/blob image reads use `fetchBypassingRuntimeBridge`.

### 为什么图片灯箱拆分为桌面卡片与手机全屏双视图并延迟解码缩略图

桌面和平板需要围绕图片居中的悬浮卡片、标题栏缩放控件与快捷键，手机需要全屏沉浸、安全区、单击切换工具栏、邻页跟随滑动与下拉关闭手势。把两套布局拆成独立组件可避免在一个视图里堆积平台分支。缩略图条在首帧后挂载并仅对视口附近条目做 `createImageBitmap` 限流解码，防止多图会话在打开灯箱瞬间同时解码大图卡住主线程。

### 为什么受保护与 Pi 图片字节由 `useGalleryImageLoads` 统一管理

受保护图片无法直接作为 `<img>` 的 `src` 发送认证头或跨过运行时桥接，统一由 loader 拉取 `Blob` 并交由 `useBlobImageUrl` 复用对象 URL，可以在切图、关闭和切换运行时端点时集中中止请求并释放内存。

### Why selection overlays use text rectangles and not whole Range boxes

Comment focus removes the native selection, so the captured quote uses overlay
rectangles from text nodes merged per visual line. Whole Range rectangles also
include block boxes whose translucent overlaps create dark bands.

### Why selection placement uses the scroller and not the message bounds

The chat or BTW scroller bounds the menu so it stays away from the desktop drag
zone without covering the message's first lines. Placement prefers space above
or below the quote, hides while it is scrolled out of view, and remeasures when
editing changes the menu size. Whole-pixel coordinates keep text sharp on
non-retina screens.

### Why mobile comment focus is synchronous and not deferred

The editor mounts and focuses inside the tap's synchronous call stack because
iOS raises the soft keyboard only during that gesture. The visible composer's
scope is captured at the same time so later target changes cannot retarget it.

### Why quote capture waits for commenting and not every selection change

Anchoring reads the full message text. Capturing when the user commits to a
comment avoids repeating that work while they adjust the selection.

### Why animation choice is latched and not updated mid-transition

Virtualized history suppresses entrance animations while new content can animate.
The mount-time choice stays fixed because removing the wrapper mid-transition
cuts its translation short and makes the content jump.

### Why touch actions use sheets and not an always-visible row

Touch has no hover, and several minimum-size buttons push footer metadata onto
extra lines. Touch sheets reuse the pointer handlers; clipboard success uses a
toast because the sheet closes before a button can show its copied state.
Extension actions share one desktop menu to keep the hover row bounded.

### Why user expansion releases follow and not the sticky header

Expanding a regular prompt releases end-follow so its beginning stays visible.
A sticky turn header expands over its turn and keeps following the reply.
Only that header contains overscroll, since containing ordinary prompts prevents
wheel events from reaching the chat.

### Why user parts use positional keys and not optimistic part IDs

The server echo replaces optimistic part IDs. Positional keys keep the text
subtree mounted through that replacement, avoiding a blank frame and height jump.

### Why message containment avoids a compositor transform

The transcript scroller already has a compositor layer. Giving each message its
own layer with `translateZ(0)` adds GPU tiles without improving containment.

### Why full-answer images render source and not the visible row

A long answer can span several virtualized rows, and earlier text can be folded
or unmounted. Export renders every text part afresh so it includes the whole
reply and settled highlighting.

### Why plan dialogs mount lazily and not on every streaming message

The dialog first mounts when opened, then stays mounted for its closing
animation. Unopened dialogs add no rendering work to streamed messages.

### 回合改动卡片如何打开文件

每个完成的回合末尾都可以折叠显示改动文件。卡片标题汇总文件数和行数，
展开后再显示每个文件，让回复末尾的操作保持紧凑。

标题的打开按钮进入 Git 改动列表。文件行本身就是按钮，行内任意位置都能
打开文件，行尾不再重复一个按钮。Git 仍报告该文件有改动时，文件行打开对应的 diff，
并传入仓库相对路径。其余情况打开文件面板，通过会话目录解析出绝对路径。

### Why footer facts use measurement and not width breakpoints

The model name's actual truncation determines whether lower-priority facts fit.
Container breakpoints cannot account for name length, and clipping a wrapped
second line leaves holes. Refitting follows text, container and font changes;
unchanged renders avoid the forced layout.

### Why copied links use runtime identity and not every window's address

Desktop window addresses do not open their sessions elsewhere, so they copy
native deep links. Web copies its own address.

### 为什么用户消息中已被正文引用的附件和图片不显示顶部卡片

输入框以正文内的 `[文件名]` chip 作为附件引用和删除入口，发送后正文与可见评论区里的 chip 已提供完整的点击预览能力（文本附件打开内容弹窗，图片打开图片预览弹窗）。在顶部再画一份卡片会让同一个文件或图片在气泡里重复出现两遍。只在渲染层过滤顶部已引用附件，而不改写原始文本和草稿，可以避免破坏句中引用、编辑重发与草稿恢复，同时让未被引用的旧消息或无正文引用附件继续显示在顶部卡片区。

### Why dynamic diff previews use unified and not split layout

A chat preview's column is too narrow for side-by-side content. Dynamic layout
therefore resolves to unified, matching the walkthrough.

### 为什么后台命令通知使用独立行和分组组件

`ReasoningTimelineBlock` 会把正文前 80 个字符拼接在右侧作为摘要，导致标题旁重复出现写给模型看的英文原句和完整 UUID，而且每条通知都会各自占满一行。使用独立的 `BackgroundCommandNoticeRow` 和 `BackgroundCommandNoticeGroup` 可以去掉重复摘要、把连续多条通知折叠成符合活动行样式的一行汇总，并仅在展开单条时按需拉取宿主日志。


## Web fonts in an exported message image

### Ownership

`lib/fontLoader.ts` prepares the export stylesheet: it waits for the document's font faces under a deadline and collects the `@font-face` rules whose families the exported node actually uses. A face the app loaded through the FontFace API is recorded when it loads, because the API exposes no source URL afterwards. `imageExport.ts` passes that CSS to `html-to-image` as `fontEmbedCSS` instead of letting the library walk every stylesheet.

### Invariants

- Font preparation never blocks the screenshot past its deadline; a timeout or failure exports with the fonts that are available.
- Only rules used by the exported subtree are inlined, and all copies are deduplicated by rule text. A stylesheet rule wins over a recorded FontFace rule for the same family and weight.
- A font rule in a nested group rule is found, and a cross-origin stylesheet that throws on `cssRules` is skipped.

### Why the rules are collected instead of letting the library fetch every font

The library's default pass reads every stylesheet and fetches every font it finds, so an unrelated CDN face could delay or fail the export. The exported message uses a few families, and naming them keeps the screenshot faithful without the extra requests.

## 可视化页面的引用注册

内联可视化帧以稳定键 `${messageId}:viz:${refIndex}` 注册到 `pageQuoteBridge`，并由 `ChatQuoteHighlightLayer` 统一把引用标记同步给所有已注册页面。全屏镜像帧不注册；关闭弹窗只销毁镜像自己的 `MessagePort`，内联注册、引用高亮和内联高度都保持不变。
