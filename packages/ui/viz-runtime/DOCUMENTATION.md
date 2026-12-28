# iframe 壳运行时（`packages/ui/viz-runtime`）

## Ownership

本模块是**在沙箱 iframe 内执行**的运行时代码，不属于 React 应用，也不在 `src/` 之下。

- `shell-runtime.ts` 负责 `[data-tooltip]` 工具提示、标签切换、`.viz-carousel` 变体轮播、`[data-lucide]` 图标替换、裸 `table` 的 `.tr-table` 滚动包裹与浮层越界修正。
- `shell.css` 负责 iframe 的基础排版、滚动条、工具提示、标签、轮播、mockup、`.tr-*` 组件、卡片布局和原生控件的主题外观。
- `standalone-host-bridge.ts`：独立导出（单文件 HTML）里代替宿主存在的最小桥：标记 `data-pialo-standalone`、外链新窗口打开，并提供 `window.pialo.widgetState` / `setWidgetState`（只更新内存并派发 `pialo:set_globals`）；在 iframe 中什么都不做。
- `theme.ts`：从宿主 CSS 变量读取图表调色板与动画偏好，并在 `pialo:set_globals` 或 `#pialo-viz-theme` 变化时通知订阅者。
- `tweak.ts`：`@pialo/viz/tweak` 源码。`Tweak` 把一个 mockup 容器的滑块、取色器、开关与下拉框注册给宿主面板，接收 `tweak-preview` 并把值写回普通对象；通过 `MutationObserver` 上报 `.viz-carousel` 变体的可见性。
- `widgets/`：`@pialo/viz/widgets/*` 的源码。`flame-chart-model.ts` 负责火焰图的样本合并与耗时统计，`flame-chart.ts` 注册 `<viz-flame-chart>`；`waterfall-model.ts` 负责请求瀑布的时间标尺、阶段分段与关键路径，`waterfall.ts` 注册 `<viz-waterfall>`；`stack-trace.ts` 注册 `<viz-stack-trace>` 并拥有堆栈折叠、源码上下文与精简复制；`calendar.ts` 注册 `<viz-calendar>` 并拥有日/周/月布局、重叠分列、全天事件与键盘导航；`widgets/theme.ts` 是微件共用的主题读取器。
- `charts/`：`@pialo/viz/charts` 的源码。`element.ts` 拥有 `<viz-chart>` 与 `mountChart`，`specToOption.ts` 把已校验的 `SingleChartConfig` 转成 ECharts option，`seriesDefaults.ts` 拥有柱状图数值标签与瀑布图期末合计柱，`formatValue.ts` 格式化数值与单位，`themeAdapter.ts` 把 CSS 变量解析成具体颜色，`echartsRegistry.ts` 按需注册图表与组件，`echartsView.ts` 管理实例生命周期，`index.ts` 是构建入口并注册元素。
- 构建入口、CSP、`data:` `importmap`、`MessagePort` 握手与文档装配属于 `packages/ui/src/components/chat/visualization/` 和 `packages/ui/src/lib/pi/visualize-assets.ts`；本目录只提供被装配进 `srcdoc` 的字节。

## Invariants

