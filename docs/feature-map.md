# Saddle — Feature & User-Story Map

> **Product direction:** Saddle is a focused mobile & Android XR client for **connecting to Herdr and interacting with remote spaces, terminals, and AI coding agents**.

![Saddle logo](assets/saddle-logo.svg)

______________________________________________________________________

## Navigation Overview

Paths below are relative to `apps/saddle/` unless they start with `rust/` or `packages/`.

The app routes these destinations through `src/components/AppShell.tsx`.

- **Herd** — The Hosts and Herd routes share a feed for saved SSH hosts, connection setup, and agent supervision.
- **Terminal** — Immersive remote terminal and native agent chat view.
- **More** — Settings, preferences, XR options, browser library/downloads, and diagnostics.

______________________________________________________________________

## Core Features — Herdr Connection & Interaction

### 1. SSH Transport, Hosts, ProxyJump & Credentials

- **User stories:**
  - Save and manage SSH host profiles (direct SSH, nested OpenSSH-style `ProxyJump` chains, optional SSH agent forwarding).
  - Verify server identities with strict `known_hosts` enforcement (prompt on first sight, hard-reject changed host keys).
  - Store passwords, private keys, and passphrases in Android Keystore, with a reusable biometric-protected Global SSH Keychain, and public-key installation over SSH. (The optional app-resume biometric lock, `AppAccessLock`, was removed by owner decision on 2026-12-22.)
  - Recover automatically across network switches and app resume, with latency telemetry.
- **Key files & crates:**
  - Rust: `rust/crates/saddle-ssh/src/{ssh/, ssh_workflows/, credential_transactions/, host_profiles.rs, public_keys.rs, app_database/}`, `rust/crates/saddle-ssh/src/host_runtime/{connection.rs, host_latency.rs, monitoring.rs}`
  - Native: `CredentialVaultModule.kt`, `OptionalCredentialBackup.kt`, `SaddleBackupAgent.kt`
  - UI & TS: `HerdScreen.tsx`, `ConnectionScreen.tsx`, `JumpHostSelect.tsx`, `KnownHostsScreen.tsx`, `TrustHostSheet.tsx`, `GlobalKeychainScreen.tsx`, `InstallPublicKeySheet.tsx`, `SshKeyCopySheet.tsx`

### 2. Herdr Protocol & Multi-Host `AppCore` State

- **User stories:**
  - Connect to **Herdr Core (`hc` OpenRPC)** over multiplexed framing over SSH (with `hc connect` fallback).
  - Maintain authoritative per-host `HostState` (spaces/workspaces, tabs, panes, layouts, focus, agent session identity) and multi-host `AppCore` session restoration on startup.
- **Key files & crates:**
  - Crate: `rust/crates/herdr-protocol` (MIT, transport-neutral `hc` OpenRPC codec/types/events)
  - Rust: `rust/crates/saddle-ssh/src/{app_core/, host_runtime/, host_state.rs, herdr_api.rs, herdr_selection.rs, hc_transport/}`
  - TS: `src/services/{HerdrClient.ts, herdrSnapshotCache.ts}`, `src/hooks/{useAppCoreSessions.ts, useSessionRuntimeManager.ts}`

### 3. Herd Attention Queue & Multi-Host Supervision

- **User stories:**
  - Monitor all connected hosts in a single actionable attention queue ordered by agent state (`blocked`, `done`, `working`, `idle`, `unknown`).
  - Jump to hosts in the combined feed, search tabs by name or working directory, pin or mark items unread and swipe to close tabs. Choose a workspace in the host’s + menu.
  - Launch or restart agents/commands with persistent history, and install/start/check Herdr on a remote host over SSH (`HerdrInstallPopup`).
- **Key files & modules:**
  - UI: `HerdScreen.tsx`, `HerdHostSetup.tsx`, `HerdrInstallPopup.tsx`, `AgentActionsPopup.tsx`, `AgentTypeIcon.tsx`, `PaneDetail.tsx`, `ResourceEditorSheet.tsx`
  - Native module: `packages/saddle-native-spinner`
  - Logic/Rust: `src/herdQueue.ts`, `src/lib/agentStatus*.ts`, `src/hooks/useHerdrInstallation.ts`, `rust/crates/saddle-ssh/src/host_runtime/{agents.rs, agent_controls.rs, core_attention.rs, core_projection.rs, herdr_setup.rs}`

### 4. Remote Terminal Surface (Herdr Panes & Plain SSH Shells)

- **User stories:**
  - Attach to Herdr panes via direct binary `AttachTerminal` streams (bypassing Herdr TUI chrome) or open plain SSH login-shell tabs.
  - Render high-throughput ANSI output via native WebView running xterm.js fed directly from Rust (bypassing the RN JS thread), with warm LRU caching.
  - Switch the input area between hidden, terminal keys and the composer; the choice is app-wide and survives restarts.
  - Type on mobile with the key rail (`Ctrl`/`Alt`/arrows/`PgUp`/`PgDn`), native key encoder, buffered `MessageComposer` with offline outbox queue, persistent command history, scrollback search, text selection ("Add to chat composer"), and offline read-only ANSI replay.
