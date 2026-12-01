# <picture><source media="(prefers-color-scheme: dark)" srcset="docs/references/badges/pialo-logo-dark.png"><img src="docs/references/badges/pialo-logo-light.png" width="32" height="32" align="absmiddle" /></picture> Pialo

Pialo is an open-source workspace for running and reviewing agent work on the web and on the desktop.

Start agent work, see what changed, and keep the session available when you switch devices or step away.

English | [简体中文](README.zh-CN.md)

## What Pialo provides

- **Desktop.** The complete workspace for macOS, Windows and Linux, with native windows, menus, notifications and a local server.
- **Web / PWA.** Open the workspace in a browser and install it as an app.
- **CLI / server.** Run Pialo on a workstation or server, manage instances, logs, startup entries and remote access.
- **Project knowledge.** Keep notes, todos and saved plans beside the work.
- **Scheduled tasks.** Run a prompt once, daily, weekly or on a cron schedule.
- **Remote access.** Pair a device with a one-time QR code, use direct LAN access, SSH, Cloudflare, Ngrok or Tailscale tunnels, or connect through a self-hosted relay.
- **Voice.** Dictation, read-aloud and local speech models.
- **Workbench.** Git and worktrees, diffs, files with CodeMirror, a Ghostty terminal, themes, translations and notifications.

Pialo runs the Pi coding agent inside its own server process. Pi and its tools ship with Pialo, so there is no separate agent CLI to install.

## Requirements

- Node.js 24.14 or newer
- Bun 1.4.4
- A model provider configured in Pialo (an API key or a local endpoint)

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
- [Security policy](SECURITY.md)

## Acknowledgments

- [Pi](https://github.com/earendil-works/pi) for the coding agent runtime
- [Pierre](https://diffs.com) for the diff viewer and syntax highlighting
- The [T3 Code](https://github.com/pingdotgg/t3code) team for their browser adapter for [libghostty-vt](https://github.com/ghostty-org/ghostty), which our terminal is built on
- Everyone who contributed code, reported bugs, or shared ideas

## License

MIT