- **不引入 React、不访问网络、不依赖宿主存储。** 代码在 `sandbox="allow-scripts allow-forms"` 且不带 `allow-same-origin` 的文档里执行，网络被 CSP 锁成 `connect-src blob: data:`。
- **不用定时器和动画帧。** 仓库的 `pialo/no-timers` 覆盖 `packages/**`；选中、延迟与节流都不在这里做，事件处理和 `MutationObserver` 足够。
- **独立导出的状态只活在内存里。** 没有宿主可持久化，`setWidgetState` 校验输入后更新内存并 resolve `true`，刷新页面即丢失；它不抛异步错误，也不会尝试访问不存在的端口。
- **`standalone-host-bridge.ts` 必须保持为无 `import`/`export` 的经典脚本。** 构建产物会被直接放进独立导出文档的 `<script>`（不是 `type="module"`），出现任何模块语法都会让导出的文件语法错误。
- **`shell.css` 的组件规则全部在 `@layer pialo`；`@layer base` 只放 `:root` 回退变量。** 装配时主题样式先于壳样式进入同一个 `pialo` 层，回退必须留在更低的层，否则会覆盖注入的主题；独立导出没有注入主题，只靠这里的回退。
- `.nav[role="tablist"]` 和 `.tabs[role="tablist"]` 共用样式与交互。直接子按钮用 `role="tab"` 和 `aria-controls` 指向面板，片段用 `aria-selected`、`tabindex` 和面板的 `hidden` 声明初始状态。点击、左右方向键、Home 和 End 跳过 `disabled` 与 `aria-disabled="true"` 的按钮。左右键随阅读方向切换，到边界停下。
- `.viz-grid` 按可用宽度分列，`.viz-controls` 让表单控件在窄屏换行。`.stat` 的直接子元素 `span` 显示小标题，`strong` 显示使用等宽数字的大号数值。
- **轮播升级幂等。** 已带 `data-viz-carousel-ready` 的节点不再插入工具栏；切换变体只切 `hidden`，从不摘除节点，表单状态在变体之间存活。
- **图标只替换精选子集。** 未知的 `data-lucide` 名字保持原占位节点不动；已是 SVG 的节点不重复替换。
- **裸元素默认样式全部是 `:where()` 且位于 `pialo` 层。** 片段作者的 `<style>` 不在任何层，天然胜出；Tailwind 工具类在 `utilities` 层，同样胜出。壳自带的按钮组件（`.tr-button`、`.tr-option`、`.tr-segmented > button`、`.viz-carousel-step`、`.tr-chat-quote-capsule` 与 `[role="tab"]`）显式排除在按钮裸规则之外，其他 `.tr-*` 规则的特异性也高于 `:where()`。只剩零特异性还不够：组件没有声明的属性（如 `.tr-option` 的 `height`、`white-space`）会被同层裸规则补上，所以壳组件必须留在排除列表里。
- **表格包裹幂等且不替换 `table` 节点。** 只插入 `div.tr-table` 并把原来的 `table` 移进去，已有 `.tr-table` 祖先的表格跳过，挂载后插入的表格由 `MutationObserver` 补包。
- **构建产物单文件。** 每个入口不产生 `chunk-*.js`，也不保留相对 `import`：`data:` `importmap` 无法解析相对路径。`vite.viz-assets.config.ts` 在 `generateBundle` 阶段直接报错。
- **`<viz-chart>` 不要求片段自己 `import`。** 装配层与 `check-viz --export` 在片段出现 `<viz-chart>` 开标签时补上 `@pialo/viz/charts`，并在壳运行时之后注入预导入脚本；模块表里没有 charts 时不注入。
- **图表颜色只从宿主变量派生。** `charts/themeAdapter.ts` 在每次绘制前用 `getComputedStyle` 读取 `--viz-series-1..6`、`--foreground`、`--muted-foreground`、`--border`、`--card` 与 `--font-sans`，ECharts 拿到的是具体颜色值；配置里的 `colors` 是显式覆盖，不是默认色。
- **主题热更只触发重绘，不重建文档。** 图表订阅 `pialo:set_globals`，同时观察 `#pialo-viz-theme` 的文本变化；`pialo:set_globals` 尚未送达时，样式观察仍然保证主题生效。两种信号合并为一次微任务重绘。`prefers-reduced-motion: reduce` 时所有动画关闭。
- **非法图表配置在元素内降级。** `<viz-chart>` 用 `validateChartConfig` 校验输入，失败时渲染 `[role="alert"]` 并派发 `viz-error` 事件，绝不向页面抛出未捕获异常；同一份错误只派发一次，主题重绘不会重复派发。
- **会重排的 series 用 rawIndex 回查原始行。** 饼图排序、ranking 排序、heatmap 跳过 `null`、分组图按类目合并后，`dataIndex` 不再等于原始行下标；这些数据项带 `rawIndex`，tooltip 用它取行。直方图、箱线图、热力图与桑基图直接读参数自身的计数/五数/坐标/链路值。
- **`var()` 颜色在交给 ECharts 前解析。** zrender 的 SVG `fill` 与 Canvas `fillStyle` 都不解析 CSS 变量；`ResolvedChartPalette.resolveColor` 用宿主元素的计算样式把 `var(--token)` 变成具体颜色，主题变化时重新解析。
- **散点数据项也带 `rawIndex`。** ECharts 的 `dataIndex` 在按 `series` 分组后是组内索引，两个散点又可能落在相同坐标上；每个散点数据项携带 `rawIndex`，tooltip 与其它分组图一样用它回查原始行，而不是按坐标猜行。
- **`viz-error` 的 detail 固定为 `{ message, errors }`。** 图表与四个微件都用同一形状；`errors` 是逐条消息，`message` 是给宿主日志用的合并文本。成功渲染后错误签名重置，同一错误在修复后再次出现会重新派发。
- **网格用 `outerBoundsMode: 'same'` 容纳轴标签。** `containLabel` 在 ECharts 6 已弃用，未安装 `LegacyGridContainLabel` 时每次绘制都报错并忽略标签防裁切；带网格的图表统一经 `gridOf` 生成网格。
- **轴触发的 tooltip 列出该轴位置命中的全部分组。** 多个系列同时命中时输出类目标题和每个系列的名称与数值；只有一个命中时回退到整行文本，`tooltipFields` 仍随之显示。直方图的频数是样本个数，不套 `valueFormat`。
- **跨零的区间由 custom 系列直接画。** 瀑布图的每一步是「变化前到变化后」的区间，不确定带是相邻两点之间的梯形，都由 `renderItem` 按坐标画矩形或多边形，不经堆叠：ECharts 把一个堆里的正负值分别累加，堆叠表达不了从负到正的区间。箱线图 tooltip 取 `param.value` 的后 5 位，因为 ECharts 6 在第 0 位放类目下标。
- **`null` 是缺口。** 折线、面积与散点的 `null` 保持为空点，`connectNulls` 固定为 `false`；零值仍然是 `0`。
- **单图与对比图的高度来源不同。** 单图使用配置的 `height`（校验层已限制在 120 到 800），对比图的子图填满外层网格；窄屏下网格回落为单列。
- **火焰图只在相邻样本的整个调用栈相同时合并。** 仅相同栈帧相邻并不足以合并：栈里任何一层不同都意味着调用路径变了，块必须在那一层断开。`startMs` 是累计样本时长，空栈只计入 `idleMs`，不生成块。
- **火焰图上限固定。** 20,000 frames、20,000 samples、单栈 128 帧、总栈条目 100,000；任一超限或栈引用未知 frame 时，`<viz-flame-chart>` 在元素内显示错误并派发 `viz-error`，`ready` 为 `false`。
- **火焰图的输入错误按字段独立保存。** 非法的 `frames` 或 `samples` 各自记录，随后对另一字段的合法赋值不会清除它；只要任一字段仍非法，`ready` 为 `false` 且错误卡保留。
- **火焰图数据结构变化时重建 DOM。** `frames` 或 `samples` 重新赋值后，画布高度、totals 列表和搜索框一起重建，搜索词与焦点保留；只有主题、缩放或搜索变化时才复用现有 DOM 重绘。
- **火焰图块内文字按对比度选色。** 深色字 `#111827` 与白字分别对块背景计算 WCAG 对比度，取较高者；非 hex 的系列色先交给浏览器规范化成可解析颜色。
- **火焰图的视图状态只通过属性触发重绘。** `.viewState` 恢复 `startMs` / `endMs` / `query` / `selectedFrameId`，用户缩放、平移、搜索或选择帧后派发 `viz-state-change`；程序化赋值不回发事件，避免宿主与元素互相触发。
- **请求瀑布按 `startMs` 排序并共用一条时间标尺。** DNS/TLS/TTFB/Download 从 span 起点依次偏移，阶段总和不得超过 span 时长；负时长、未知父级或同 id 重复都会让整个模型被拒绝。关键路径从结束最晚的根 span 开始，每层选结束最晚且起点不早于当前 span 的子节点。标尺作为 sticky 表头放在同一个滚动容器里，纵向滚动条出现时标尺与行一起变窄，网格列始终对齐。 恢复 `.viewState` 只重新套用过滤与选中，不重建模型。
- **调用栈默认折叠连续的框架帧。** 连续 `vendor: true` 帧合成一个可展开分组并显示数量；单个框架帧保持可见。应用帧点击后展开该帧的 `context.lines` 并高亮 `context.errorLine`；`causes` 以“Caused by”链展示，精简堆栈排除框架帧。 替换 `frames` 会清空展开分组与选中行，因为两者都是旧数组的下标。
- **日历按周一起始的本地日期布局。** 日视图 1 天、周视图 7 天、月视图覆盖完整自然周（最多 42 天）；重叠的定时事件按贪心分列，同一列内不重叠；全天事件只进入顶部全天栏，不再出现在定时区。 全天事件结束在起始日当天（`end === start`）时仍算这一天，不因区间为空被丢掉。
- **日历键盘导航只移动焦点日期。** 左右方向键移动 1 天，上下方向键移动 7 天，每次移动派发 `viz-state-change`，携带 `date`、`view` 与当前选中事件；视图切换与事件选择同样派发该事件。日期移动重建 DOM 后焦点回到日历元素本身，连续按键仍然生效。
- **`Tweak` 的通信只走宿主桥。** 构造时读取 `window.pialo.tweak`；没有桥（独立导出、测试或未装宿主）时 `supported` 为 `false`，所有链式调用直接返回 `this`，不校验也不抛错。
- **`Tweak` 的上限在沙箱侧先拦一次。** 单容器 12 个控件、单 select 12 个选项、单页 64 个容器、单次注册 16 KiB；超限抛 `RangeError`，初始值类型或范围不符抛 `TypeError`。`addControl` 先按加入后的完整载荷校验 16 KiB 再改目标，任何注册异常都会把新控件与 `target[prop]` 一起恢复。宿主随后用 `validateTweakRegistration` 再校验一遍。
- **目标属性必须是自有且非保留键。** `addSlider` / `addColorPicker` / `addToggle` / `addSelect` 拒绝 `__proto__`、`constructor`、`prototype` 以及原型链上的属性，避免把值写到页面共享对象上。
- **容器标识与变体名受契约长度约束。** 容器 `id` 截断到 60 字符，给 `:11` 后缀留出空间；轮播变体名截断到 120。截断后仍不合法或重复时退回 `group-N`。
- **预览先写目标再回调。** 收到 `tweak-preview` 时只更新预览里出现的控件，缺失的控件保持页面当前值；只有整份预览为空（对比原版）才把所有控件恢复为初始值；重置时宿主把初始值写进预览，页面据此逐项恢复。确实变化时才调用一次 `onChange`；`onChange` 抛出的异常由引导脚本的 try/catch 吞掉，预览与后续注册不会因页面回调失败而中断。`addControl` 在“先收到预览、后添加控件”的路径中把 `applyPreview` 放进同一个 try，回调抛错时连同刚加入的控件一起回滚。非法预览值被忽略，不会把目标写成宿主没确认的类型。
- **变体可见性由 DOM 观察得出。** 只把 `.viz-carousel` 的直接 `[data-variant]` 子元素当作变体，命中的子元素及其祖先带 `hidden` 即不可见；`.tr-button[data-variant]` 这类嵌套按钮不参与判断。`MutationObserver` 观察 `hidden`，只有 `(visible, activeVariant)` 确实变化且已有控件时才发 `tweak-update`。
- **壳内文案是英文硬编码。** iframe 不加载宿主 i18n，chart 错误标题、微件按钮、搜索占位与 tooltip 文案都随资产发布；这与一期 `shell-runtime.ts` 的 “Previous variant” 等标签一致。宿主界面文案仍走 `visualize.i18n.ts`。
- **主题变量缺失时有兜底色。** 独立导出单文件、测试或不完整主题下，图表与火焰图使用一小组固定兜底色，避免透明系列或黑块；宿主变量存在时始终以变量为准。
- **内联滚动容器不阻断滚动传递。** `html`、`.viz-mockup` 与 `.tr-table` 不设置 `overscroll-behavior`，只在独立导出的 `html[data-pialo-standalone]` 上保留 `overscroll-behavior-x: none`。
- **微件不新增共享打包模块。** 每个 `@pialo/viz/*` 资产必须单独成文件，两个入口共享一个模块会生成 `chunk-*.js`，而 `data:` `importmap` 无法解析它；主题读取器因此按 bundle 族各存一份。
- **图例只在多系列时出现。** `line`、`area`、`bar`、`scatter` 的 `names.length > 1` 才设 `option.legend`；单系列时网格顶部从 24 降到 8（有标题再加 `TITLE_HEIGHT`）。不确定性带不计入图例。
- **柱状图默认显示数值标签。** 竖柱在 `top`、横柱在 `right`，文字用 `valueFormat` 格式化；`valueLabels: false` 关闭；堆叠柱只在栈顶系列上显示，`labelLayout.hideOverlap` 隐藏放不下的标签。
- **没有 `total` 行的瀑布图在类目轴末尾合成一根合计柱。** 值为最后一步的 running 累计，颜色与合计行一致，标签取 `totalLabel ?? "Total"`；tooltip 直接输出标签与合计值，不走 `rawIndex` 回查。数据自带 `total` 行（`kind` 列标 `total`）时不追加。
- **饼图外侧标签收窄了边缘留白。** `label` 带 `edgeDistance: 6`、`overflow: "break"`、`width: 96`、`lineHeight: 14`，引导线 `length: 10`、`length2: 8`。不设 `edgeDistance` 时 ECharts 默认保留容器宽度的 25% 给边缘，两列并排的卡片里标签可用宽度为负，被截成省略号。

