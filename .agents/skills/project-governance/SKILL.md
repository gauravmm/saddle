---
name: project-governance
description: Set up, audit, or extend Saddle repository governance across TypeScript/React Native, Rust/UniFFI, Android/Kotlin XR, iOS/Swift, Python tooling, and Markdown docs. Use when promoting existing invariants to protected witnesses, wiring staged lint/test/security gates, or setting up independent policy review. Also read section 5 after changing the app's UI. Ordinary feature tests alone do not need this skill.
---

# Saddle project governance

Protect decisions a feature change should need separate authority to reverse. Ask which existing check should still reject the change after a contributor updates all ordinary feature tests.

## 1. Choose the contracts

1. Read project instructions, `GOVERNANCE.md`, `docs/ARCHITECTURE.md`, `docs/feature-map.md`, CI workflows (`.github/workflows/`), native build scripts (`rust/build-*.sh`, `apps/saddle/android/app/build.gradle`, `packages/*/android/{build.gradle,CMakeLists.txt}`), and recent regressions. Measure current enforcement directly by running the real commands on disk rather than trusting config files.
2. Promote existing witnesses first. Preserve assertions, parametrization, setup, and teardown when promoting tests into a mandatory governance tier. Compare before/after collected test counts and results across both the governance tier and the full suite, and record any changed coverage.
3. Keep one focused witness per distinct failure class. Permit direct registration checks, configuration relationships, and independent layers where a silent violation matters. Use independent expected values: a generated snapshot derived from today's implementation cannot approve itself.
4. Never retire historical confidentiality, migration, or recovery witnesses solely because the originating feature was removed — verify ordinary write refusal, legacy import handling, **already-completed migrations containing historical plaintext** (remediation across reopen), and backup/restore exposure.
5. Route every rule to its owning static or runtime tool:
   - **TypeScript / React Native / WebView assets / `tools/*.ts`:** `tsc --noEmit` across every owned TS project (`apps/saddle`, `tools`, `packages/webview-assets`) plus an executable program-membership check verifying no tracked `.ts`/`.tsx` file falls outside all three; ESLint (`--max-warnings 0 --report-unused-disable-directives`) combining `@typescript-eslint/no-restricted-imports` (disabling core `no-restricted-imports` in TS overrides for `allowTypeImports`) with narrowly scoped `no-restricted-syntax` AST rules covering prohibited literal `require(...)` and dynamic `import(...)` calls; Prettier for JS/TS/JSON formatting (not Markdown).
   - **Rust workspace (`rust/Cargo.toml`):** `cargo fmt --manifest-path rust/Cargo.toml --all -- --check`, `cargo clippy --manifest-path rust/Cargo.toml --workspace --all-targets --frozen -- -D warnings` with shared `[workspace.lints.clippy]` explicitly inherited via `[lints] workspace = true` in every crate plus `rust/clippy.toml`, pinned `cargo-nextest` (JUnit XML) + `cargo test --doc` under `--frozen`, and `cargo audit --file rust/Cargo.lock` (or `cargo deny`).
   - **UniFFI & native FFI boundary:** provision or prebuild the pinned `uniffi-bindgen-react-native` generator's **independent Cargo workspace** (`crates/ubrn_cli/Cargo.toml`, separate from `rust/Cargo.lock`) alongside target/NDK prerequisites, run frozen/offline isolated binding regeneration byte-compared against all four reviewed generated files (`packages/react-native-saddle-ssh/{src/generated/whip_ssh.ts,src/generated/whip_ssh-ffi.ts,cpp/generated/whip_ssh.cpp,cpp/generated/whip_ssh.hpp}`), run `tools/governance/check-terminal-callback-cleanup.ts` against those verified outputs with per-callback scenario reporting, `apps/saddle/__tests__/uniffiBufferOwnership.test.ts`, and native `terminal_delivery` ownership/teardown witnesses.
   - **Android / Kotlin & Android XR:** Gradle `:app:checkAppVersion`, `:app:testDebugUnitTest`, `:expo-saddle-terminal-input:testDebugUnitTest` (verifying `gradle-wrapper.jar` SHA-256 before execution, `distributionSha256Sum`, configuring Robolectric offline `systemProperty` + dependency dir directly on each Gradle `Test` task worker JVM, and using `--offline --no-build-cache --rerun-tasks` for authoritative CI runs), Android Lint, exact backup policy + `SaddleBackupAgent` / `CredentialVaultModule` witnesses, and external-display confidentiality tests.
   - **iOS / Swift & ObjC:** governed by an explicit platform support matrix in `GOVERNANCE.md` (either compatibility-only/non-blocking, or actively supported with restored terminal assets, committed `Podfile.lock`, pinned CocoaPods, and simulator smoke test).
   - **WebView assets, patches & licenses:** clean-input WebView regeneration + exact directory-inventory equality against the packaging assets directory (rejecting arbitrary unexpected files outside named retired lists), `tools/governance/check-app-version.cjs`, and `tools/governance/check-license-notices.ts` / `tools/governance/check-cargo-license-notices.ts`.
   - **Python QA/emulator tooling (`tools/testing/*.py`):** `ruff check --no-fix tools/`, `ruff format --check tools/`, `pyright tools/`, and stdlib `unittest` under `tools/tests/` covering pre-ADB flow-ID validation, pre-write + pre-read path confinement (`index.html` and PNGs, including symlinks), HTML escaping, emulator-only refusal, and strict instrumentation parsing.
   - **Markdown & Unicode:** follow `.agents/skills/markdown-hygiene/SKILL.md` (`markdownlint-cli2` -> `mdformat` -> targeted Unicode/Trojan Source check -> NUL-safe offline link/fragment check).
   - **CI & supply chain:** `actionlint` (`.github/actionlint.yaml`), SHA-pinned Actions, explicit least-privilege `permissions:`, `persist-credentials: false`, `gradle-wrapper.jar` + distribution checksums, secret scanning (`gitleaks`), and advisory checks covering both production and dev/build dependencies (`npm audit --include=dev`, `cargo audit`).
