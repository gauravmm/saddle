---
name: minimal-risk-tests
description: Choose a small, risk-based test set for new Saddle code or prune existing Jest, Cargo, Kotlin, C++, and Python tests. Use for test retention criteria, redundant coverage, constant/style pins, FFI/security capability boundaries, and iterative suite pruning.
---

# Minimal risk-based tests

Choose the smallest useful test set for Saddle's owned contracts and accepted risks across TypeScript/React Native (`apps/saddle/__tests__`), Rust (`rust/crates/*`), Android/Kotlin (`apps/saddle/android`, `packages/*/android`), C++ UniFFI (`tools/check-terminal-callback-cleanup.ts`), and Python QA tooling (`tools/*.py`). Use the optional iterative procedure only for a sustained pruning pass or when refining repository-specific rules.

## Core rules

### 1. Establish the risk policy

- Use `GOVERNANCE.md`, `docs/ARCHITECTURE.md`, and user requirements to identify protected failure classes and accepted risks. A request to reduce test count never silently authorizes security, privacy, FFI-memory, data-loss, or crash-recovery regressions.
- Apply any reduction target across the agreed scope as a prompt for deeper review, never as a per-file quota. Do not invent an arbitrary percentage target.
- An observed regression is evidence of a failure mode, not an unconditional permanent retention requirement. Remove its unique detection only when the behavior is retired or the resulting risk is explicitly accepted — **except** never retire historical confidentiality, legacy-secret handling, or migration/backup-safety witnesses solely because the originating feature was removed (as long as legacy import/migration or retained legacy stores remain live).
- Name consequences precisely. Lost host-key verification, agent-forwarding confinement, credential redaction, legacy-secret migration/backup isolation, Android backup exclusion, SFTP atomic/symlink/preview confinement, bracketed-paste ESC neutralization, privileged WebView bridge confinement, external XR display privacy, UniFFI buffer cleanup, or pre-ADB/pre-write Python path confinement is a **security or safety consequence**, even when the code also formats or parses strings.

### 2. Test owned contracts at the right layer

- Identify the single authoritative owner of observable results, state transitions, and side effects:
  - **Rust (`saddle-ssh`, `herdr-protocol`, `agent-transcript-core`, `agent-transcript-view`):** SSH/ProxyJump transport, `known_hosts` trust & confirmation drift, agent-forwarding refusal, biometric/key-auth admission, credential/keychain transaction ordering & recovery, `app_database` secret rejection + legacy import/recovery, `AppCore`/`HostRuntime`/`HostState` reconciliation, generation fencing, terminal delivery & submission queue, transcript normalization & Turso WAL persistence, SFTP atomic transfers/resume/symlink confinement & token-protected local preview server, Git diff parsing, `gh` read retries.
  - **TypeScript / React Native (`apps/saddle/src`, `packages/webview-assets`):** thin platform effect adapters (`SessionConnectionPlatform`, `CredentialPlatform`), `useApplicationSecurity.ts` lock transitions & deferred-auth races, typed UniFFI error mapping, secret-free logging/diagnostics, privileged WebView terminal `onMessage` routing, Markdown sanitization & `MarkdownPreview` message/URL authority, Pele inline-SVG diagram limits, SVG inert-image CSP wrappers, XR presentation-size hook, navigation/back handling, and confirmation UI.
  - **Kotlin / Android & iOS native (`apps/saddle/android`, `packages/expo-saddle-terminal-input`, `packages/react-native-saddle-ssh`):** `SaddleBackupAgent` enforcement, `CredentialVaultModule` encryption/ID binding, `WhipTerminalWebViewBridge` native delivery/routing confinement, XREAL USB HID IMU parsing & crop bounds (`50..200` sensitivity gain vs `[0, 1]` crop), `ExternalViewport` / `ViewportPresentation` selection & lock teardown, custom terminal `InputConnection` & key encoder.
  - **C++ UniFFI boundary (`tools/check-terminal-callback-cleanup.ts`, `terminal-native.cpp`):** `RustBuffer` ownership on normal calls, exceptions, conversion failures, and teardown, plus direct native terminal-delivery buffer copies.
  - **Python tooling (`tools/*.py`):** pre-ADB flow-ID validation, emulator-only device guard, exact instrumentation class/method/status parsing, and pre-write + pre-read path confinement (`index.html` and PNGs, including symlinks) & HTML escaping across `record-android-journeys.py` and `xr_journey_report.py`.