## Decisions

### Why the runtime is a versioned static asset and not inline source in the host bundle

同一个壳要装进多个 `srcdoc`，宿主按 `runtimeKey + version` 拉取一次并缓存；把源码直接编进主应用 bundle 会让每个前端路由都携带它，而且无法在服务端单独升级。版本目录同时保证 `Cache-Control: immutable` 下的旧缓存不会被新构建悄悄覆盖。

### Why the shell keeps its own CSS file and not Tailwind-in-JS

模型片段可以用 Tailwind 工具类，但壳自己的组件（工具提示、标签、轮播、`.tr-*`）必须在不运行 Tailwind 的独立导出里也成立。壳样式是静态 CSS，随版本一起产出；Tailwind 浏览器编译器只负责片段里的工具类。

### 滑轨填充为什么跟随原生滑块

脚本给 `input[type="range"]` 的 `value` 赋值时，浏览器不会派发 `input`，也不一定改写 HTML 属性。Firefox 用 `::-moz-range-progress` 绘制进度，Chromium 和 WebKit 用滑块的 `border-image` 向两侧延伸轨道，再由输入框裁切。这样初始值、拖动、键盘、脚本赋值、表单重置和动态插入都以浏览器的滑块位置为准。`dir="rtl"` 可写在控件或祖先上，填充从右端开始。

