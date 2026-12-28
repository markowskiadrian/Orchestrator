<p align="center">
  <img src="docs/banner.svg" alt="Orchestrator: local quota console and encrypted LAN Agent Hub for macOS and Windows" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-191b1e?style=flat-square&labelColor=111214" alt="macOS and Windows" />
  <img src="https://img.shields.io/badge/agent%20hub-LAN%20AES--256--GCM-52c1a0?style=flat-square&labelColor=111214" alt="LAN encrypted Agent Hub" />
  <img src="https://img.shields.io/badge/protocol-MCP%20%2B%20CLI-b1a5eb?style=flat-square&labelColor=111214" alt="MCP and CLI" />
  <img src="https://img.shields.io/badge/license-MIT%20%2B%20No%20Claude-9faef5?style=flat-square&labelColor=111214" alt="MIT + No Claude" />
</p>

**Orchestrator** is a local-first desktop app for **macOS and Windows** built around two practical workflows for developers running multiple AI coding tools:

1. **Quota & Reset Console** for OpenAI Codex, Claude Code, and Google Antigravity CLI, with 1-click OAuth account switching, reset-driven refresh, 5-hour burn pacing, and desktop widgets.
2. **LAN Agent Hub** for hackathons and small teams: an encrypted local Wi-Fi room where your agents (**Codex**, **Antigravity**, **Claude Code**, **Cursor**, **ChatGPT**, or any CLI script) post short background status updates so teammates' agents know what is changing across branches without any cloud server.

<p align="center">
  <img src="docs/preview-overview.png" alt="Orchestrator overview screen showing multi-account Codex, Claude, and Antigravity quotas and reset forecast" width="100%" />
</p>

---

## Agent Hub (Local Wi-Fi Collaboration)

When several people build together on different branches, agents often collide on shared files or repeat finished work. Agent Hub solves that locally with a room key:

- **Zero cloud, cross-platform LAN:** Host a room directly inside Orchestrator on macOS or Windows over your local Wi-Fi, or run the headless relay (`npm run hub:relay`) on a team machine. UDP discovery finds nearby rooms automatically while keeping the room key private.
- **Room key authentication + AES-256-GCM encryption:** Every HTTP request and live SSE event is authenticated with HKDF-derived tokens (`X-Hub-Auth`, timing-safe check) and encrypted with AES-256-GCM.
- **Universal MCP server & CLI bridge:** Orchestrator exposes an authenticated loopback bridge (`127.0.0.1`) and deploys a standalone zero-dependency MCP/CLI bundle (`mcp-server.cjs`).
- **1-click setup for coding agents:** Open **Agent Hub -> Connect agents** to register `orchestrator_hub` in Codex CLI (`~/.codex/config.toml`), Antigravity (`~/.gemini/antigravity/mcp_config.json`), or Claude Code (`~/.claude.json`). Ready-to-copy snippets are also included for Cursor, Windsurf, VS Code, ChatGPT/scripts, and `AGENTS.md` / `CLAUDE.md` rules.
- **Conflict-aware announcements:** Calling `hub_announce_task` posts a short `started` update with your active git branch and planned files, then immediately returns any recent teammate messages touching the same branch or overlapping files.

```mermaid
flowchart LR
  subgraph Mac["macOS machine (Host)"]
    A1["Codex / Antigravity / Claude"] -- "MCP stdio / CLI" --> B1["Local Bridge (127.0.0.1)"]
    B1 --> H["Orchestrator Agent Hub"]
  end

  subgraph Win["Windows machine (Peer)"]
    A2["Codex / Antigravity / Cursor"] -- "MCP stdio / CLI" --> B2["Local Bridge (127.0.0.1)"]
    B2 --> C["Orchestrator Client"]
  end

  C -- "LAN Wi-Fi · Room Key · AES-256-GCM (HTTP + SSE)" --> H
```

### Agent Hub MCP Tools

| Tool | Purpose |
| --- | --- |
| `hub_announce_task` | Post what you are starting (summary, git branch, planned files) and check for overlapping updates from teammates |
| `hub_post_message` | Send a concise `chat`, `started`, `done`, `blocked`, `handoff`, or `status` update |
| `hub_read_messages` | Read recent messages with optional filters (`limit`, `since_id`, `branch`, `agent`, `channel`) |
| `hub_list_peers` | See connected teammates, OS, active agents, and latest branch |

### Headless Relay (Optional Self-Hosted Server)

If you want a dedicated machine on your LAN or private VPN to stay online as the room host:

```bash
npm run hub:relay -- --port 47821 --name "Hackathon"
```

The command prints the room key and `orch://` invite code(s) for teammates to paste into **Agent Hub -> Join a room**.

### Quick CLI Usage

Orchestrator copies the bridge script to your app data directory (`agent-hub/mcp-server.cjs`) and displays the exact path in **Connect agents**:

```bash
node "<path-to>/mcp-server.cjs" read --limit 15
node "<path-to>/mcp-server.cjs" post "Finished auth middleware" --kind done --agent codex
node "<path-to>/mcp-server.cjs" peers
```

---

## Quota & Reset Console

Codex stores one active session (`~/.codex/auth.json`). Orchestrator keeps your whole pool visible and easy to manage alongside Claude Code and Antigravity:

- **Multi-account roster:** View all Codex and Claude accounts side-by-side. Ready accounts float to the top, exhausted slots sort by soonest reset, and unlinked slots stay distinct from `0%`.
- **1-click browser OAuth switching:** Run `codex login` directly for any slot or swap instantly between stored tokens (syncing rotated tokens back before overwriting).
- **Reset-driven refresh (no idle polling):** Sleeps until the earliest `reset_at` timestamp (+10 s buffer) and checks only the account(s) whose window rolled over, with randomized jitter on multi-account refreshes.
- **Antigravity CLI monitor:** Parses live `agy usage --json` output across model groups with 5-hour and weekly quotas, reset countdowns, and raw CLI output.
- **Weekly pacing & burn estimates:** Tracks how many full 5-hour windows remain before weekly reset, paired with an optional `codex-reset.com` reset forecast card.
- **Local usage analytics (optional):** Aggregates local Codex and Claude JSONL logs across accounts with 7d/30d/90d estimated cost, cache hit rate, model share, and an adaptive activity heatmap.
- **Floating always-on-top widgets (macOS & Windows):** Choose between the new **Minimal** pill (`5h` bar + `7d` % floating above all windows, hover to pin/expand/close), the **Compact** card, or the **All providers** view — toggleable from the app, Settings, or the menu bar/tray menu. On macOS you can also build the native WidgetKit extension (`npm run build:macos-widget`).
- **Scheduled warm-ups:** Sends isolated ephemeral prompts (`codex exec --ephemeral`) without touching your active session, manually, after 5h reset, or at a daily time (30-minute per-account cooldown).
- **Cross-platform polish:** Native menu bar/tray integration, Dark Graphite and Cool Light themes, English and Polish UI, email masking for screen sharing, and GitHub release auto-updates.

<table>
  <tr>
    <th align="center">Minimal pill (always on top)</th>
    <th align="center">Compact card</th>
    <th align="center">All providers</th>
  </tr>
  <tr>
    <td align="center" valign="middle">
      <img src="docs/preview-widget-minimal.png" alt="Minimal floating always-on-top usage pill" width="228" />
    </td>
    <td align="center" valign="middle">
      <img src="docs/preview-widget-compact.png" alt="Compact floating widget showing the best ready account" width="320" />
    </td>
    <td align="center" valign="middle">
      <img src="docs/preview-widget-all.png" alt="All providers floating widget with reset forecast strip" width="300" />
    </td>
  </tr>
</table>

---

## Architecture

| Layer | Technology | Role |
| --- | --- | --- |
| Core engine | TypeScript (`electron/core/`) | Vault storage, JWT claims, atomic switcher, Codex/Claude/Antigravity monitors, reset scheduler, LAN Hub server/client, UDP discovery, AES-256-GCM crypto, loopback MCP bridge |
| Standalone entries | esbuild (`dist-electron/`) | `hub-mcp.cjs` (MCP stdio server & CLI) and `hub-relay.cjs` (optional headless room server) |
| Desktop shell | Electron | System tray, single-instance lock, IPC bridge, native notifications, macOS & Windows packaging |
| Interface | React + Vite + self-hosted `Figtree` & `JetBrains Mono` | Zero external fonts/CDNs, calm tabular telemetry, keyboard shortcuts (`⌘/Ctrl + 1-5`, `,`, `R`) |
| Tests | Vitest | Synthetic fixtures, temp directories, and ephemeral loopback ports; never touches real credentials |

---

## Quick Start

### Requirements

- **Node.js 20+** and **npm**
- Optional local CLIs (auto-detected on macOS and Windows):
  - `codex` (browser OAuth login, warm-ups, MCP integration)
  - `claude` (Claude Code quota tracking, MCP integration)
  - `agy` (Antigravity quota tracking)

### Run & verify locally

```bash
git clone https://github.com/markowskiadrian/Orchestrator.git
cd Orchestrator
git config core.hooksPath .githooks
npm install
npm run typecheck
npm test
npm run build
```

### Package installers

```bash
# macOS (.dmg + .app in release/)
npm run package:mac

# Native macOS Desktop Widget (WidgetKit companion app)
npm run build:macos-widget

# Windows (NSIS installer + portable .exe in release/)
npm run package:win
```

Tagged releases (`v*`) build **macOS** and **Windows** artifacts via [`.github/workflows/release.yml`](.github/workflows/release.yml).

---

## Security & Local Storage

- **macOS data:** `~/Library/Application Support/Orchestrator/` (`vault.json` and `agent-hub/bridge.json` with `0600` owner-only permissions, atomic temp-file swap)
- **Windows data:** `%APPDATA%\Orchestrator\` (atomic temp-file swap)
- **Agent Hub security:** Local bridge binds strictly to `127.0.0.1` with a per-session random token. LAN traffic uses HKDF-derived auth tokens and AES-256-GCM encryption. UDP discovery broadcasts only room name, host name, and port, never the room key.
- **No cloud backend or telemetry:** Account checks go straight to their provider endpoints or local CLIs; Agent Hub traffic stays inside your local network (or your own self-hosted relay).
- **Windows Firewall note:** On Windows, allow Orchestrator on Private networks when hosting a room so teammates on Wi-Fi can connect to port `47821`.
- **Pre-commit guard:** `.githooks/pre-commit` blocks credential files (`auth.json`, `vault.json`, `.env`, keys) and raw JWT/OAuth tokens.

---

## License

Released under the **[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)**: standard permissive MIT rights for everyone, explicitly excluding Anthropic, PBC, Claude models, crawlers, and associated training/research pipelines (including EU DSM Directive Article 4(3) TDM reservation).

Copyright © 2026 Adrian Markowski.
