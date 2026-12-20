# Saddle — Feature & User-Story Map

> **Product direction:** Saddle is a focused fork of Whip (v2.9.1) revamped around one primary job: **connecting to Herdr and interacting with remote spaces, terminals, and AI coding agents** (on phone and Android XR glasses). Non-core subsystems — especially the in-app browser, reverse-control "Phone Use", real-time voice/TTS, and upstream monetization scaffolding — are primary candidates to strip.

![Saddle logo](assets/saddle-logo.svg)

---

## Navigation Overview

Top-level tabs (`src/components/AppShell.tsx`, `BottomNavigation.tsx`):
- **Hosts** — Saved SSH hosts, connection setup, and recovery.
- **Herd** — Multi-host Herdr attention queue, spaces, and agent supervision.
- **Terminal** — Immersive remote terminal and native agent chat view (hides bottom nav).
- **More** — Settings, preferences, XR options, diagnostics, and auxiliary screens.

---

## Tier 1 — Core: Herdr Connection & Interaction *(Keep & Focus)*

### 1.1 SSH Transport, Hosts, ProxyJump & Credentials
- **User stories:**
  - Save and manage SSH host profiles (direct SSH and nested OpenSSH-style `ProxyJump` chains, optional SSH agent forwarding).
  - Verify server identities with strict `known_hosts` enforcement (prompt on first sight, hard-reject changed host keys).
  - Store passwords, private keys, and passphrases safely in Android Keystore / iOS Keychain, with a reusable biometric-protected Global SSH Keychain and optional app-resume biometric lock (`AppAccessLock`).
  - Recover automatically across network switches and app resume, with latency telemetry.
- **Key files & crates:**
  - Rust: `packages/react-native-whip-ssh/rust/src/{ssh/, ssh_workflows/, credential_transactions/, host_profiles.rs, app_database/}`, `host_runtime/{connection.rs, host_latency.rs, monitoring.rs}`
  - Native: `CredentialVaultModule.kt`, `OptionalCredentialBackup.kt`, `WhipBackupAgent.kt`, `WhipBackup.swift`
  - UI & TS: `HostsScreen.tsx`, `ConnectionScreen.tsx`, `NewHostScreen.tsx`, `JumpHostSelect.tsx`, `KnownHostsScreen.tsx`, `TrustHostSheet.tsx`, `GlobalKeychainScreen.tsx`, `AppAccessLock.tsx`, `src/services/{hostProfiles.ts, knownHosts.ts, sessionConnections.ts, credentialTransactions.ts, credentialVault.ts}`
- **Coupling:** Core foundation. *(Encrypted cloud Block Store backup is separable; Keychain + `CredentialCoordinator` are core.)*

### 1.2 Herdr Protocol & Multi-Host `AppCore` State
- **User stories:**
  - Connect seamlessly to legacy Herdr (protocols 17–22 over Unix sockets via SSH stream-local channels) and generation-1 Herdr Core (`hc` OpenRPC multiplexed framing with `hc connect` fallback).
  - Maintain authoritative per-host `HostState` (spaces/workspaces, tabs, panes, layouts, focus, agent session identity) and multi-host `AppCore` session restoration on startup.
- **Key files & crates:**
  - Crate: `crates/herdr-protocol` (MIT, transport-neutral legacy + `hc` codec/types/events)
  - Rust: `rust/src/{app_core/, host_runtime/, host_state.rs, herdr_api.rs, herdr_codec.rs, herdr_connection.rs, herdr_events.rs, herdr_selection.rs, herdr_terminal.rs, hc_transport/}`
  - Schemas: `protocol/herdr-api-v{17,18,19,20}.schema.json`
  - TS: `src/services/{HerdrClient.ts, herdrSocketPathCache.ts, herdrSnapshotCache.ts}`, `src/hooks/{useAppCoreSessions.ts, useSessionRuntimeManager.ts}`
- **Coupling:** Core foundation.

### 1.3 Herd Attention Queue & Multi-Host Supervision
- **User stories:**
  - Watch all connected hosts in a single actionable attention queue ordered by agent state (`blocked`, `done`, `working`, `idle`, `unknown`) or server `shell.snapshot.v1` order.
  - Filter by host rail or space/workspace rail, search tabs by name or CWD, pin/unread items, swipe to close tabs.
  - Launch or restart agents/commands with persistent history, and install/start/check Herdr on a remote host over SSH (`HerdrInstallPopup`).
