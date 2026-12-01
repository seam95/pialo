<div align="center">

<img src="docs/references/badges/pialo-logo-dark.png" alt="Pialo" width="96" />

# Pialo

### 跑在自己机器上的编码 agent 工作区

**Pi 运行在 Pialo 的服务进程里。桌面应用、浏览器界面和 CLI 都连接同一个进程，所以你在桌面上开始的会话，换到手机上还能接着用。**

本地优先 · 自带模型 · 桌面、Web、CLI

[![License](https://img.shields.io/github/license/seam95/pialo)](LICENSE)
[![Stars](https://img.shields.io/github/stars/seam95/pialo)](https://github.com/seam95/pialo/stargazers)

**[文档](#文档)** · [English](README.md)

<img src="docs/references/desktop_dark.png" alt="Pialo 桌面端" width="96%" />

</div>

---

## Pialo 是什么

Pialo 是一个开源工作区，用来运行和审查 agent 的工作。它把 Pi 编码 agent 及其工具一起打包，启动一个本地服务，然后在上面提供三种入口：原生桌面窗口、浏览器页面和命令行。

项目留在原处。Pialo 没有自己的账号，不发送遥测，也不依赖 relay 才能运行。模型请求发给你配置的提供商，除此之外数据不离开这台机器。

## 能做什么

<table>
<tr>
<td width="25%" valign="top">

### Agent

Pi 在进程内运行。工具、技能、MCP 服务和 Pi 包随它一起提供，不需要另装 agent CLI。

</td>
<td width="25%" valign="top">

### 子代理

把探索、实现、测试或审查交给并行运行的 agent，每个都有自己的上下文。

</td>
<td width="25%" valign="top">

### 工作台

Git 状态、worktree、堆叠 diff、文件编辑器和 Ghostty 终端，都在对话旁边。

</td>
<td width="25%" valign="top">

### 随处接续

同一个会话可以从桌面窗口、浏览器标签页、装成 PWA 的应用，或局域网里的手机打开。

</td>
</tr>
</table>

### Agent

- 会话是有记录、可恢复的对象，不是用完即弃的聊天。可以固定、归入文件夹、搜索、分支和继续。
- 运行中也能排队发送提示词，支持 `@` 引用文件、斜杠命令和技能。
- Shell、写入和编辑前弹权限确认，在界面里直接回答。
- 子代理的结果回到父会话，自己的记录也随时可以查看。
- 提供商按项目或按会话配置：云端 API、OpenAI 兼容网关和本地端点。

### 工作区

- **Git。** 状态、暂存、提交、带远程选择的推送和拉取、分支、worktree，以及创建 pull request。
- **Diff。** 堆叠和并排两种视图，行内评论可以直接发回给 agent。
- **文件。** 浏览、搜索和编辑，支持 markdown 与语法预览。
- **终端。** 编译成 WebAssembly 的 `libghostty-vt`，支持多标签。
- **项目知识。** 笔记、待办和保存的计划放在项目旁边。
- **计划任务。** 按一次、每天、每周或 cron 表达式运行提示词，可以跑在项目里，也可以跑在独立的 worktree 里。

### 触达

- **桌面端。** macOS、Windows 和 Linux 上的原生窗口、菜单、通知、深链和自动更新。
- **Web / PWA。** 在浏览器里使用同一套工作区，可以安装成应用。
- **远程访问。** 用二维码配对设备，通过局域网、SSH、Cloudflare、ngrok 或 Tailscale 连接，也可以走自托管 relay。
- **语音。** 平台支持时提供听写、朗读和本地语音模型。
- **CLI。** 不打开界面也能启动、停止和检查实例，跟踪日志，跑隧道，管理计划任务和会话。

## 手机上的视图

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/references/mobile/chat_dark.png" alt="手机上的 Pialo" width="100%" />
</td>
<td width="50%" valign="top">

移动端布局不是缩小的桌面。它有独立的会话滑动切换、改动面板、会话切换器，以及按触摸操作调整的控件。

配对一台手机扫一次码即可。除了你为某台设备单独打开，工具审批仍然留在桌面端。

</td>
</tr>
</table>

## 构建于 Pi

Pialo 把 [Pi](https://github.com/earendil-works/pi) 编码 agent 放在自己的服务进程里，和 HTTP 服务同一个进程。

Pi 提供 agent 循环、工具和模型客户端。Pialo 提供传输层、会话存储、桌面外壳、远程访问链路，以及围绕它们的界面。

## 环境要求

- Node.js 24.14 或更高版本
- Bun 1.4.4
- 在 Pialo 中配置模型提供商，可以是 API key 或本地端点

## 从源码运行

```bash
bun install
bun run dev
```

开发用 UI 监听 `http://localhost:5280`，API 监听 `http://localhost:3912`。

要让桌面端使用同一份源码：

```bash
bun run electron:dev
```

桌面开发版把数据保存在 `~/.config/pialo-dev`，监听端口 `57223`。

## 构建

```bash
bun run build:server
bun run build:web
bun run electron:build --dir --publish never
```

打包后的桌面应用从环境变量读取 `PIALO_UPDATER_URL`、`PIALO_RELAY_URL`、`PIALO_UPDATE_API_URL` 和 `PIALO_RELEASE_REPO`。这些变量不存在时，更新和托管 relay 保持关闭，Pialo 不会向任何默认提供商发起请求。

## 文档

- [自定义主题](docs/CUSTOM_THEMES.md)
- [反向代理](docs/REVERSE_PROXY.md)
- [架构与决策](docs/pialo/00-index.md)
- [安全策略](SECURITY.md)

## 来源

Pialo 从 [OpenChamber](https://github.com/btriapitsyn/openchamber) 分叉而来。工作区布局、终端、diff 查看器和 Git 流程最早都来自那里，感谢 Bohdan Triapitsyn 和 OpenChamber 的贡献者打下的基础。

Pialo 自己完成的部分是进程内的 Pi 宿主、子代理委派、项目知识、计划任务和 Electron 桌面外壳。两个项目已经分开演进，Pialo 的问题请提到这个仓库，不要提到上游。

## 致谢

- [Pi](https://github.com/earendil-works/pi) 提供编码 agent 运行时。
- [Pierre](https://diffs.com) 提供 diff 查看器和语法高亮。
- [T3 Code](https://github.com/pingdotgg/t3code) 团队为 [libghostty-vt](https://github.com/ghostty-org/ghostty) 提供浏览器适配器，我们的终端构建在其上。
- 所有贡献代码、报告 bug 或分享想法的人。

## 许可证

MIT，见 [LICENSE](LICENSE)。
