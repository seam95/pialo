# <picture><source media="(prefers-color-scheme: dark)" srcset="docs/references/badges/pialo-logo-dark.png"><img src="docs/references/badges/pialo-logo-light.png" width="32" height="32" align="absmiddle" /></picture> Pialo

Pialo 是一个开源工作区，用于在网页端和桌面端运行并审查 agent 的工作。

启动 agent 任务，查看改动，切换设备或离开时仍可继续使用同一个会话。

[English](README.md) | 简体中文

## 功能概览

- **桌面端。** 面向 macOS、Windows 和 Linux 的完整工作区，提供原生窗口、菜单、通知和本地服务。
- **Web / PWA。** 在浏览器中打开工作区，并可安装为应用。
- **CLI / 服务端。** 在工作站或服务器上运行 Pialo，管理实例、日志、开机启动项和远程访问。
- **项目知识。** 在项目旁边保存笔记、待办和计划。
- **计划任务。** 按一次、每天、每周或 cron 计划运行提示词。
- **远程访问。** 用一次性二维码配对设备，使用局域网直连、SSH、Cloudflare、Ngrok 或 Tailscale 隧道，或通过自托管 relay 连接。
- **语音。** 听写、朗读和本地语音模型。
- **工作台。** Git 和 worktree、diff、基于 CodeMirror 的文件编辑、Ghostty 终端、主题、翻译和通知。

Pialo 在自己的服务进程中运行 Pi 编码 agent。Pi 及其工具随 Pialo 一起发布，不需要单独安装 agent CLI。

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
- [安全策略](SECURITY.md)

## 致谢

- [Pi](https://github.com/earendil-works/pi) 提供编码 agent 运行时。
- [Pierre](https://diffs.com) 提供 diff 查看器和语法高亮。
- [T3 Code](https://github.com/pingdotgg/t3code) 团队为 [libghostty-vt](https://github.com/ghostty-org/ghostty) 提供浏览器适配器，我们的终端构建在其上。
- 所有贡献代码、报告 bug 或分享想法的人。

## 许可证

MIT
