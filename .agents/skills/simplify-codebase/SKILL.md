---
name: simplify-codebase
description: Review, plan, or execute a cleanup pass over the Saddle codebase — collapsing duplication, splitting god-components or multi-job modules, simplifying TypeScript/Rust/Kotlin/Python APIs, replacing hand-rolled machinery with installed dependencies, and deleting dead or retired code (such as leftover Whip/Tailcat/billing/voice remnants). Use when asked to simplify, clean up, refactor broadly, reduce duplication or test count, consolidate abstractions, or write a refactor spec. Not for adding features or hunting bugs.
---

# Simplifying the Saddle codebase

The goal is fewer concepts, not fewer characters. A pass that removes 500 lines and adds two new indirections has lost.

## Principles

- Programmer time is expensive. Optimize for simplicity, interpretability, and elegance over cleverness, configurability, or preserving historical structure from upstream Whip.
- Favor the design easiest to explain to a new maintainer, and fewer concepts over more generic ones.
- Favor explicit dominant paths over symmetric but rarely used alternatives.
- Move complexity to one well-named boundary rather than spreading it across helpers. In Saddle, **Rust (`AppCore`, `HostRuntime`, `HostState`, `CredentialCoordinator`, `KnownHostRepository`, `TerminalSubmissionQueue`) owns state machines, transport, durability, and protocol logic; React Native owns thin presentation and platform adapters.** Never drift business logic back into React hooks/components.
- Transform before erasure: do cleanup, filtering, truncation, and policy decisions while data is in its richest typed form (Rust domain types / typed UniFFI projections), and serialize or adapt at one clear boundary.
- Keep type distinctions that encode real invariants (e.g., `HOST_KEY_UNKNOWN` vs `HOST_KEY_CHANGED` vs `UNSUPPORTED_HOST_CERTIFICATE`, generation/epoch tokens, native permits). Merge types only when differences are decorative.
- Use `assert` / `debug_assert!` for internal invariants and impossible states, typed errors (`thiserror` / typed UniFFI errors) for runtime failures, and structured return types for interfaces likely to grow. Never use `unwrap()`/`expect()` in Rust production code.
- If a feature or platform path is retired (e.g., Tailcat, billing/RevenueCat, voice calls, legacy Herdr v17–22), take the clean break instead of keeping shims — **except** never retire historical confidentiality, legacy-secret rejection, or migration/backup-safety invariants for persisted user data (section 13).

Work in this order. Each step is cheap and makes the next one smaller.

## 1. Read before proposing

Read the entire target subsystem if it is under ~5,000 lines. Do not sample. Half the findings in a real cleanup come from noticing two files solved the same problem differently, which grep misses.

For larger cross-subsystem passes (Saddle is ~235k LOC across TS, Rust, Kotlin, Swift, WebView assets, and Python), delegate read-only surveys to subagents when independent subsystem ownership warrants it (`apps/saddle/src`, `apps/saddle/__tests__`, `rust/crates/saddle-ssh`, `rust/crates/{herdr-protocol,agent-transcript-*}`, `apps/saddle/android` + `packages/*`, `tools/`), keep the cross-layer core yourself, and verify every claim before repeating it. Subagents over-claim, especially about dead code and cross-FFI callers.

Read the project's docs first (`README.md`, `GOVERNANCE.md`, `docs/ARCHITECTURE.md`, `docs/feature-map.md`, `docs/DEBUG.md`), while staying alert for doc drift (verify claims against actual code on disk). Never remove an apparent redundancy that enforces a security, FFI ownership, historical confidentiality, or crash-recovery boundary.

## 2. Measure before believing

Run measurements before forming theories:

```sh
# Where the mass is
wc -l apps/saddle/src/components/*.tsx apps/saddle/src/services/*.ts apps/saddle/src/hooks/*.ts | sort -n | tail -n 20
wc -l $(find rust/crates -name '*.rs') | sort -n | tail -n 20
wc -l apps/saddle/__tests__/*.test.* | sort -n | tail -n 20

# Churn (strongest signal of multi-job files)
git log --since="90 days ago" --pretty=format: --name-only | grep -v '^$' | sort | uniq -c | sort -rn | head -n 25
```