6. Select contracts from [the risk menu](references/risks.md). Trim aggressively. Give every retained policy a failure example, a positive control, a rationale, an owner, and its earliest mandatory stage. Prove every new or modified gate with a temporary mutation that makes the real gate fail.

## 2. Structure staged gates with one executable catalog

Stages accumulate monotonically by scope: `commit` -> `push` (fast, portable local checks) -> `ci` (full cross-runner offline verification) -> `release` (hardware, container, signing, and supported-platform distribution verification). A single-check run is diagnostic only and never substitutes for a stage.

Maintain **one project-owned executable gate catalog** (for example `tools/governance-gate.*` supporting `--list`, `--stage <stage>`, and `--check <key>`) where every entry declares a stable ID, earliest stage, working directory, rule summary, rationale, and exact command vector.

- **Keep `push` portable:** Never require Android SDK/NDK, Robolectric, a C++ cross-toolchain, or macOS on a developer machine just to push a docs or TypeScript commit. Keep `push` to fast portable checks (TS typecheck/program membership, ESLint, `cargo fmt --check`, asset/patch/version checks, portable Jest mandatory subset, Python `tools/tests/`), and run full cross-runner Rust/Kotlin/C++/UniFFI verification in `ci`.
- **Measure before setting time budgets:** Run the combined `commit`, `push`, and `ci` stages on real developer and CI machines and record measured wall-clock times before adopting stage budgets.
- **Check the staged view locally:** Run commit-stage checks through pre-commit's staged view (or reject unstaged edits to checked files) so unstaged fixes cannot produce a false pass.
- **Separate four CI concerns clearly:**
  1. **Provisioning:** Install pinned toolchains (exact Node/npm, `rust-toolchain.toml`, pinned `cargo-nextest`, JDK 17 + verified `gradle-wrapper.jar` + Android/Robolectric offline artifacts, `c++`, `ruff`, `pyright`, `gitleaks`, `actionlint`, `lychee`, `cargo-audit`, `cargo-about`, `fish` if required), run `npm ci` (permitting `postinstall` into ignored build dirs), `cargo fetch --locked --manifest-path rust/Cargo.toml`, and provision/prebuild the pinned `uniffi-bindgen-react-native` CLI's independent Cargo workspace (`crates/ubrn_cli/Cargo.toml`).
  2. **Deterministic offline verification:** Forbid external network access while permitting isolated loopback (`127.0.0.1`) test traffic (used by `ssh/reverse_forward/tests.rs` and loopback SSH harnesses). Run `cargo ... --frozen` / `cargo-nextest`, Jest `--ci`, Gradle `--offline --no-build-cache --rerun-tasks --no-daemon` (with Robolectric offline properties configured on test worker JVMs), C++ harness, Python tests, and doc checks, then assert `git status --porcelain` shows zero mutations to tracked files.
  3. **Artifact-reproducibility validation:** Keep gitignored WebView asset validation (clean-input regen + exact directory-inventory equality rejecting arbitrary unexpected files) separate from tracked UniFFI binding validation (frozen/isolated regen + byte-diff against all 4 reviewed files).
  4. **Online advisory evaluation:** Run `cargo audit --file rust/Cargo.lock` and `npm audit --include=dev --audit-level=high` (advisory initially, then risk-based blocking with dated waivers) with documented behavior if registries are unreachable or stale.