- Prefer one representative successful path plus selected consequential edges. Branch reachability, input variety, and scenario names alone do not earn tests.
- Keep consumer checks for independently breakable wiring, arguments, authorization, or transaction boundaries. A helper unit test cannot detect a caller that forgets to call the helper (e.g., `useApplicationSecurity.ts` allowing a late auth completion to clear a newer lock, or `record-android-journeys.py` passing an unvalidated flow ID into `adb shell am instrument` before `xr_journey_report.py` runs).
- Use the smallest scope that detects the failure faithfully. Crash/restart durability (Turso WAL checkpoints, legacy secret import/recovery across reopen, credential-transaction journal repair, SFTP non-replay after restart) requires real store reopen / fresh coordinator construction; repeated calls on one in-memory handle do not prove restart safety.
- Combine related assertions about one operation or state transition; keep unrelated failure mechanisms separate.
- Refactor toward a cohesive owner or pure function when it removes meaningful test setup complexity, while preserving native module names, UniFFI signatures, and persisted storage keys. Avoid abstractions invented solely for mocks.

### 3. Require marginal value

- For every additional test case, state a plausible trigger, its consequence, and the detection it adds beyond the retained set. Matrix rows (`test.each` / `it.each`) need a real interaction to justify each combination.
- Give speculative coverage less weight when an identified ordinary check reliably catches the fault. Never equate low visibility with low consequence.
- Classify every proposed removal into one of five categories:
  1. **Retired behavior** (e.g., Tailcat runtime scripts, voice fixture, removed `agent-browser-control` crate, dead helper with zero production callers — after verifying historical-data confidentiality).
  2. **Configuration / constant inspection** (e.g., raw hex color values in `theme.ts`, static Tailwind spacing tokens, literal English marketing copy in `en.ts`).
  3. **Redundant coverage** (requires naming the retained witness covering the **exact** same path, boundary, and both positive/negative assertions — verify every assertion in the candidate file before calling it redundant).
  4. **Upstream responsibility** (re-testing `marked`, `DOMPurify`, `i18next`, `xterm.js`, `serde`, or React Native internals rather than Saddle's configuration/adapter).
  5. **Accepted risk** (explicitly names every lost detection; mark as proposed acceptance pending owner sign-off when user-visible or non-trivial).
- Similar test names, shared fixtures, line coverage, or green runs do not prove redundancy.

### 4. Replace configuration pins with constraints (distinguish dynamic behavior)

- Drop tests that merely pin chosen design/config values or restate inspectable constants (palette hex codes, Tailwind spacing strings, static copy literals).
- **Distinguish dynamic behavior from inspectable constants:** Precedence rules (monospace overriding weight classes), platform-specific presentation rules (iOS `overFullScreen`), semantic state-signaling mappings (disconnected vs reconnecting), arbitrary regex parsing, animation direction/continuity, and frame-rate/dropped-frame budgeting are **behavioral contracts**, not mere constants. Either retain compact invariants for them or record explicit owner-approved accepted risk for each discarded behavior.
- Enforce real validity relationships as invariants instead of value snapshots: keep `diffColors.test.ts` (WCAG >= 4.5:1 contrast invariant), keep non-overlapping viewport clearance invariants instead of exact pixel sums in `floatingChrome.test.ts`, and use exact permitted-set checks (not `arrayContaining`) for `backup_rules.xml` / `data_extraction_rules.xml`.
- Enforce external input and safety constraints explicitly at runtime (not only in debug assertions that release builds strip).
- Distinguish static settings from generated build outputs and security manifests: **keep** checks on `AndroidManifest.xml`, backup/network/FileProvider XMLs, generated WebView assets, native Markdown patch integrity, and AGPL license notices.

### 5. Protect unavailable capabilities and security fences

- For every capability Saddle deliberately withholds or fences, keep one focused witness at the effective boundary:
  - Changed SSH host keys, weak host keys, and unsupported host certificates never enter unknown-host approval (`ssh/tests.rs`, `app_core/connection/tests.rs`, `ssh_workflows/tests.rs`, `knownHosts.test.ts`), approval cannot drift to a modified target, and authorized public host keys persist cleanly in `known_hosts`.
  - Remote SSH servers cannot invoke agent forwarding when disabled, inappropriately authenticated, or after session replacement (`ssh/mod.rs`).
  - Private credentials and legacy secret fields never enter `app_database` metadata, logs, error strings, or unencrypted backups — and are remediated even in **previously migrated databases** containing an existing migration receipt (`app_database/tests.rs` write + legacy-import + already-migrated remediation tests, `credentialTransactions.test.ts`, `SaddleBackupAgent`, `CredentialVaultModule`), while authorized public host keys persist normally and redacted diagnostics omit all key material.
  - Backgrounding locks both app UI and SSH workflows (`useApplicationSecurity.ts`), and a late auth success cannot clear a newer lock triggered by a second background transition; background startup restore cannot open interactive editors or navigate.
  - External XR display tears down and clears stale sensitive frames on lock, backgrounding, or source detachment (`ExternalViewport.kt`).
  - Privileged terminal WebView bridges enforce one of two achievable confinement models (confined local `file:///android_asset/` document with zero untrusted nav/subframes, OR dedicated HTTPS `WebViewAssetLoader` origin with exact origin + `isMainFrame` + safe fallback) independently across `WhipTerminalWebViewBridge.kt/.mm` and `TerminalRendererHost.tsx`; Markdown (`MarkdownPreview.tsx`), inline-SVG Pele diagrams (`diagram-renderer.js`), inert-`<img>` SVG (`svgPreview.ts`), **code editor remote-write authority** (`CodePreview.tsx:133-149` -> `RemoteFileManager.tsx:910-928` rejecting stale/read-only/wrong-document saves), and general browser each enforce their own distinct authority boundary.
  - SFTP transfers refuse changed-source resume, premature-EOF publication, symlink directory escapes (offline confinement witness in `ci` + live OpenSSH witness in `release`), and unauthenticated/post-close local preview-server requests (`ssh/file_download/tests.rs`, `app_database/downloads/tests.rs`, `ssh/directory_download.rs`, `ssh/tests.rs:1682-1701`, `ssh/mod.rs`).
  - GitHub write/mutation operations never enter the `gh` read-retry path (`host_runtime/github/tests.rs`); ambiguous terminal submissions never auto-replay (`terminal_submissions/tests.rs`).
  - Pasted terminal payloads neutralize ESC (`\u001b` -> `\u241b`, `terminalPaste.test.ts`) while trusted clipboard framing emits genuine bracketed-paste delimiters (`terminalClipboardPaste.test.ts`).
  - Android XR QA scripts validate flow IDs before ADB, refuse physical devices (`android_emulator.py`), and confine `index.html` and PNG destinations (including symlinks) BEFORE writing or reading (`record-android-journeys.py`, `xr_journey_report.py`).
- Require nonempty observations so an absent mock or empty list cannot make a security witness pass vacuously.
- Use doubles or traps that block real external effects before credentials, transport, ADB, or filesystem writes occur.
- Distinguish static source scans (`@typescript-eslint/no-restricted-imports` + AST rules for literal `require()`/`import()`) from runtime confinement; keep runtime witnesses where dynamic wiring or native calls could bypass static checks.

### 6. Keep dependency coverage proportionate

- Test Saddle's adapters, configuration flags, patching, and error translation (`react-native-enriched-markdown` patch check, `DOMPurify` & Pele configs, `russh` known-host & forwarding callbacks, `turso` WAL durability, `expo-camera` Google QR scanner lifecycle).
- Do not recreate upstream parser, crypto, or UI-framework suites.
- Retain specific upstream-compatibility regressions (like CJK/surrogate-pair font runs or Android IME `InputConnection` quirks) only while the risk remains active.

### 7. Measure and validate honestly

- Report collected test cases (including `.each` expansions), test files, test lines, and wall-clock runtime separately for each runner (Jest, Cargo, Kotlin JVM, C++, Python). Folding cases into a `for` loop or cramming unrelated assertions into one `test()` does not reduce behavioral complexity.
- Remove unused fixtures, mocks, and `test-support/` helpers after pruning; verify no other file imports them first. Never convert opt-in mocks (such as `react-native-css-interop/jsx-runtime`) into global `jest.setup.js` mocks without proving equivalence across non-participating suites.
- Run affected suites and required gates. Compilation errors, skipped tests, `test.todo`, vacuous early returns (`if !has_tool { return Ok(()); }`), `#[ignore]` without infrastructure justification, and zero-test runs never count as passing validation.
- Report every accepted or proposed detection loss alongside the reduction numbers.

## Optional: iterative pruning and local rule discovery

Use this procedure for large pruning passes (such as Saddle's 248 Jest suites / 53k test LOC or 5 mega-test files over 2,000 LOC):

1. **Establish baseline:** Record git SHA, exact pass/fail/skip/todo counts and runtime per runner, and separate compile-broken/dead suites from passing suites.
2. **Record repo policy:** Keep Saddle-specific protected witnesses, accepted losses, and state owners in `GOVERNANCE.md`, not hardcoded into general skill prose.
3. **Pick a small cohesive tranche:** Choose 1–2 subsystems (e.g., theme/style tests, or one mega-file like `agentChatViewport.test.tsx`), read every test body and its owning code, propose cuts with classifications, and state every detection lost.
4. **Prune and validate:** Keep existing protected witnesses intact until replacements pass. Run Jest/Cargo/Gradle/Python checks and separate environment limits from application failures.
5. **Review independently:** Have a separate reviewer (or fresh adversarial pass) audit removals for accidental loss of security/fencing/caller/behavioral witnesses and misclassified risk.
6. **Synthesize rules and test on a fresh tranche:** Convert concrete disagreements into clear retention criteria (triggering example, counterexample, scope) in `GOVERNANCE.md`. Try the revised rules on a **fresh tranche** without prescribing which tests to delete and verify another reviewer reaches compatible decisions. Re-check earlier tranches if a refinement exposes a gap.
7. **Maintain and reconcile a per-file ledger:** Track status (`inventoried`, `inspected`, `changed`, `validated`), retained contracts, removal categories, accepted losses, review verdicts, and counts. Reconcile the final ledger against the full inventory before handoff, and commit each coherent round **only when authorized** and required checks are complete.