Check actual state on disk: test compile/pass/fail counts, build/artifact sizes, duplicate lockfiles, and broken configs. A spec claiming a subsystem exists when zero source files reference it is doc debt to clean, not a constraint to preserve.

## 3. Check the dependency tree before adding a dependency

Before proposing any package or crate, check what is already in `package-lock.json` or `rust/Cargo.lock`:

```sh
npm ls <candidate>
cargo tree --manifest-path rust/Cargo.toml -i <candidate>
```

Compare candidates on install/APK/IPA footprint, Expo SDK / React Native compatibility (`package.json` + `.github/dependabot.yml` version pins), sync/async fit (Tokio in Rust, Hermes/JSI in RN), AGPL-3.0 license compatibility (`tools/check-license-notices.ts`, `tools/check-cargo-license-notices.ts`), and whether its distinctive feature is actually used.

## 4. Find duplication by shape, not by name

Grep for the pattern, not the identifier:

- **Duplicate Cargo/lint configs:** identical `[lints.clippy]` tables and `clippy.toml` files copied across crates instead of `[workspace.lints.clippy]` (with explicit `[lints] workspace = true` per crate) and a workspace `rust/clippy.toml`.
- **Duplicate Jest setup boilerplate:** identical `jest.mock('react-native-css-interop/jsx-runtime', ...)` (83 files) or mock module wiring repeated per test file — extract into an **opt-in shared mock helper** under `apps/saddle/test-support/` (do not move JSX mocks globally into `jest.setup.js` without proving NativeWind Babel-transform equivalence across the remaining suites).
- **Error-to-UI mapping wrappers:** repeated native-error classification helpers across hooks/services instead of one mechanical mapper from UniFFI tagged errors.
- **Encodings of one type:** timestamps as ISO strings vs epoch millis, host IDs normalized in two ways, or path joining split between JS and Rust (Rust owns remote Unix path normalization).
- **Indirection records with one implementation:** callback structs or adapter interfaces with a single concrete implementation; flatten to direct calls unless it is a documented platform effect boundary (`SessionConnectionPlatform`, `CredentialPlatform`).
- **Repeated declarative options:** repeated React Query options, modal presentation props, or test fixture builders that belong in defaults or one support helper.
- **Cross-boundary leaks:** React components importing generated wire contracts (`**/generated/**`, `**/*herdrApiBridge*`) or bypassing application hooks/services. Inspect the actual `.eslintrc.js` import matrix before claiming a boundary is enforced (`App.tsx` currently restricts `react-native-saddle-ssh`, whereas general components restrict wire contracts and `ConnectionScreen.tsx` / `GlobalKeychainScreen.tsx` intentionally import key-generation APIs).

## 5. Local simplifications

Inside functions, components, hooks, and Rust modules:

- Fewer branches, temporary variables, and mutable state; prefer early returns and direct data flow.
- Delete pass-through stub functions and one-line wrappers that hide no policy and are not FFI/test seams.
- Extract a cohesive module or struct when state and behavior travel together, the same parameter bundle repeats, or lifecycle cleanup spreads across call sites.
- Collapse duplicate parsing, normalization, validation, or formatting into one path.
- Replace boolean- or sentinel-heavy control flow with TypeScript discriminated unions or Rust `enum`s (`switch-exhaustiveness-check` / exhaustive `match`).
- Replace open-coded guards for impossible states with `assert` / `unreachable!` (only when genuinely unreachable; use typed errors across FFI and external I/O).

## 6. Structural simplifications

- **API surface:** Fewer arguments, fewer optional knobs, fewer overlapping entrypoints. Fold implicit-target and explicit-target variants into one.
- **Special cases:** Fold repeated inline cases into one dispatch path when the abstraction is real.
- **Gadgets & retired scaffolding:** Code for removed features (Tailcat runtime, billing/RevenueCat, voice calls, `notify-relay`, `feedback-worker`, legacy Herdr v17–22, dead patches such as `expo-speech-recognition+*.patch`), compatibility layers with no users, and caches/wrappers that add indirection without paying rent.
- **Parallel representations:** Dual JS + Rust ownership of the same state (keep Rust authoritative and React as a mechanical projection).
- **Split ownership:** Too many layers mutating the same lifecycle (e.g., component + hook + service + native module all tracking terminal/XR readiness).
- **Speculative abstractions:** Plugin systems, config knobs, or generic wrappers built for hypothetical future callers.
- **N calls in a loop:** Repeated SSH exec, SFTP stat, Turso queries, or ADB commands inside a loop over unbounded items. Batch into one call + membership check.