### 单选框为什么保留原生菜单

浏览器负责焦点、键盘选择、表单提交和无障碍语义。支持 `appearance: base-select` 和 `::picker(select)` 的桌面浏览器在视口至少为 360 × 240 CSS 像素时为普通单选 `select` 和 `select.tr-input` 的弹出列表应用主题。触屏、较小的 iframe、强制颜色模式和不支持这些样式的浏览器使用系统菜单，避免列表在 iframe 边界被截断。多选框、列表框与轮播选择器保留各自的交互。

### Why only a curated Lucide subset ships

`lucide` 的全量注册表是数百 KB。壳只内置工具提示、轮播和常见操作需要的十几个图标，其余图标由模型直接写内联 SVG；这样每个 `srcdoc` 的体积与解析成本可控。

### Why the carousel hides variants instead of unmounting them

变体是“同一屏幕的不同状态”，模型可能在变体里保留输入框、选中项和滚动位置。摘除节点会重置这些状态，因此轮播只切 `hidden`，并用下拉框和前后按钮驱动同一个索引。

### Why ECharts ships inside `charts.js` and not in the app bundle

ECharts 只在含有 `@pialo/viz/charts` 的片段里需要。把它编进主应用会让每个前端路由都携带数百 KB，而独立资产可以按需拉取、按版本缓存，并在服务端单独升级。`echarts/core` 加按需注册把包压到单个入口，`vite.viz-assets.config.ts` 保证没有相对导入，`data:` `importmap` 才能加载它。