- **Key files & modules:**
  - UI: `HerdScreen.tsx`, `HerdHostSetup.tsx`, `HerdrInstallPopup.tsx`, `LiveSessionRail.tsx`, `WorkspaceRail.tsx`, `AgentActionsPopup.tsx`, `AgentTypeIcon.tsx`, `PaneDetail.tsx`, `ResourceEditorSheet.tsx`
  - Native module: `modules/whip-native-spinner` (native working indicator)
  - Logic/Rust: `src/herdQueue.ts`, `src/lib/agentStatus*.ts`, `src/hooks/useHerdrInstallation.ts`, `rust/src/host_runtime/{agents.rs, agent_controls.rs, agent_view.rs, core_attention.rs, core_projection.rs, herdr_setup.rs}`
- **Coupling:** Tightly coupled to Herdr. *(Note: `AgentActionsPopup` has links to Browser/Shizuku/Phone Use that should be trimmed when those features are removed.)*

### 1.4 Remote Terminal Surface (Herdr Panes & Plain SSH Shells)
- **User stories:**
  - Attach to Herdr panes via direct binary `AttachTerminal` streams (bypassing Herdr TUI chrome) or open plain SSH login-shell tabs when Herdr isn't running.
  - Render high-throughput ANSI output via native WebView running xterm.js fed directly from Rust (bypassing the RN JS thread), with warm LRU caching.
  - Type efficiently on mobile with the hardware/soft key rail (`Ctrl`/`Alt`/arrows/`PgUp`/`PgDn`), native key encoder, buffered `MessageComposer` with offline outbox queue, persistent command history, scrollback search, text selection ("Add to chat composer"), and offline read-only ANSI replay.
- **Key files & modules:**
  - UI: `LiveSessionView.tsx`, `SessionScreen.tsx`, `TerminalScreen.tsx`, `TerminalRendererHost.tsx`, `TerminalTabRail.tsx`, `MessageComposer.tsx`, `NativeTerminalInput.tsx`, `AnsiOutput.tsx`, `HostSessionRecoveryScreen.tsx`
  - Native packages/modules: `packages/expo-whip-terminal-input`, `modules/whip-terminal-assets`, `modules/whip-session-navigation`
  - Rust: `rust/src/{terminal_delivery.rs, terminal_submissions/}`, `rust/src/host_runtime/{terminal/, terminal_admission/, submissions.rs, shell_directory.rs}`
  - TS: `src/services/{TerminalBridgeController.ts, terminalAssets*.ts, terminalComposerPersistence.ts, terminalHistory.ts, persistedTerminals.ts}`, `src/lib/offlineTerminalBackend.ts`
- **Coupling:** Core foundation.

### 1.5 Native Agent Chat View & Offline Transcripts
- **User stories:**
  - Toggle any supported agent pane (**Claude Code, Codex, OpenCode v1/v2, Pi, Antigravity CLI `agy`**) into a native normalized conversation view while keeping the warm terminal mounted.
  - Read GFM Markdown, syntax-highlighted code blocks, LaTeX math, Mermaid diagrams, SVG blocks, inline file diffs, collapsible/grouped tool cards, JSON tool output, inline images, and token/timing metadata.
  - Use slash commands, pinned user prompts, live activity strips, in-chat search, and offline saved-chat reading from embedded Rust Turso (`conversations.db`).
- **Key files & crates:**
  - Crates: `crates/agent-transcript-core`, `crates/agent-transcript-view` (MIT)
  - Rust: `rust/src/{agent_sessions/, agent_transcript/, transcript_database/, chat_rows/, chat_search.rs, chat_capabilities.rs, prepared_markdown/, rich_text_html.rs, syntax_highlighting/, markdown_images.rs}`
  - UI: `AgentChatView.tsx`, `ChatToolCard.tsx`, `ChatToolGroup.tsx`, `ChatFileDiff.tsx`, `ChatSearchBar.tsx`, `ChatAttachment*.tsx`, `ChatImageGalleryProvider.tsx`, `ChatSlashCommands.tsx`, `AgentInteractionControls.tsx`, `MarkdownText.tsx`, `MermaidPreview.tsx`, `SvgPreview.tsx`, `JsonOutputViewer.tsx`, `NativeCodeBlock.tsx`