## 7. Count call sites before extracting

Duplication is not automatically worth removing. Three call sites of a five-line block do not need a new module.

Extract when the duplicated code carries a **decision** — a security rule, retry policy, generation fence, shell quoting, path confinement, or default — because copies will drift wrong. Leave pure shape alone. Never create an abstraction for one caller on the promise that a second is coming.

## 8. One file, one goal

Split a file when it holds multiple jobs a reader must hold in their head at once, not merely when it is long. Test: can you describe the file's responsibility in one sentence without "and"?

In Saddle, prime candidates are high-churn god-components (`TerminalScreen.tsx`, `SessionScreen.tsx`, `TerminalRendererHost.tsx`, `AgentChatView.tsx`, `HerdScreen.tsx`, `RemoteFileManager.tsx`, `SettingsScreen.tsx`) and their 2,000–3,500 LOC test files.

When splitting:

- Prefer moving *out* the piece that does not belong to the file's name (e.g., XR viewport wiring out of `TerminalScreen.tsx`, or a dedicated sub-sheet out of `SettingsScreen.tsx`).
- Watch dependency direction: never make a lower-level module (`src/lib/`, `herdr-protocol`, `agent-transcript-core`) import from a higher-level one (`src/components/`, `saddle-ssh`). Invert by passing data in.
- Trace module-level mutable state (singleton registries, caches, event listeners, React Query client) before moving code so you do not introduce import cycles or split writer/reader bindings.
- Split the module's tests alongside the module.

## 9. Delete before you abstract

Ranked by value: **delete > move > collapse > abstract.**

Before claiming anything is dead, search the whole tree — including `apps/`, `packages/`, `rust/`, `tools/`, Android/iOS native code, JNI/UniFFI bindings, Gradle/Xcode configs, string-keyed `NativeModules` / `DeviceEventEmitter` names, and `.github/workflows/`. Then classify:

- **Dead:** No consumers anywhere. Delete it along with its tests and fixtures (green tests are not a reason to keep dead code) — **unless** it enforces a historical confidentiality or migration-safety invariant on persisted user data (e.g., rejecting/stripping legacy secret fields during import).
- **Specified but unwired:** Referenced in docs or config (e.g., `.github/actionlint.yaml`, `tools/check-native-markdown-patch.cjs`), but not wired into CI/runtime. Either wire it or delete it and update the doc.
- **Used only by tests:** Delete both unless it is a runtime guard against malformed author/external input or historical secret data; flag ambiguous cases for approval (e.g., `EdgeBackGesture.tsx` rendering a plain `<View>` while `edgeBackGesture.test.tsx` still mocks `NativeEdgeBack`).
- **Reachable but unused capabilities & finished migrations:** Flag under "Needs approval" with the exact behavior removed and preconditions required before deletion (e.g., retiring `check-ui-localization.cjs` and reconciling `locales_config.xml` after English-only consolidation, or legacy AsyncStorage migration readers).

## 10. Shrinking the test suite

Consolidating test boilerplate (opt-in shared mock helpers under `test-support/`) cuts lines without reducing collected tests. Cutting test count requires a separate risk-based pruning pass following `.agents/skills/minimal-risk-tests/SKILL.md`:

- Every proposed removal must be classified (`retired behavior`, `configuration/constant inspection`, `redundant coverage`, `upstream responsibility`, `accepted risk`) and name either the retained witness or the accepted detection loss.
- Inspect every assertion inside a candidate file before classifying it as a "constant pin" — small files often contain real precedence, platform, or state-signaling invariants alongside literal checks.

## 11. Trimming prose