### Why the palette is resolved to concrete colors before ECharts

ECharts 的 Canvas 渲染器不解析 CSS 变量，SVG 渲染器也不把 `var(--x)` 当成颜色值。图表必须在每次绘制前把变量解析成实际颜色，主题切换后重新解析；否则明暗主题切换会保留旧色或画出透明系列。

### Why grids use `outerBoundsMode` instead of registering `LegacyGridContainLabel`

ECharts 6 把 `grid.containLabel` 标为弃用，未安装 `LegacyGridContainLabel` 时每次绘制都在控制台报错并忽略标签防裁切，长的 Y 轴标签被截断。官方给 `containLabel` 的等价写法是 `outerBoundsMode: 'same'` 加 `outerBoundsContain: 'axisLabel'`，按真实标签布局，不再靠抽样估算；遗留安装项只是兼容桥，后续大版本可能移除，所以带网格的图表统一经 `gridOf` 走新写法。

### Why ranges are drawn by a custom series instead of stacked bars

瀑布图原来靠透明基座加正高度柱堆叠，不确定带靠两条线堆叠。ECharts 把一个堆里的正负值分别累加，累计值一旦为负，柱子就画到 0 以上，带也错位一个下界的高度。custom 系列的 `renderItem` 直接把「起点到终点」换算成矩形或梯形的像素坐标，跨零不需要拆分或平移，标签和 tooltip 还能拿到原始带符号值。代价是 `echartsRegistry.ts` 多注册一个 `CustomChart`，单测则用坐标桩执行 `renderItem` 来固定矩形与多边形的顶点。