- **Coupling:** Tightly coupled to Herdr pane `agent_session` identity + SSH streams.

### 1.6 Android XR / Glasses Viewport & Head Tracking
- **User stories:**
  - Mirror the active SSH terminal or chat onto an attached Android `FLAG_PRESENTATION` display (e.g., XREAL Air 2 Pro at 1920×1080) without screen-recording permission or a second SSH session, resizing the terminal PTY to the glasses while keeping the keyboard/composer on the phone.
  - Tune independent **XR · Font size** (8–24 px) via settings or pinch-to-zoom without disturbing phone pane zoom; dismiss the IME and return to Herd on Android Back while staying connected.
  - Opt in to XREAL Air 2 Pro USB HID IMU head-tracking (`3318:0432`, interface 3) to pan vertically across a double-height terminal canvas with configurable bottom angle, dead zone, and sensitivity.
  - Record offline Android emulator user-journey storyboards (`artifacts/journeys/index.html`) simulating phone/glasses layouts and head pitch.
- **Key files & scripts:**
  - Native Android: `ExternalViewport.kt`, `ViewportPresentation.kt`, `XrealTracker.kt`, `XrealImu.kt`, `MainActivity.kt`, `WhipDeviceModule.kt`
  - UI & Hooks: `TerminalScreen.tsx`, `TerminalRendererHost.tsx`, `SettingsScreen.tsx`, `src/hooks/usePresentationSize.ts`, `src/services/devicePreferences.ts`
  - Docs & QA: `docs/android-xr.md`, `index.journeys.js`, `src/stories/JourneyApp.tsx`, `scripts/{build-android-xr.sh, record-android-journeys.py, xr-journeys.json, xr_journey_report.py, test-android-xr-ui.py}`
- **Coupling:** Cleanly layered Android presentation layer (zero Rust/Herdr protocol changes).

---

## Tier 2 — Useful Adjacent / Optional Features *(Decide Keep vs. Trim)*

| Feature | User Stories | Key Files / Crates | Coupling & Notes |
| --- | --- | --- | --- |
| **Remote File Browser** | Browse active terminal CWD over SFTP; upload, download (with progress/ETA), edit, swipe-delete, and preview text/code/Markdown/images/PDFs. | `RemoteFileManager.tsx`, `RemoteTextPreview.tsx`, `SftpDownloadService.kt`, `rust/src/remote_ops.rs` | Modular; runs over `HostRuntime` SFTP. |
| **Git Diff Review** | Inspect working-tree diffs via remote `git`, expand context, select lines, and send to chat composer ("Ask agent"). | `RemoteGitDiffPreview.tsx`, `RemoteGitRepositorySummary.tsx`, `rust/src/git_review/` | Modular; uses auxiliary SSH exec. |
| **GitHub CLI (`gh`) Viewer** | Browse/search Issues, PRs, Actions, Releases, and Commits; comment/review/merge PRs; view/rerun workflow logs via host `gh`. | `GithubDiscoveryPopup.tsx`, `rust/src/github/`, `src/services/remoteGithubQueries.ts` | Modular; completely optional. |
| **Tailcat WireGuard Mode** | Connect across NATs without Tailscale using embedded WireGuard + DERP relay and optional built-in Tailcat SSH. | `crates/tailcat-client`, `TailcatSettings.tsx`, `TailcatQuickStartGuide.tsx` | Cleanly separable transport option. |
| **QR Pairing (`whipair`)** | One-shot QR onboarding (WP4) to authorize a permanent SSH key without a relay; public key QR sharing. | `crates/whipair-protocol`, `whipair/`, `GoogleQrScanner.tsx`, `rust/src/pairing/` | Standalone onboarding flow. |
| **Local Alerts & Background Service** | Notify/vibrate on `blocked`/`done`; Android foreground service keeps SSH sessions alive in background. | `HerdrBackgroundService.kt`, `src/services/{alerts.ts, backgroundMonitoring.ts}` | Light and useful for Herdr supervision. |
| **Remote Push Relay (Opt-in)** | Install `whip-notify` Herdr plugin over SSH and receive HPKE-encrypted push alerts via Cloudflare `notify-relay` when app is closed. | `whip-notify/`, `notify-relay/`, `rust/src/notification_crypto.rs`, `RemoteNotificationsSection.tsx` | Cleanly opt-in and removable. |
| **Composer Attachments & Image Paste** | Attach photos/files/clipboard images to prompts via atomic SFTP upload to `~/.whip/uploads`. | `AttachmentPasteSheet.tsx`, `ComposerUploadRows.tsx`, `ClipboardAttachmentModule.kt` | Medium coupling to `MessageComposer` + SFTP. |
| **On-Device Dictation** | Tap mic in composer to dictate prompts using OS speech recognition (`expo-speech-recognition`) without cloud voice calls. | `composerSpeechInput.ts`, `useComposerSpeechInput.ts` | Separable from the 9 voice/TTS crates; optional for hands-free XR typing. |
| **Settings, Themes, i18n & Volume Keys** | 5 themes, font scaling, custom backgrounds, 6 locales (`en`, `es`, `fr`, `ja`, `zh-Hans`, `zh-Hant`), volume-key terminal actions, diagnostics logs. | `SettingsScreen.tsx`, `src/theme.ts`, `src/i18n.ts`, `HerdrVolumeKeysModule.kt`, `AppLogsScreen.tsx` | Keep Settings/Themes/Logs; backgrounds/i18n/volume keys can be simplified. |

