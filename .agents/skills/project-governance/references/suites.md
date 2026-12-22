# Multi-runner mandatory suite integration

Saddle spans five test runners. A governance gate must prevent silent partial runs, silent skips, vacuous passes, and deleted witnesses across every runner it depends on.

## Common mandatory-inventory contract

Maintain **stage- and platform-scoped reviewed per-case inventories** (for example under `tools/governance/inventories/{push,ci,release}.json`, never regenerated in CI) so portable `push` checks never require Android/macOS toolchains while `ci` and `release` verify every required witness for their tier:

- Compare expected vs executed case IDs with **exact multiplicity** (detecting omissions, renames, and shadowed duplicates) and **final passed outcome**.
- Reject omitted, duplicated, skipped, pending, `todo`, ignored, unexpectedly xfailed, or deselected mandatory cases.
- Make each stage's mandatory check **unconditional within its assigned stage**: deleting both the inventory and the test directory must fail closed.
- Keep offline mandatory witnesses included in ordinary developer runs for their respective ecosystem (`npm test`, `cargo test`, Gradle JVM unit tests, Python `unittest`), while keeping live-SSH (`live-ssh.sh`) and emulator/hardware tests (`ViewportPresentationTest`, backup/restore) explicitly in the `release` inventory.
- Update inventories only via an explicit local preview command whose diff is reviewed as `G-engine`. Exact case names cannot detect an assertion deleted from a test body — review witness bodies as policy and verify with behavioral negative controls.

## 1. Jest (TypeScript / React Native — `apps/saddle`)

- **Full suite (`ci`):** `npx jest --config apps/saddle/jest.config.js --ci` (~8 s warm / ~25 s cold).
- **Mandatory governance tier (`push` portable subset + `ci` full Jest witnesses):** Run with `--ci --json --outputFile=<tmp>` and verify:
  - `success === true`,
  - `numTotalTests > 0`, `numFailedTests === 0`, `numPendingTests === 0`, and **`numTodoTests === 0`** (Jest reports `test.todo` separately from `numPendingTests`),
  - every expected `{file, fullName}` in the reviewed Jest inventory appears **exactly once** with `status === "passed"`.
- Ensure ambient filters (`-t`, `--onlyChanged`) cannot narrow the mandatory run.

## 2. Cargo (Rust workspace — `rust/Cargo.toml`)

- **Compile-first check:** `cargo test --manifest-path rust/Cargo.toml --workspace --locked --no-run` ensures all four crates (including `saddle-ssh`) compile before collecting counts.
- **Offline execution & stable mandatory reporting (`ci`):** Run `cargo fetch --locked --manifest-path rust/Cargo.toml` during provisioning, then execute offline tests with `--frozen` (forbidding external network access while permitting isolated loopback `127.0.0.1` tests such as `ssh/reverse_forward/tests.rs`):
  - Standardize authoritative Rust per-case identity reporting on **pinned `cargo-nextest` with its JUnit XML profile** (`{package, target, test_name}`) — do **not** rely on unstable `--format json` or fragile parsing of interleaved `--nocapture` stdout.
  - Run `cargo test --manifest-path rust/Cargo.toml --workspace --doc --frozen` separately to keep crate doctests (`agent-transcript-core/README.md`) covered.
  - Report **discovered, executed, passed, ignored (currently 10 `#[ignore]`d external-infrastructure/benchmark tests), and platform-inapplicable counts separately** rather than conflating total `#[test]` annotations with executed offline cases.
- **No vacuous early-return passes:** Audit tests that return `Ok(())` when an external binary is absent (such as `rust/crates/herdr-protocol/tests/shell_arguments.rs:36-44` checking `fish`). Either provision `fish` in CI and fail loudly when missing, or convert to `#[ignore = "requires fish"]` so it never reports a fake pass.
- **Ignored tests policy:** `#[ignore = "..."]` is permitted only for external-infrastructure tests (`live-ssh.sh`, `WHIP_HC_TEST_BINARY`, private captures, explicit release microbenchmarks) with a non-empty reason string.
- **Centralized Clippy & fmt (`ci`):** Define `[workspace.lints.clippy]` in `rust/Cargo.toml`, require explicit `[lints] workspace = true` in **all four** member crates (`saddle-ssh`, `herdr-protocol`, `agent-transcript-core`, `agent-transcript-view` — mutation-tested per crate), and share thresholds in `rust/clippy.toml`. Run `cargo fmt --manifest-path rust/Cargo.toml --all -- --check` and `cargo clippy --manifest-path rust/Cargo.toml --workspace --all-targets --frozen -- -D warnings`.

## 3. Kotlin / Android JVM unit tests & instrumentation