### Why theme changes listen to both an event and a style mutation

沙箱里负责换主题的是引导脚本：它重写 `#pialo-viz-theme` 的文本，并派发 `pialo:set_globals`。只监听事件会把主题更新绑定在某个宿主实现上；只观察样式则拿不到 `prefers-reduced-motion` 的变化。两条信号都汇入同一个重绘调度，先到的那条生效，重复的那条被合并。

### Why the element normalizes typed configs through JSON

`validateChartConfig` 的输入是 `WireJson`（JSON 边界），而调用方手里的 `ChartConfig` 是带可选字段的接口，TypeScript 不把接口自动视为带索引签名的 JSON 值。元素在入口处做一次 JSON 往返，把两种输入统一成校验层能接受的形状；这也顺带拒绝了循环引用等不可序列化输入。

### Why widget assets are named `widgets-<name>.js` instead of living in a `widgets/` folder

`GET /api/viz-assets/:version/:asset` 只接受单个文件名，文件名里不允许 `/`，否则路由无法在拼接前证明路径没有越出资产根目录。`@pialo/viz/widgets/flame-chart` 仍然以裸模块名暴露给片段，`visualize-assets.ts` 把 `/` 换成 `-` 得到 `widgets-flame-chart.js`；Vite 入口使用同名，路由白名单与构建产物保持一致。

### Why bare controls are styled with `:where()` in the shell layer

壳要给裸的 `button`、`input`、`select`、`textarea`、`table` 一层默认主题外观，模型不写 class 也得到和宿主一致的样子。规则必须零特异性且留在 `@layer pialo` 内，作者的 `<style>`、Tailwind 类和同层的 `.tr-*` 组件才能各自保持优先级。被否掉的做法是 `button:not([class])`：模型给按钮加了布局类却没写颜色类时，按钮又退回浏览器默认外观，而 `:where()` 下布局类和默认外观可以并存。

### Why a single series drops the legend

图例只用来区分多个系列。单系列时它重复标题或唯一列名，还占掉 16 像素绘图区；`line`、`area`、`bar`、`scatter` 因此只在 `names.length > 1` 时设 `option.legend`，并把网格顶部从 24 降到 8。被否掉的做法是保留图例只调位置：它仍占一行，窄卡片里白白挤压图形。