---

## Tier 3 — Non-Core / Primary Cut Candidates *(Strip for a Lean Herdr Client)*

| Feature Area | What It Does | Major Assets to Remove | Removability |
| --- | --- | --- | --- |
| **In-App Browser & Port-Forwarding Previews** | Multi-tab WebView browser, SSH localhost/LAN tunneling, bookmarks/history, cookies, downloads, remote HTML preview. | Entire `src/browser/` (~45 files), `WhipBrowserModule.kt` + 6 Android browser files, `WhipBrowser.{h,m}`, `rust/src/{browser_library.rs, browser_search_history.rs, remote_preview.rs}`. *(Terminal/chat links fall back to system browser.)* | **Cleanly removable** |
| **Phone Use (Reverse-Control MCP + Shizuku)** | Exposes browser automation, phone sensors/camera/location/clipboard, and privileged Android Shizuku shell execution to remote agents over SSH reverse forwarding. | `crates/agent-browser-control`, entire `rust/src/reverse_control/`, 6 Android Shizuku/Privileged files + `IWhipPrivilegedService.aidl`, `WhipDeviceTools.kt`/`WhipDevice.m` *(preserve only XR presentation-size hook in `WhipDeviceModule.kt`)*. | **Cleanly removable** |
| **Voice Calls (Local + OpenAI + Global) & TTS / Phonon** | Real-time WebRTC/Opus/VAD voice calls, floating voice orb, Android Telecom integration, Global Voice Assistant, automatic/manual TTS read-aloud, Phonon local neural TTS, shake-to-stop, OpenAI STT/TTS. | **9 Rust crates** (`audio-ingress`, `mobile-speech`, `native-credentials`, `phonon-local`, `speech-timeline`, `voice-call-{controls,local,media,openai}`), ~15 Rust modules, ~14 Android Kotlin files, ~20 TS services/components. | **Cleanly removable** |
| **Monetization & Upstream Community Scaffolding** | RevenueCat Cowboy/Rancher entitlements & paywall, crypto Tip Jar, Cloudflare `feedback-worker`, usage-time charts, upstream GitHub release update checker, reserved Whip/Cowboy/Rancher artwork. | `src/billing/`, `rust/src/billing/`, `feedback-worker/`, `TipJarSection.tsx`, `FeedbackSection.tsx`, `UsageSection.tsx`, `MembershipSection.tsx`, `CheckForUpdates.tsx`, `assets/{icon.png, whip-mark.png, whip-cyborg-hand-concept.svg, cowboy.png, rancher.png}`. | **Cleanly removable** |