- **Key files & modules:**
  - UI: `LiveSessionView.tsx`, `SessionScreen.tsx`, `TerminalScreen.tsx`, `TerminalRendererHost.tsx`, `TerminalTabRail.tsx`, `MessageComposer.tsx`, `NativeTerminalInput.tsx`, `AnsiOutput.tsx`
  - Native packages: `packages/expo-saddle-terminal-input`
  - Rust: `rust/crates/saddle-ssh/src/{terminal_delivery.rs, terminal_submissions/}`, `rust/crates/saddle-ssh/src/host_runtime/{terminal/, terminal_admission/, submissions.rs, shell_directory.rs}`

### 5. Native Agent Chat View & Offline Transcripts

- **User stories:**
  - Toggle any supported agent pane (**Claude Code, Codex, OpenCode v1/v2, Pi, Antigravity CLI `agy`**) into a native normalized conversation view while keeping the warm terminal mounted.
  - Read GFM Markdown, syntax-highlighted code blocks, LaTeX math, Mermaid diagrams, SVG blocks, inline file diffs, collapsible/grouped tool cards, JSON tool output, inline images, and token/timing metadata.
  - Use slash commands, pinned user prompts, live activity strips, in-chat search, and offline saved-chat reading from embedded Rust Turso (`conversations.db`).
- **Key files & crates:**
  - Crates: `rust/crates/agent-transcript-core`, `rust/crates/agent-transcript-view` (MIT)
  - Rust: `rust/crates/saddle-ssh/src/{agent_sessions/, agent_transcript/, transcript_database/, chat_rows/, chat_search.rs, chat_capabilities.rs, prepared_markdown/, rich_text_html.rs, syntax_highlighting/, markdown_images.rs}`
  - UI: `AgentChatView.tsx`, `ChatToolCard.tsx`, `ChatToolGroup.tsx`, `ChatFileDiff.tsx`, `ChatSearchBar.tsx`, `ChatAttachment*.tsx`, `ChatImageGalleryProvider.tsx`, `ChatSlashCommands.tsx`, `MarkdownText.tsx`, `MermaidPreview.tsx`, `SvgPreview.tsx`, `JsonOutputViewer.tsx`, `NativeCodeBlock.tsx`

### 6. Android XR / Glasses Viewport & Head Tracking

- **User stories:**
  - Mirror the active SSH terminal or chat onto an attached Android `FLAG_PRESENTATION` display (e.g., XREAL Air 2 Pro at 1920×1080) without screen-recording permission or a second SSH session, resizing the terminal PTY to the glasses while keeping the keyboard/composer on the phone.
  - Show the active browser tab at desktop width or its configured viewport size. Head tracking pans down from the top at rest. A phone-only outline follows the visible region. Swiping the WebView scrolls the page. Opening browser panels clears the external display.
  - Tune independent **XR · Font size** (8–24 px) via settings or pinch-to-zoom without disturbing phone pane zoom; dismiss the IME and return to Herd on Android Back while staying connected.
  - Opt in to XREAL Air 2 Pro USB HID IMU head-tracking (`3318:0432`, interface 3) to pan vertically across a double-height terminal canvas with configurable bottom angle, dead zone, and sensitivity.
  - Record offline Android emulator user-journey storyboards (`artifacts/journeys/index.html`) simulating phone/glasses layouts and head pitch.
- **Key files & scripts:**
  - Native Android: `ExternalViewport.kt`, `ViewportPresentation.kt`, `XrealTracker.kt`, `XrealImu.kt`, `MainActivity.kt`, `SaddleDeviceModule.kt`
  - UI & Hooks: `TerminalScreen.tsx`, `TerminalRendererHost.tsx`, `SettingsScreen.tsx`, `src/browser/BrowserSurface.tsx`, `src/lib/presentationViewport.ts`, `src/hooks/usePresentationSize.ts`, `src/services/devicePreferences.ts`
  - QA: `apps/saddle/index.journeys.js`, `apps/saddle/src/stories/JourneyApp.tsx`, `tools/{build-android-xr.sh, build-android-journeys.sh, record-android-journeys.py, xr-journeys.json, xr_journey_report.py, test-android-xr-ui.py}`

______________________________________________________________________

## Secondary / Optional Features