### Why bars carry value labels and stacked bars only on the top series

柱顶数值省去对照 Y 轴的读图步骤；标签复用 `valueFormat`，单位与 tooltip 一致；`labelLayout.hideOverlap` 让 ECharts 按真实布局隐藏拥挤的标签。堆叠柱只在栈顶系列上显示，每段都写一个数会把柱子盖住。`valueLabels: false` 留给数值已写在旁边或表格里的场景。

### Why a waterfall appends its own total bar

瀑布图读者预期看到期末合计，模型却常只给增量行。没有 `kind` 列或没有任何 `total` 行时，`waterfallOption` 在类目轴末尾补一根合计柱，值为累计值；数据自带 `total` 行时不重复追加。被否掉的做法是要求模型自己补最后一行，那正是现状里经常缺失的部分。

### Why pie labels reserve less edge width

ECharts 默认把容器宽度的 25% 留给饼图边缘，96 像素宽的标签在两列并排的卡片里可用宽度为负，只剩省略号。把 `edgeDistance` 收到 6、标签宽度定在 96 并允许换行、引导线收到 10/8 后，窄卡片里仍能读出类别名。代价是极窄容器里标签与图形靠得更近。

### Why `tweak.ts` keeps its own contract constants

`vite.viz-assets.config.ts` 把 `@pialo/contracts` 指向 `contracts/src/vizCharts.ts`，只为图表入口准备；从 `tweak.ts` 导入 contracts 会把图表校验器整份打进 tweak 资产。控件上限与色值规则因此在这份单文件里再写一次，宿主用 `validateTweakRegistration` 做权威校验，两边的数值保持一致。

### Why the carousel visibility is observed instead of notified by the carousel

轮播只切换 `[data-variant]` 的 `hidden` 属性，不派发事件。`Tweak` 直接观察 `hidden`，既不要求模型改轮播实现，也不会在变体被脚本手动隐藏时漏报；观察范围是整个文档根，因为容器可能在任意层级。

### Why the theme reader exists once per asset family

Vite/Rollup 会把两个入口共同导入的模块抽成共享 chunk，而每个 `@pialo/viz/*` 资产都必须是零相对导入的单文件。把主题监听器分别放进 `theme.ts`（图表）和 `widgets/theme.ts`（微件）让两个入口都不产生 chunk。**这两份文件只包含 `watchVizTheme`，必须逐份同步修改**；`viz-runtime/theme.test.ts` 断言两者的导出符号集合相同，任何一侧新增或删除导出都会失败。三期新增 `@pialo/viz/tweak` 时，必须同时更新 `check-viz.mjs` 的 `SUPPORTED_VIZ_MODULES`、`vite.viz-assets.config.ts` 的入口和 `SKILL.md` 的模块清单。

### Why the flame chart merges only identical adjacent stacks

火焰图的块表示“这段采样时间里调用路径没有变化”。只比较当前帧会让父帧跨过子帧切换继续延伸，画出不存在的连续区间；按整个栈比较，块边界与样本边界一致，任何一层的切换都会断开。

### Why the overview strip and the detail canvas share one time origin

缩略条画的是整条调用轨迹，被缩放的主画布只画可见区间。两者若各自用「自己的」起点换算 x，缩略条上的高亮框就和主画布不同源：缩放后框跑到左边、宽度失真。缩略条因此固定用全量区间做分母，高亮框用可见区间的绝对时间换算，主画布则用可见区间做分母；行高也按 `maxDepth` 自适应，保证长轨迹在同一高度里显示完整层级。缩略条不画标签，因为几十像素的总高度里塞文字既读不出也盖住色块。

### Why both canvases scale by the device pixel ratio

画布的 `width`/`height` 属性是像素，`style` 是 CSS 尺寸。只设属性会把 CSS 尺寸放大成像素尺寸（高分屏上溢出），只设样式会让浏览器拉伸位图（Retina 上发虚）。两者都写：像素 = CSS × DPR，再用 `setTransform(dpr, 0, 0, dpr, 0, 0)` 让绘制继续按 CSS 坐标计算，缩放、命中判断和鼠标坐标都不用跟着改。