- **No silent partial runs or vacuous passes:** Follow [multi-runner mandatory suite integration](references/suites.md).
- **Distinguish preview builds from distribution releases:** Preview builds (`tools/builds/build-android-xr.sh` with preview signing and R8 disabled) are not distribution sign-off. Distribution releases must run format-specific verification: `apksigner verify --verbose --print-certs` against the approved certificate SHA-256 digest for APKs, strict JAR verification (`jarsigner -verify -strict` / explicit verification that every payload entry is signed by the approved upload-certificate digest, rejecting unsigned entries) + pinned `bundletool` validation for AABs, `versionName` + `versionCode` + package ID + ABI + R8 evidence + disabled debug/profiling + effective manifest inspection, and artifact digest binding to publication.

## 3. Enforce independent change control

Follow [independent review](references/review.md) to govern sensitive changes proportionately:

- Use **one concrete blocking controller**: a dedicated **GitHub App** selected as the expected required-check source in branch protection, paired with strict branch freshness or merge-queue (`merge_group`) enforcement, isolated from untrusted PR execution, publishing via the Checks API and preventing authorization reuse across target branches or PRs sharing a `HEAD_SHA`.
- Classify diffs with `git diff --raw -z` (to inspect file modes/symlinks) across `G-engine` > `G-deps` > `N` > `I` (deriving protected runner/harness paths from the trusted gate catalog, covering qualified Android resource dirs `res/xml*/**` and library resources, classifying compiled crate READMEs as `I`, and failing closed with `exit 1` on any manifest parse error).
- Reserve exceptional mixed-change blocks (`exit 3`) for changes that **weaken, remove, or bypass** an applicable control/witness alongside `I` edits; allow inseparable strengthening changes (bug fix + stronger witness, adapter + CMake update) under owner review (`exit 2`).
- Scan added lines in `I` files for newly introduced active suppressions (`eslint-disable`, `@ts-expect-error`, `#[allow(`, `#[expect(`, `#[ignore`, `test.skip`, `test.todo`, `@Ignore`, `# noqa`) and nested lint/test configs.
- If Saddle operates with a solo maintainer, keep the classifier in **advisory/audit mode** (requiring no custom GitHub App) and label it honestly as **reduced assurance**.

## 4. Document and verify

After installing or modifying any governance gate:

1. Run the target stage on a clean checkout and record exact collected counts, pass/fail totals, and measured wall-clock runtime.
2. Mutate one real invariant per gate (and revert) — including a missing mandatory case, a weakened backup policy, stale generated bindings, an unauthorized SSH trust transition, an untrusted WebView message, and a crate missing `[lints] workspace = true` — to prove the real gate rejects each violation.
3. Update `GOVERNANCE.md` with the exact command, scope, owner, waiver authority, measured runtime, and any provider-side branch protection or GitHub App settings requiring manual configuration.

## 5. After changing the app's UI

Record the user journeys with `--compare` and look at every changed frame in the report ([commands](../../../docs/e2e-remote-host.md#compare-with-the-accepted-frames)). Fix the changes you did not intend, accept the intended ones with `--accept`, and name the accepted frames in your hand-off report. The `ui-journeys` push check fails until this is done.