| Feature                                  | User Stories                                                                                                                                                                                                              | Key Files / Modules                                                                                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **In-App Browser**                       | Open remote HTML files (serving parent directory over SSH local forward) and browse remote ports (`localhost:3000`, LAN IPs) through an SSH SOCKS5 `direct-tcpip` tunnel; manage tabs, bookmarks, cookies, and downloads. | `src/browser/`, `SaddleBrowserModule.kt`, `Browser*.kt`, `rust/crates/saddle-ssh/src/{browser_library.rs, browser_search_history.rs, remote_preview.rs, ssh/browser_proxy.rs}` |
| **Remote File Browser**                  | Browse active terminal CWD over SFTP; upload, download (with progress/ETA), edit, swipe-delete, and preview text/code/Markdown/images/PDFs/media.                                                                         | `RemoteFileManager.tsx`, `RemoteTextPreview.tsx`, `SftpDownloadService.kt`, `rust/crates/saddle-ssh/src/remote_ops.rs`                                                         |
| **Git Diff Review**                      | Inspect working-tree diffs via remote `git`, expand context, select lines, and send to chat composer ("Ask agent").                                                                                                       | `RemoteGitDiffPreview.tsx`, `RemoteGitRepositorySummary.tsx`, `rust/crates/saddle-ssh/src/git_review/`                                                                         |
| **GitHub repository discovery**          | Open the GitHub repository link for the active pane or SSH shell.                                                                                                                                                         | `SessionScreen.tsx`, `src/hooks/useGithubRepository.ts`, `src/services/remoteGithubQueries.ts`                                                                                 |
| **Local Alerts & Background Service**    | Notify/vibrate on `blocked`/`done`; Android foreground service keeps SSH sessions alive in background.                                                                                                                    | `HerdrBackgroundService.kt`, `src/services/{alerts.ts, backgroundMonitoring.ts}`                                                                                               |
| **Composer Attachments & Image Paste**   | Attach photos/files/clipboard images to prompts via atomic SFTP upload to `~/.whip/uploads`.                                                                                                                              | `AttachmentPasteSheet.tsx`, `ComposerUploadRows.tsx`, `ClipboardAttachmentModule.kt`                                                                                           |
| **Settings, Themes, i18n & Volume Keys** | 5 themes, fullscreen mode, custom backgrounds, font scaling, English-only UI strings (`en`), volume-key terminal actions, diagnostics logs.                                                                               | `SettingsScreen.tsx`, `src/theme.ts`, `src/i18n.ts`, `HerdrVolumeKeysModule.kt`, `AppLogsScreen.tsx`                                                                           |

______________________________________________________________________

## Complexity Evaluations (Keep vs. Drop Decision Guide)

### 1. Native Terminal View

- **Footprint:** **~25,900 LOC** total:
  - TypeScript UI/hooks (`TerminalScreen.tsx` 2.8k, `TerminalRendererHost.tsx` 2.1k, `TerminalBridgeController.ts`, `src/lib/terminal*`): **~8,900 LOC**
  - Rust terminal transport & delivery (`terminal_delivery.rs`, `host_runtime/terminal*`, `herdr_terminal.rs`, `app_core/terminal_rail.rs`): **~7,734 LOC** *(shared with Chat: `terminal_submissions.rs`)*
  - Native Rust→WebView bridges (`WhipTerminalWebViewBridge.kt`, `terminal-native.cpp`): **367 LOC**
  - Custom native keyboard/IME input (`packages/expo-saddle-terminal-input`): **2,050 LOC**
  - WebView xterm.js asset generator & bundled HTML (`tools/sync-terminal-assets.ts` + 9 helper modules + generated HTML): **~5,908 LOC**
- **Why it is complex:** Bounded Rust→WebView direct byte delivery (JNI bypassing RN JS), self-contained generated xterm.js HTML with CJK/symbol font-range fixes, custom Android `InputConnection` workarounds, warm WebView LRU pool, and offline scrollback replay.
- **Trade-off if dropped:** Saves ~20–23k LOC of high-maintenance plumbing, **but** you lose plain SSH shells, non-agent panes, TUI apps (`vim`, `htop`, interactive `sudo`, Herdr install shell), and terminal presentation on Android XR. Chat and browser presentation share the Android viewport independently of the terminal renderer.

### 2. In-App Browser

- **Footprint:** **~7,500 LOC** total (TypeScript `src/browser/` ~5,500 LOC, Android `SaddleBrowserModule.kt` + 7 helpers 1,119 LOC, Rust `browser_library.rs` + `browser_search_history.rs` + `remote_preview.rs` + `ssh/browser_proxy.rs` 916 LOC). Moderate maintenance complexity (mainly native WebView proxy lifecycle, cookies, and downloads).
- **Capabilities:**
  - **(a) Remote HTML files — Yes:** Opening an `.html`/`.htm` file from `RemoteFileManager` or a transcript link runs a one-shot `127.0.0.1:0` HTTP server on the remote host (preferring `python3` `ThreadingHTTPServer`, falling back to `node` `http.createServer`, 1-hour auto-shutdown) serving the **entire parent directory** so relative CSS, JS, and images load properly, tunneled over an SSH local port forward. Works **even when SSH Tunneling is OFF**, and stops the remote server when the tab closes.
  - **(b) Remote ports (`localhost:3000`, `127.0.0.1:8080`, LAN IPs) — Yes:** Enabling the per-host **SSH Tunneling** toggle starts a local SOCKS5 proxy over SSH `direct-tcpip` (`ssh/browser_proxy.rs`) bound to Android's `ProxyController`. Supports IPv4, IPv6, remote DNS resolution, LAN/private IPs, subresources, WebSockets, and HMR. *(Note: requires toggling per-host SSH Tunneling ON, whereas remote HTML previews auto-forward automatically.)*
