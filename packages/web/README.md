# <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/seam95/pialo/raw/HEAD/docs/references/badges/pialo-logo-dark.png"><img src="https://github.com/seam95/pialo/raw/HEAD/docs/references/badges/pialo-logo-light.png" width="32" height="32" align="absmiddle" /></picture> @pialo/web

Run the Pialo Pi agent in your browser. Start the server, open `localhost:3100`, done. Works on desktop browsers, tablets, and phones as a PWA.

Full project overview, screenshots, and all features: [github.com/seam95/pialo](https://github.com/seam95/pialo)

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/seam95/pialo/main/scripts/install.sh | bash
```

Or install manually: `bun add -g @pialo/web` (or npm, pnpm, yarn).

> **Prerequisites:** Node.js 24.14+.

Published packages run emitted JavaScript from `build/server` and `build/bin`.
To build from a checkout, run `bun install` and `bun run build:web` at the repo
root. `bun run start:web` runs the source CLI with Bun; `bun run dev`,
`dev:server`, `dev:server:watch` and tests use sources without a server build.
`bun run build:server` builds only the backend and its runtime assets.

## Usage

```bash
pialo                          # Start on port 3100
pialo --port 8080              # Custom port
pialo --lan --port 3100        # Listen on LAN (0.0.0.0)
pialo --ui-password secret     # Password-protect UI
pialo startup enable           # Start at login as a native service
PIALO_UI_PASSWORD=secret pialo startup enable # Save service password env
pialo startup status           # Show startup service status
pialo startup disable          # Remove startup service
pialo tunnel help              # Tunnel lifecycle commands
pialo tunnel providers         # Show provider capabilities
pialo tunnel profile add --provider cloudflare --mode managed-remote --name prod-main --hostname app.example.com --token <token>
pialo tunnel start --profile prod-main
pialo tunnel start --provider cloudflare --mode quick --qr
pialo tunnel start --provider cloudflare --mode managed-local --config ~/.cloudflared/config.yml
pialo tunnel status --all      # Show tunnel state across instances
pialo tunnel stop --port 3100  # Stop tunnel only (server stays running)
pialo connect-url --port 3100  # Add this server to Pialo Desktop
pialo connect-url --server http://host:3100 --qr
pialo connect-url --port 3100 --qr
pialo logs                     # Follow latest instance logs
pialo stop                     # Stop server
pialo update                   # Update to latest version
```

`startup enable` saves provider tokens, SSH agent settings, and other CLI configuration from your shell into the native service. The snapshot does not save `PATH`. Use `--no-env-snapshot` for a minimal service environment.

On Linux the snapshot also leaves out login-session values such as `DISPLAY`, `WAYLAND_DISPLAY`, and input-method settings. If you enabled the service on Linux with an earlier version, run `pialo startup enable` again with your original flags, and `PIALO_UI_PASSWORD` again if you set it inline, from the shell whose environment the service should use. That rewrites the snapshot; restarting the service alone keeps the old one.

### Tunnel behavior notes

- One active tunnel per running Pialo instance (port).
- Starting a different tunnel mode/provider on the same instance replaces the active tunnel.
- Replacing or stopping a tunnel revokes existing connect links and invalidates remote tunnel sessions.
- Connect links are one-time tokens; generating a new link revokes the previous unused link.

### Connect other Pialo apps

Use `connect-url` when a web/API server should be added to Pialo Desktop or another Pialo app. If no server is running on the selected port, Pialo starts one first.

```bash
pialo connect-url --port 3100
pialo connect-url --port 3100 --qr
pialo connect-url --port 3100 --json
pialo connect-url --port 3100 --name "Workstation"
pialo connect-url --port 3100 --lan --server http://workstation.local:3100 --qr
```

### Headless/API-only server for Desktop

Use this on a remote machine when you want Pialo running as a web/API server, then connect to it from Pialo Desktop on another machine:

```bash
pialo connect-url --port 3100 --api-only --lan --server http://workstation.local:3100 --qr --ui-password your-password
```

`--api-only` starts API routes without serving browser UI assets. `--lan` binds the server so other machines can reach it. `--server` is the address saved into the Desktop connection link. `--ui-password` protects browser access if UI routes are enabled elsewhere; the generated client token is what Desktop uses for API access.

This creates a remote client token and prints an `pialo://connect?...` link. The link contains the server URL, token, label, and payload version. In Pialo Desktop, paste it in **Settings -> Remote access -> Remote instances -> Other Pialo servers -> Import link** to add that server as an Instance.

If the server was started with `--lan` or `--host 0.0.0.0`, `connect-url` automatically advertises a detected LAN IP instead of `127.0.0.1`. Use `--server <url>` when you want to advertise a specific DNS name, Tailscale address, reverse proxy URL, or HTTPS endpoint.

If you are exposing the server beyond localhost, start it with a password:

```bash
pialo serve --lan --port 3100 --ui-password your-password
```

Generating a client token does not automatically password-protect the hosted browser UI. `--ui-password` protects browser access; the client token lets another Pialo app connect to this server.

**Optional env vars:**
```yaml
environment:
  UI_PASSWORD: your_secure_password
  PIALO_UI_PASSWORD_FILE: /run/secrets/pialo_ui_password
  PIALO_TUNNEL_MODE: quick # quick | managed-remote | managed-local
  PIALO_TUNNEL_PROVIDER: cloudflare
```

For `managed-remote` mode, also set:

```yaml
environment:
  PIALO_TUNNEL_MODE: managed-remote
  PIALO_TUNNEL_HOSTNAME: app.example.com
  PIALO_TUNNEL_TOKEN: <token>
```

For `managed-local` mode, you can set:

```yaml
environment:
  PIALO_TUNNEL_MODE: managed-local
  PIALO_TUNNEL_CONFIG: /home/pialo/.cloudflared/config.yml
```

Managed-local path note: `PIALO_TUNNEL_CONFIG` must use a container path under `/home/pialo/...`. If the config file references `credentials-file`, ensure that JSON path is also mounted and reachable inside the container.

**Data directory:** mount `data/` for persistent storage. Ensure permissions:
```bash
mkdir -p data/pialo data/pi data/ssh
chown -R 1000:1000 data/
```

</details>

<details>
<summary>Background & daemon mode</summary>

```bash
pialo             # Runs in background by default
pialo stop        # Stop background server
```

</details>

<details>
<summary>systemd service (VPN / LAN access)</summary>

Use `--foreground` so systemd can track and restart the Pialo process.

**`~/.config/systemd/user/pialo.service`**
```ini
[Unit]
Description=Pialo Web Server

[Service]
Type=simple
ExecStart=pialo serve --port 3100 --host 0.0.0.0 --ui-password your-password --foreground
Environment="SSH_AUTH_SOCK=%t/ssh-agent.socket"
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now pialo
```


## What makes the web version special

- **Remote access** - Cloudflare tunnel with QR onboarding. Scan from your phone, start coding.
- **Mobile-first PWA** - optimized chat controls, keyboard-safe layouts, drag-to-reorder projects
- **Background notifications** - know when your agent finishes, even from another tab
- **Self-update** - update and restart from the UI, server settings stay intact
- **Cross-tab tracking** - session activity stays in sync across browser tabs

- Cloudflare tunnel access with quick, managed-remote, and managed-local modes
- One-scan onboarding with tunnel QR + password URL helpers
- Mobile-first experience: optimized chat controls, keyboard-safe layouts, and attachment-friendly UI
- Background notifications plus reliable cross-tab session activity tracking
- Built-in self-update + restart flow that keeps your server settings intact

## License

MIT