Remove comments that narrate adjacent code, record commit history, or repeat rationale already kept in `docs/ARCHITECTURE.md` or `GOVERNANCE.md`.

**Preserve:** security and replay-fencing reasoning, Android/iOS/WebView/XREAL hardware quirks, UniFFI/JNI ownership invariants, `SAFETY:` comments on `unsafe` blocks, and scale/limit caveats. Never alter user-facing UI strings, error codes, or protocol/CLI help text for "brevity".

## 12. Prefer structure over strings

- Replace stringly encoded composite keys or multi-purpose payloads with typed Rust structs/enums or TypeScript discriminated unions.
- Eliminate `Record<string, unknown>` or untyped JSON crossing internal boundaries where a known shape exists.
- Never parse native Rust/OS error strings with regex in TypeScript; carry typed UniFFI error codes (`SshErrorCode`, `KnownHostRepositoryError`, `CredentialTransactionError`).

## 13. Clean breaks for retired features and state

When a feature has been retired (Tailcat, billing, voice calls, legacy Herdr v17–22), confirm the clean break once with the user, document it at the top of the plan, and delete dead scripts, fixtures, locale keys, patches, Dependabot entries, and stale architecture sections together.

**Mandatory confidentiality exception:** Removing a feature does **not** retire confidentiality checks for persisted historical data. Legacy import/migration, **previously completed migrations containing historical plaintext**, and backup handling (`appStorage.ts`, `app_database.rs`, Android backup rules) must prevent historical secret fields (`tailcatPrivateKey` / `tailcatAddress`) from entering the new database, surviving in already-migrated databases across reopen, or remaining exposed in backed-up legacy stores, while allowing upgrades to complete cleanly.

Check test hermeticity when moving paths or state: tests must never read from mutable `docs/` files, `README.md`, real `~/.android/` keystores, or user home directories — derive all paths from `mkdtempSync` / `tempfile::TempDir` or dedicated fixtures.

## 14. Two structural patterns to hunt by name

- **A callback that cannot carry what it must record:** Prefer explicit native ownership/permits or consumer-side state queries over widening ad hoc JS callback chains across FFI.
- **A producer awaiting or blocking on work it discards:** Look for unnecessary `await` on fire-and-forget UI/telemetry work or blocking the RN JS thread / Tokio worker with database or file I/O (keep DB I/O on dedicated Rust workers; use explicit background-operation helpers rather than empty `.catch(() => {})`, which ESLint forbids).

## 15. Run the tool or library. Do not reason about it

Never guess how ESLint, `@typescript-eslint/no-restricted-imports`, TypeScript program membership, Jest ESM transforms, Metro, UniFFI codegen, Cargo `[workspace.lints]` / `[lib] name` artifacts, Android Gradle `preBuild` graphs, or Turso behave. Run the exact command or a one-paragraph throwaway check on affected targets and observe the output before putting a claim in a plan.

## 16. Changing a representation breaks its sentinels

When replacing types:

- Audit falsy values (`0`, `""`, `false`, `null`, `undefined`, `0n`) — note Saddle's ESLint disables `prefer-nullish-coalescing` specifically because some UI paths rely on `||` semantics; verify each site before changing `||` to `??`.
- Enumerate every persisted value before tightening a Turso/JSON schema or Rust enum (especially `known_hosts`, host profiles, saved terminal metadata, and `conversations.db` checkpoints).
- Verify empty-collection and `NaN` boundaries (e.g., XREAL IMU pitch `Float.NaN`, empty agent lists in Herd ordering).

## 17. Respect the invariants

Before moving or merging code, check what enforces repository rules:

```sh
rg -l 'readFileSync|execFileSync|spawnSync|no-restricted-imports|no-restricted-syntax' \
  .eslintrc.js tools/ apps/saddle/__tests__/
```

Load-bearing invariants in Saddle include:

- Native Rust library target naming (`libwhip_ssh.a` vs `libsaddle_ssh.a`), all four UniFFI generated binding files (`whip_ssh.ts`, `whip_ssh-ffi.ts`, `whip_ssh.cpp`, `whip_ssh.hpp`), C++ callback signatures (`tools/check-terminal-callback-cleanup.ts`, `uniffiBufferOwnership.test.ts`), and direct native terminal delivery (`terminal_delivery.rs`, `terminal-native.cpp`, `WhipTerminalWebViewBridge.mm`).
- Active native module/event names shared across Kotlin/Swift/TS (`WhipDevice`, `HerdrCredentialVault`, `whipPresentationSize`, `WhipTerminalWebViewBridge`).
- `patches/react-native-enriched-markdown+*.patch` (and security-sensitive WebView/Keychain/UniFFI patches), `tools/sync-terminal-assets.ts` input/output lists, and `packages/webview-assets/code-editor-*.ts`.
- Security/backup/network XML & iOS manifests (`AndroidManifest.xml` including package manifests, `backup_rules.xml`, `data_extraction_rules.xml`, `network_security_config.xml`, `browser_download_paths.xml`, `locales_config.xml`, `Info.plist`, `Saddle.entitlements`, `PrivacyInfo.xcprivacy`).
- Rust durable storage keys (`herdr.hosts.v2`, `herdr.known-hosts.v1`, `whip.credentials.transactions.v1`, `conversations.db` schema) and historical secret-field handling (`app_database.rs`), plus crate READMEs compiled via `include_str!` (`herdr-protocol`, `agent-transcript-core`, `agent-transcript-view`).

Name every affected invariant in the plan, state how it is re-pointed, and verify it still fails when violated.

## 18. Write phased plans that keep checks green

Order phases so mechanical, reviewable diffs land first:

1. **Pure moves and dead-code deletions** (behavior-preserving, easy to verify).
2. **Structural simplifications** (one subsystem at a time: e.g., Rust workspace lints, opt-in Jest mock helper, or one god-component split).
3. **Specs/docs updates** (`docs/ARCHITECTURE.md`, `docs/feature-map.md`, `GOVERNANCE.md`).
4. **Remaining collapses and test pruning.**

Prove behavior is unchanged proportionately on high-risk refactors:

- **Byte-sensitive formats** (binary protocol frames, UniFFI generated bindings, generated WebView assets — checking exact directory inventory equality so unexpected extra files fail too): compare exact file sets and bytes over real fixtures before and after.
- **Ordinary persisted JSON & protocol projections:** compare semantic equivalence plus historical-record read compatibility over real fixtures (do not require brittle JSON key-order identity unless the wire format depends on it).
- **Comment/prose-only edits:** compare stripped ASTs (ignoring comments/docstrings/source locations) and keep user-visible strings untouched.

End every plan with a **Considered and not doing** section: one line per inspected-and-rejected idea explaining why.

## 19. Attack the plan before building

Before executing a large cleanup, run independent adversarial review across separate axes:

- **Technical:** Are all file paths, tool behaviors, and dependency claims verified on disk?
- **Over-engineering:** Which proposed abstractions or splits fail to earn their maintenance cost?
- **Invariants:** What security, FFI ownership, persistence, or XR lifecycle boundary could this silently break?

Verify every reviewer claim yourself (reviewers over-claim in both directions). Fix wrong reasoning even when a conclusion stands. Never assert you inspected files you did not read.

## 20. Running large passes with worker agents

When delegating across Saddle's subsystems:

- Partition workers strictly by **disjoint file ownership** (`rust/crates/*`, `apps/saddle/src/*`, `apps/saddle/__tests__/*`, `tools/*`, `docs/*`), never by overlapping plan items.
- Give every worker a shared preamble specifying repo rules, its exclusive file list, forbidden Git operations (`stash`, `checkout`, `reset`, `add`, `commit`), and **affected checks for its owned area** (avoiding concurrent native codegen/build writes across workers).
- Keep combined-stage validation, shared native generation, and commits in the parent agent (committing only when authorized). Report `git diff --numstat` split by area (TS src, TS tests, Rust, Android/iOS, tools, docs).

## Output format for reviews and plans

- **Findings first, ranked by impact** (structural simplifications and deletions, not style nits).
- For each finding: what is too complex, why it exists today, the simpler shape, file references, migration cost/risk, and whether observable behavior changes.
- End with **Considered and not doing**. Keep prose plain and direct.
