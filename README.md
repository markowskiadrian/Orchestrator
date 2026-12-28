<p align="center">
  <img src="docs/banner.svg" alt="Orchestrator - local quota console for OpenAI Codex and Google Antigravity" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-191b1e?style=flat-square&labelColor=111214" alt="macOS and Windows" />
  <img src="https://img.shields.io/badge/refresh-reset--driven-52c1a0?style=flat-square&labelColor=111214" alt="Reset-driven refresh" />
  <img src="https://img.shields.io/badge/license-MIT%20%2B%20No%20Claude-9faef5?style=flat-square&labelColor=111214" alt="MIT + No Claude" />
</p>

**Orchestrator** is a lightweight, local-first desktop app for **macOS and Windows** that keeps your entire pool of OpenAI Codex accounts and Google Antigravity CLI quotas visible in one calm, stacked console - with direct 1-click browser OAuth switching, zero idle polling, and account warm-ups.

---

## Why Orchestrator

Codex only stores one active local session (`~/.codex/auth.json`). When you juggle several accounts, it is hard to see which one still has headroom, when each 5-hour or weekly window resets, or which account to sign into next.

Orchestrator solves that directly:

- **Visual multi-account roster** - Add your entire pool at once (for example 5 accounts) so every row stays visible side-by-side. Ready accounts float to the top; exhausted accounts sort by soonest reset; unlinked slots sit clearly distinct from `0%`.
- **1-click browser OAuth switching** - Link any slot or switch accounts by launching `codex login` straight into the browser, or swap instantly when tokens are already stored locally (with rotated tokens synced back before overwriting).
- **Reset-driven refresh (zero idle polling)** - Instead of hammering endpoints every few minutes, Orchestrator sleeps until the earliest `reset_at` timestamp (+10 s buffer) and checks only the account(s) whose window just rolled over. Manual refresh is always one click away.
- **Antigravity CLI monitor** - Parses live `agy usage --json` output across model groups (`Gemini Models`, `Claude and GPT models`) with both 5-hour and weekly quotas, 5-hour burn-window estimates (`~25%`/5h for Gemini, `~50%`/5h for Claude/GPT), exact reset countdowns, plain-text fallback, and expandable raw CLI output.
- **Desktop widgets (macOS WidgetKit + floating overlay)** - Use the lightweight or full floating widget on macOS and Windows, or build the native macOS WidgetKit extension (`npm run build:macos-widget`) to pin Codex, Claude, and Antigravity limits directly onto your macOS Desktop.
- **Manual & scheduled warm-ups** - Sends an isolated ephemeral prompt (`codex exec --ephemeral`) without touching your active session, manually or on schedule (post-reset, daily time, or both) with a 30-minute per-account cooldown.
- **Cross-platform tray & themes** - Works natively on macOS (menu bar + hidden-inset titlebar) and Windows (system tray + themed overlay), with Dark Graphite and Cool Light themes plus email masking for screen sharing.

---

## Architecture

| Layer | Technology | Role |
| --- | --- | --- |
| Core engine | TypeScript (`electron/core/`) | Vault storage, JWT claims, atomic switcher, Codex usage API, OAuth/warm-up runner, Antigravity parser, reset scheduler |
| Desktop shell | Electron | System tray, single-instance lock, IPC bridge, native file dialogs, macOS & Windows builds |
| Interface | React + Vite + self-hosted `Figtree` & `JetBrains Mono` | Zero external fonts/CDNs, calm tabular telemetry, keyboard shortcuts (`⌘/Ctrl + 1–3`, `,`, `R`) |
| Tests | Vitest | Synthetic fixtures and temp directories only - never touches real `~/.codex/auth.json` |

---

## Quick Start

### Requirements

- **Node.js 20+** and **npm**
- Optional local CLIs (auto-detected on macOS and Windows):
  - `codex` - browser OAuth login and isolated warm-ups
  - `agy` - Google Antigravity quota monitoring

### Run locally

```bash
git clone https://github.com/markowskiadrian/Orchestrator.git
cd Orchestrator
npm install
npm run build
npm run typecheck
npm test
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

Tagged releases (`v*`) also build both **macOS** and **Windows** artifacts automatically via [`.github/workflows/release.yml`](.github/workflows/release.yml).

---

## Security & Local Storage

- **macOS vault:** `~/Library/Application Support/Orchestrator/vault.json` (`0600` owner-only permissions, atomic temp-file swap)
- **Windows vault:** `%APPDATA%\Orchestrator\vault.json` (atomic temp-file swap)
- **No telemetry or external backend:** Requests go straight from your machine to OpenAI's endpoints or your local `codex` / `agy` CLI binaries.
- **Pre-commit guard:** Enable `.githooks/pre-commit` after cloning to block credential files and raw JWT/OAuth tokens:

```bash
git config core.hooksPath .githooks
```

---

## License

Released under the **[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)** - standard permissive MIT rights for everyone, explicitly excluding Anthropic, PBC, Claude models, crawlers, and associated training/research pipelines (including EU DSM Directive Article 4(3) TDM reservation).

Copyright © 2026 Adrian Markowski.
