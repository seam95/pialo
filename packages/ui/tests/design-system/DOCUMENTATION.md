# 设计系统预览

## Ownership

这个目录拥有仅在开发期运行的设计系统预览。页面用真实组件展示设计规范、交互状态和合成数据，供改样式时快速检查一致性和布局变化。

`preview-environment.ts` 负责预览独立选择的主题、字号、缩放和语言，并把这些选择应用到预览文档。`server.mjs` 负责独立的 Vite 服务，`Preview.tsx` 负责工具栏和内容组合。`Foundations.tsx`、`Controls.tsx` 和 `Scenarios.tsx` 分别展示基础样式、共享控件和业务状态。正式应用入口、生产构建和产品设置不依赖这里。

`packages/ui/tests/design-system.browser.test.mjs` 是预览的浏览器验证入口。`scripts/perf/cdp.mjs` 提供浏览器启动与调试连接，网页样式仍来自由 `packages/ui/src/index.css` 引出的真实全局样式。

## Invariants

- 预览只读取仓库内置主题，不写入用户设置、自定义主题、会话或凭据。页面加载和切换期间只请求本机预览服务资源，不发起应用 API 请求。`SessionActivityIndicator` 示例会读取它自己的持久化 Zustand store；`dev:design-system` 和浏览器测试都绑定独立临时端口，使用与正式应用不同的 origin。不要把预览服务复用到正式应用的 origin，否则该示例会按该 origin 的本地偏好 hydrate。
- 主题、字号、缩放、语言和示例操作只影响当前预览文档。重载页面或另开预览页仍使用默认值，不改变正式应用偏好。
- 预览不建立第二套设计值表。颜色和字号从解析后的主题或真实样式读取，示例使用共享组件和真实文案。
- 示例使用稳定的外层标识，测试通过真实控件的标签和角色操作组件。不为产品组件增加测试专用属性。
- 预览服务自启自停，只绑定 `localhost` 的临时端口。验证失败时关闭浏览器和服务并清理临时配置目录。

## Adding an example

先在预览目录增加真实组件和必要的本地交互状态，再用 `data-example` 包住需要验证的区域。需要新增可访问名称时复用现有文案，技术标识保持原样。需要稳定截图时放在不影响交互和其他示例的区域，并避免实时数据、随机值或自定义字体。

运行 `bun run dev:design-system` 在浏览器中检查页面。运行 `bun run test:design-system` 验证主题切换、预览隔离、示例交互、触控尺寸和右到左布局。验证需要本机有 Chrome 或设置 `PIALO_TEST_CHROME`，缺少浏览器时直接报错。

## Visual regression

`packages/ui/tests/design-system.visual.test.mjs` 在固定桌面视口、默认字号和英语环境下截取四张局部图：浅色和深色的表单控件区，以及各自展开的菜单。图片只覆盖稳定区域，并请求减少动态效果后等待动画结束。`baselines/` 保存已审核的 PNG 和 `environment.json`；清单记录平台、架构、Chrome 版本、实际样式字族、视口、DPR、语言、根字号和字号比例。

运行 `bun run test:design-system:visual` 比对当前图片。环境一致时逐像素比较 RGBA 像素和尺寸；有差异时返回非零，并把期望图、实测图和差异图写入 `test-results/design-system/failures/`。环境与基线不同、缺少浏览器或缺少基线文件时明确报告未验证，不会显示为通过。

只有确认过的视觉变化才更新基线：先运行 `PIALO_DESIGN_BASELINES=record bun run test:design-system:visual`。该命令只把候选 PNG 和清单写入 `test-results/design-system/candidates/`，测试命令不会改写已提交基线。人工查看候选图后，只把认可的 PNG 和 `environment.json` 复制到 `baselines/`，再连续运行两次普通比对确认尺寸和像素一致。

## Decisions

### Why preview runs in a separate Vite entry

预览如果挂在正式设置页，会把大量合成数据、状态和样式带进产品启动图。独立入口直接引用同一份全局样式和组件，只在开发时加载，不改变正式路由或偏好存储。

### Why the preview uses built-in themes directly and not ThemeSystemContext

正式主题提供者负责跨窗口同步和写入持久化偏好。预览要证明组件在新主题下会正确重绘，同时不能改用户设置，所以它直接复用主题生成器和内置主题，在文档根上应用同样的变量与主题类。