- **Native-build, worker-JVM offline & freshness prerequisites:**
  - Verify `apps/saddle/android/gradle/wrapper/gradle-wrapper.jar` SHA-256 **before** executing `gradlew`, alongside `distributionSha256Sum` in `gradle-wrapper.properties`.
  - `packages/react-native-saddle-ssh/android/build.gradle` hooks `buildRustArm64` onto `preBuild` and `packages/expo-saddle-terminal-input/android/build.gradle:16-26` configures a remote Robolectric runtime repository via test-task `systemProperty`. Because Gradle forks separate test worker JVMs, passing `-Drobolectric.offline=true` only to the Gradle daemon does **not** automatically configure the worker JVM. Configure `systemProperty("robolectric.offline", "true")` and the provisioned Robolectric dependency directory explicitly on every relevant Gradle `Test` task (decoupling JVM tests from `buildRustArm64` or provisioning Rust+NDK), and verify from a clean checkout without pre-built archives.
- **JVM unit tests (`ci`):**
  - For authoritative CI execution (preventing Gradle build-cache `FROM-CACHE` / `UP-TO-DATE` restoration from faking a fresh run while preserving normal caching for ordinary developer runs), run:

    ```sh
    apps/saddle/android/gradlew -p apps/saddle/android \
      :app:testDebugUnitTest \
      :expo-saddle-terminal-input:testDebugUnitTest \
      --offline --no-build-cache --rerun-tasks --no-daemon
    ```

  - Parse the fresh JUnit XML reports against the reviewed Kotlin mandatory inventory (`classname#name`), rejecting missing, duplicated, skipped, cached, or failed cases.
- **Android instrumentation tests (`androidTest`, `release`):**
  - Run on an ARM64 emulator and parse `INSTRUMENTATION_STATUS: class=...` and `INSTRUMENTATION_STATUS: test=...` alongside status codes (`1`, `0`), `OK (N tests)`, and `INSTRUMENTATION_CODE: -1` — confirming exact expected class/method identities, multiplicity, and completion (not merely a single passing count) in both `test-android-xr-ui.py` and `record-android-journeys.py`.

## 4. Native C++ & UniFFI binding verification (`ci`)

- **Provisioned independent generator & isolated binding check:** `node_modules/uniffi-bindgen-react-native/crates/ubrn_cli/Cargo.toml` has its **own independent Cargo workspace and lockfile** (containing 161 packages absent from `rust/Cargo.lock`), and `bin/cli.cjs` runs `cargo run` without `--frozen`. Explicitly provision or prebuild the pinned generator (and target/NDK archive prerequisites), invoke generation offline/frozen targeting an isolated output directory (with parameterized `tools/instrument-terminal-bindings.ts`), and byte-compare all **four** generated files (`src/generated/whip_ssh.ts`, `src/generated/whip_ssh-ffi.ts`, `cpp/generated/whip_ssh.cpp`, `cpp/generated/whip_ssh.hpp`) against the immutable reviewed baseline (tracking all four in `packages/react-native-saddle-ssh/android/build.gradle`), verified with external networking disabled.
- **C++20 callback harness with per-scenario reporting:** Pass that verified generated `whip_ssh.cpp` path to `tools/check-terminal-callback-cleanup.ts` (under `-std=c++20 -Wall -Wextra -Werror`) and have it emit structured per-callback / per-scenario pass records (live calls, callback error, throw, conversion failure, teardown for each of the 4 callbacks) checked against the reviewed C++ inventory — not a single opaque summary line. Fail closed if `c++` is unavailable.
- **Native terminal delivery path:** Pair with promoted Rust `terminal_delivery.rs:704-802` and a focused native witness covering `terminal-native.cpp` / `WhipTerminalWebViewBridge.mm` (borrowed-buffer copy, stale generation rejection, teardown).

## 5. Python QA & emulator tooling (`tools/*.py`, `push` & `ci`)

- Use stdlib **`unittest`** under `tools/tests/` (zero extra test dependency for four stdlib scripts; zero live ADB/emulator calls; fake subprocesses and temp dirs).
- Run via a small isolated runner (e.g., `python3 -I -B tools/tests/run.py`, which explicitly inserts `tools/` on `sys.path`, asserts `__debug__` is true with `PYTHONOPTIMIZE` unset, runs a duplicate-`def test_*` AST check, executes `unittest` discovery, and validates exact executed case IDs against the reviewed Python inventory, rejecting skips, expected failures, omissions, duplicates, and zero-test runs).
- Lint and type-check with `ruff check --no-fix tools/`, `ruff format --check tools/`, and `pyright tools/`.

## Verification checklist (negative controls)

Prove every runner gate against these temporary mutations before marking it blocking:

1. Deleting or renaming one mandatory case ID (or removing one C++ callback scenario) fails the gate.
2. Adding `.skip` / `test.todo` / `#[ignore]` / `@Ignore` / `@unittest.skip` to a mandatory case fails the gate.
3. Introducing a duplicate test definition, stale JUnit XML, or zero-test run fails the gate.
4. Introducing a real behavioral violation (weakened backup XML, stale generated binding, missing `[lints] workspace = true` in a crate, unauthorized SSH trust transition, untrusted WebView message) fails the gate through the public boundary.
