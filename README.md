<div align="center">

<img src="docs/references/badges/pialo-logo-dark.png" alt="Pialo" width="96" />

# Pialo

### A workspace for coding agents, hosted on your own machine

**Pi runs inside Pialo's server. The desktop app, the browser UI, and the CLI all talk to that one process, so a session you start at your desk is still there when you pick up a phone.**

Local-first · Bring your own model · Desktop, Web, CLI

[![License](https://img.shields.io/github/license/seam95/pialo)](LICENSE)
[![Stars](https://img.shields.io/github/stars/seam95/pialo)](https://github.com/seam95/pialo/stargazers)

**[Documentation](#documentation)** · [简体中文](README.zh-CN.md)

<img src="docs/references/desktop_dark.png" alt="Pialo desktop" width="96%" />

</div>

---

## What Pialo is

Pialo is an open-source workspace for running and reviewing agent work. It bundles the Pi coding agent and its tools, starts a local server, and puts three front ends over it: a native desktop window, a browser page, and a command line.

Your project stays where it is. Pialo has no account of its own, sends no telemetry, and does not need a relay to work. A model request goes to the provider you configured, and nothing else leaves the machine.

## What you get

<table>
<tr>
<td width="25%" valign="top">

### Agent

Pi runs in-process. Tools, skills, MCP servers, and Pi packages come with it, with no separate CLI to install.

</td>
<td width="25%" valign="top">

### Subagents

Delegate exploration, implementation, tests, or review to parallel agents that each keep their own context.

</td>
<td width="25%" valign="top">

### Workbench

Git status, worktrees, stacked diffs, a file editor, and a Ghostty terminal beside the conversation.

</td>
<td width="25%" valign="top">

### Any screen

The same session from a desktop window, a browser tab, an installed PWA, or a phone on your network.

</td>
</tr>
</table>

### Agent work

- Sessions are persistent objects with a transcript, not disposable chats. Pin, folder, search, branch, and resume them.
- Prompt queue while a turn is running, `@` file references, slash commands, and skills.
- Permission prompts for shell, writes, and edits, answered in the UI.
- Subagent runs report back into the parent session and stay inspectable on their own.
- Providers are configured per project or per session: cloud APIs, OpenAI-compatible gateways, and local endpoints.

### Workspace

- **Git.** Status, staging, commit, push and pull with remote selection, branches, worktrees, and pull request creation.
- **Diffs.** Stacked and side by side, with inline comments sent back to the agent.
- **Files.** Browse, search, and edit, with markdown and syntax previews.
- **Terminal.** `libghostty-vt` compiled to WebAssembly, in tabs.
- **Knowledge.** Notes, todos, and saved plans live beside the project.
- **Scheduled tasks.** Run a prompt once, daily, weekly, or on a cron expression, in the project or an isolated worktree.

### Reach

- **Desktop.** Native windows, menus, notifications, deep links, and auto-updates on macOS, Windows, and Linux.
- **Web / PWA.** The same workspace in a browser, installable as an app.
- **Remote access.** Pair a device with a QR code, connect over LAN, SSH, Cloudflare, ngrok, or Tailscale, or run through a self-hosted relay.
- **Voice.** Dictation, read-aloud, and local speech models where the platform offers them.
- **CLI.** Start, stop, and inspect instances, follow logs, run tunnels, and manage schedules and sessions without opening the UI.

## A phone-sized view

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/references/mobile/chat_dark.png" alt="Pialo on a phone" width="100%" />
</td>
<td width="50%" valign="top">

The mobile layout is not a shrunken desktop. It has its own session swiping, a changes sheet, a session switcher, and controls sized for touch.

Pairing a phone takes one scan. Tool approvals stay on the desktop unless you turn them on for that device.

</td>
</tr>
</table>

## Built on Pi

Pialo hosts the [Pi](https://github.com/earendil-works/pi) coding agent inside its server, in the same process as the HTTP server.

Pi supplies the agent loop, the tools, and the model client. Pialo supplies the transport, the session store, the desktop shell, the remote access stack, and the UI around them.

## Requirements

- Node.js 24.14 or newer
- Bun 1.4.4
- A model provider configured in Pialo, either an API key or a local endpoint

## Run from source

```bash
bun install
bun run dev
```

The development UI listens on `http://localhost:5280` and the API on `http://localhost:3912`.

To run the desktop shell against the same sources:

```bash
bun run electron:dev
```

The desktop development build keeps its data in `~/.config/pialo-dev` and listens on port `57223`.

## Build

```bash
bun run build:server
bun run build:web
bun run electron:build --dir --publish never
```

The packaged desktop application reads `PIALO_UPDATER_URL`, `PIALO_RELAY_URL`, `PIALO_UPDATE_API_URL` and `PIALO_RELEASE_REPO` from its environment. When those are absent, updates and the hosted relay stay disabled and Pialo makes no request to a default provider.

## Documentation

- [Custom themes](docs/CUSTOM_THEMES.md)
- [Reverse proxy](docs/REVERSE_PROXY.md)
- [Architecture and decisions](docs/pialo/00-index.md)
- [Security policy](SECURITY.md)

## Origin

Pialo started as a fork of [OpenChamber](https://github.com/btriapitsyn/openchamber). The workspace layout, the terminal, the diff viewer, and the Git flows began there, and we are grateful to Bohdan Triapitsyn and the OpenChamber contributors for that foundation.

Pialo's own work is the in-process Pi host, subagent delegation, project knowledge, scheduled tasks, and the Electron desktop shell. The two projects have diverged, so report Pialo problems here rather than upstream.

## Acknowledgements

- [Pi](https://github.com/earendil-works/pi) for the coding agent runtime
- [Pierre](https://diffs.com) for the diff viewer and syntax highlighting
- The [T3 Code](https://github.com/pingdotgg/t3code) team for their browser adapter for [libghostty-vt](https://github.com/ghostty-org/ghostty), which our terminal is built on
- Everyone who contributed code, reported bugs, or shared ideas

## License

MIT. See [LICENSE](LICENSE).
