# Orchestrator

A lightweight native macOS menu bar and desktop app for managing multiple OpenAI Codex accounts, tracking rolling rate limits, running account warm-ups, and monitoring Google Antigravity CLI quotas.

Built with SwiftUI and zero third-party dependencies.

## Features

- **Multi-account Codex vault** — Save accounts by importing your active `~/.codex/auth.json`, loading an exported `auth.json` file, or signing in via `codex login` inside an isolated temporary `CODEX_HOME`.
- **Safe atomic switching** — Before switching, any rotated refresh/access tokens in `~/.codex/auth.json` are synced back to the matching vault entry. The target account's `auth.json` is written to a temp file with `0600` permissions and swapped atomically.
- **Live Codex quota tracking** — Fetches 5-hour session, weekly, and additional rate-limit windows from `chatgpt.com/backend-api/wham/usage`, automatically refreshing expired OAuth tokens on HTTP `401` and retrying once.
- **Manual and scheduled warm-ups** — Sends a minimal isolated `codex exec --ephemeral` request (leaving your active session untouched) manually, after each 5-hour reset window, or on a daily schedule with a 30-minute per-account cooldown.
- **Antigravity quota monitor** — Read-only status and quota overview powered by `agy usage --json` (with plain-text fallback and expandable raw output).
- **Menu bar + full window** — Switch accounts in one click from the menu bar popover, inspect details in the main window, mask email addresses for screen sharing, and toggle between Dark, Light, and System themes.

## Requirements

- macOS 14.0 or later
- Swift 6 (Xcode Command Line Tools)
- Optional local CLIs (auto-detected in `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, and `PATH`):
  - `codex` (for OAuth login and warm-ups)
  - `agy` (for Antigravity quota monitoring)

## Build & Run

```bash
# Run unit tests
swift test

# Build, generate app icon, and ad-hoc sign build/Orchestrator.app
./scripts/build-app.sh
open build/Orchestrator.app
```

## Security & Local Data

- Credentials are stored locally at `~/Library/Application Support/Orchestrator/vault.json` with POSIX `0600` permissions (owner read/write only).
- Active Codex switching only updates `~/.codex/auth.json` atomically with `0600` permissions.
- No analytics, telemetry, or external backend servers are used. Requests go directly from your Mac to OpenAI's endpoints or your local `codex` / `agy` binaries.
- A pre-commit hook (`.githooks/pre-commit`) rejects staged credential files and raw JWT/OAuth tokens. Enable it after cloning:

```bash
git config core.hooksPath .githooks
```

## Development

Unit tests run purely against temporary directories and synthetic fixtures; they never read `~/.codex/auth.json` or your real vault.

```bash
swift test
./scripts/commit-task.sh "feat: short summary"
```

## License

MIT — see the repository owner before redistributing trademarks or logos.
