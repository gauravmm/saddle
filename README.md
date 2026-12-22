# Saddle

<p align="center">
  <img src="docs/assets/saddle-logo.svg" alt="Saddle logo" width="128" height="128" />
</p>

**Saddle** is a focused Android & Android XR client for connecting to **Herdr** (`hc` OpenRPC) over SSH and supervising remote spaces, terminals, and AI coding agents.

## Features

- **SSH & Herdr Core (`hc` OpenRPC):** Direct SSH, `ProxyJump` chains, strict `known_hosts`, Android Keystore-backed credentials, and multi-host `AppCore` session recovery.
- **Herd Attention Queue:** Unified multi-host supervision ordered by agent state (`blocked`, `done`, `working`, `idle`).
- **Native Agent Chat & Offline Transcripts:** Native conversation view for Claude Code, Codex, OpenCode, Pi, and Antigravity CLI (`agy`) with Markdown, syntax-highlighted code, LaTeX math, Mermaid/SVG previews, inline diffs, and offline Turso transcript storage.
- **High-Throughput Remote Terminal:** Native Rust→WebView xterm.js surface with custom Android IME input, key rail, and buffered offline composer.
- **Android XR Glasses Viewport:** Mirrors the active terminal or chat onto an external `FLAG_PRESENTATION` display (e.g., XREAL Air 2 Pro) with independent XR font scaling and opt-in USB HID IMU head tracking.
- **Developer Tools:** In-app browser with remote HTML directory preview and SSH SOCKS5 port forwarding, SFTP file browser, remote Git diff review, and GitHub CLI (`gh`) viewer.

See [docs/feature-map.md](docs/feature-map.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details.

## Repository Structure

```text
├── apps/saddle/                  # Expo + React Native Android / XR app
├── packages/
│   ├── react-native-saddle-ssh/    # UniFFI C++/Kotlin/TS native bridge
│   ├── expo-saddle-terminal-input/ # Custom Android IME Expo module
│   ├── saddle-native-spinner/      # Native Android spinner Expo module
│   └── webview-assets/           # Terminal, code editor, Markdown & diagram WebView sources
├── rust/                         # Unified Cargo workspace (whip-ssh, herdr-protocol, agent-transcript-*)
├── tools/                        # Build, Android XR, journey recorder, asset sync & check scripts
└── docs/                         # Architecture, feature map, build & debug guides
```

## Development

```bash
# Sync generated Android WebView assets
npm run sync:assets

# Type-check & test
npm run typecheck
npm test

# Check Rust workspace
cargo check --manifest-path rust/Cargo.toml --workspace

# Build standalone Android XR ARM64 release APK
npm run build:android-xr
```

See [docs/README.build.md](docs/README.build.md) for device builds and app versions.

## Checks

Every check lives in one catalog, [`tools/governance/catalog.json`](tools/governance/catalog.json), run by `npm run gate`. Stages are cumulative: `commit` -> `push` -> `ci` -> `release`, so a stage runs its own checks and every earlier stage's.

```bash
npm run gate -- --list            # every check, its stage, tools, and risk
npm run gate -- --stage commit    # fast checks before a commit
npm run gate -- --stage push      # commit checks plus type checks, lint, and formatting
npm run gate -- --check markdown  # one check, for diagnosis
```

CI runs each check up to the `ci` stage. To run the `commit` and `push` stages from Git hooks, install [pre-commit](https://pre-commit.com/) and run `pre-commit install --hook-type pre-commit --hook-type pre-push`; [`.pre-commit-config.yaml`](.pre-commit-config.yaml) calls the same gate.

## License

AGPL-3.0-or-later — see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Derived from [Whip](https://github.com/kosumic/whip).