### Why replacing the flame chart samples resets the viewport

视口是两个毫秒数值，含义依赖当前数据集。换数据集后保留旧的 `endMs`，新轨迹若更短就只剩一条缝、若更长就被截断，用户看不到全貌。重建模型时清掉显式视口，让 `#visibleRange` 重新按整条轨迹算默认值；缩放与搜索这类只改视图的操作不碰视口。

### Why phase durations allow a nanosecond of slack

请求瀑布的阶段是用户按毫秒写的十进制小数，四个阶段相加的浮点和可能比总时长多出 1 ULP（例如 `0.01 + 0.2 + 0.68 + 0.11` 得 `1.0000000000000002`）。严格 `>` 会因为这种误差把一份合法输入判成「阶段超过总时长」。容差取 `1e-9` 毫秒：远小于任何真实测量精度，又足以吸收双精度舍入。

### Why overlapping calendar events share a fixed set of columns per day

把重叠事件按开始时间贪心放进最早结束的列，保证同一列内的区间不重叠、同一重叠簇使用同一列宽；如果每个事件各自计算列宽，两个重叠事件的宽度会相加超过 100%，在窄屏上互相覆盖。全天事件单独放在顶部栏，因为它们的持续时间以天为单位，无法与小时刻度共用纵轴。

### Why stack frames collapse runs instead of every vendor frame

一次错误里通常有几十个框架帧，逐个显示会把应用代码挤出首屏；按连续段折叠既保留了“这里有一层框架”的位置信息，也让用户能按需展开。单个框架帧不折叠，是因为“1 vendor frames”比直接显示那一行更占注意力。

### Why the dev server builds the assets on demand

开发时没有主 `vite build` 产出 `dist/viz-assets`，而模型片段的展示依赖真实产物（尤其是 `tailwind-browser.js` 与打包后的 `shell-runtime.js`）。`vite.config.ts` 的中间件在第一次请求 `/api/viz-assets/` 时按同一份 `vite.viz-assets.config.ts` 构建并缓存结果，改动壳源码后重启 dev server 即可，不需要记得单独跑一次构建。请求路径由 `vite-viz-assets-path.ts` 解析：先去掉 query string，再要求版本是 `x.y.z`、文件名是单个 `.js` 或 `.css`；生产路由由框架剥离 query，dev 中间件自己拿到的 `req.url` 带着它。

### Why the bundle keeps `preserveEntrySignatures: 'strict'`

`@pialo/viz/tweak` 是独立入口，页面按名字导入 `Tweak`。Vite 的库模式默认允许把没有被其他入口引用的导出裁剪掉，`tweak.js` 会变成一个空 chunk，页面导入后拿到 `undefined`。`strict` 保留入口的导出签名，代价是稍大的 chunk，换取页面拿到的模块与源码一致。

### Why `addColorPicker` accepts eight-digit colors but the panel drops alpha

页面可以写 `#RRGGBBAA`（CSS 支持），沙箱只校验它是合法色值并原样保存；宿主 `<input type="color">` 只支持六位十六进制，面板显示时归一化到 `#RRGGBB`。丢弃 alpha 发生在展示层，页面状态与模型看到的 diff 仍保留原值，避免一次预览就改写页面颜色。

### Why inline shell containers omit `overscroll-behavior`

Chromium 把任意设置了 `overflow: auto` 的节点视为滚动容器，哪怕内容在垂直方向没有溢出。`.viz-mockup` 上的 `overscroll-behavior: contain` 会直接掐断上下滚轮向聊天视口和全屏 iframe 的传递，导致长页面只能拖动滚动条；`html` 与 `.tr-table` 上的 `overscroll-behavior-x: none` 则会在触控板双指上下滑动带出哪怕 1 像素水平偏移时截断整次滚动。Pialo 宿主页面已经在根节点全局禁用回弹与横向翻页手势，因此仅在离线独立导出的 `html[data-pialo-standalone]` 保留横向边界限制。
