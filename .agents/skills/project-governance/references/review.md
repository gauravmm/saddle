# Independent change control

Policy enforcement fails if a single unreviewed PR can weaken a lint rule, delete a protected test, and land implementation code relying on that relaxation. Separate governance weakening from ordinary implementation edits under a trusted controller.

## Trust model and concrete controller mechanism

Running a script from the protected base branch is necessary, not sufficient. Use **one complete blocking enforcement design** — a dedicated **GitHub App** configured as the sole expected status source in branch protection (not conflated with org-level required workflows, which GitHub enforces through a separate mechanism):

1. **Isolated execution:** The App checks out only the **protected target branch** (`POLICY_SHA`) and fetches the PR head strictly as Git objects (`git fetch --no-tags origin "$HEAD_SHA"`). It **never checks out, installs, imports, or executes PR code or PR configs**.
2. **Untrusted CI isolation:** Ordinary `pull_request` build/test workflows run with explicit read-only `permissions:` and `persist-credentials: false`, with zero access to signing keys, release secrets, or governance status tokens.
3. **Merge-time authorization & freshness:** Because the Checks API associates a check run with a commit SHA while governance authorization depends on `(TARGET_BRANCH, POLICY_SHA, DIFF_BASE, HEAD_SHA, PR_NUMBER)`, the App tracks that full authorization tuple in controller state, publishes via the **Checks API** (`checks: write`, minimal `contents: read` / `pull_requests: read`), and pairs with **strict branch freshness** ("Require branches to be up to date before merging") or GitHub **merge-queue (`merge_group`)** enforcement so a stale success cannot survive a target-branch policy update or approval dismissal:
   - Require approval from an independent authorized policy-owner identity (`CODEOWNERS` / explicit reviewer list) and invalidate stale approvals on push, review dismissal, or target `POLICY_SHA` update.
   - Evaluate the applicable merge candidate (including `merge_group` when merge queues are enabled) and prevent authorization reuse across different target branches or PRs sharing the same `HEAD_SHA`.
   - PR-authored labels, commit messages, PR bodies, or environment variables can **never** grant approval or waivers.
4. **Negative-control proof (before promoting to blocking):** Demonstrate with synthetic PRs that (a) a PR cannot edit the classifier to return `0`, (b) a PR cannot forge approval via labels/commit text or spoof the check name from an unrelated workflow, and (c) a target-branch policy update, dismissed approval, or reused `HEAD_SHA` on another target branch/PR invalidates prior acceptance.

## Diff range and file-mode inspection

Use `--raw` (not `--name-only`) so Git reports object modes (`120000` symlinks, submodules) alongside paths:

```sh
git diff --raw --no-renames --no-ext-diff --no-textconv --ignore-submodules=none -z "$DIFF_BASE" "$HEAD_SHA" --
```

- For pull requests, compute `DIFF_BASE` as the unique merge base of `POLICY_SHA` and exact `HEAD_SHA`. Reject ambiguous merge bases or missing commits.
- For branch pushes, compare the event's `before` and `after` commits (including force pushes). Handle zero SHAs, branch creation/deletion, and missing history explicitly; never fall back to an empty diff.
- Reject or escalate any symlink (`120000`) targeting or replacing a protected path.

## Path classification for Saddle

Evaluate rules in strict precedence order: **`G-engine` > `G-deps` > `N` > `I`**, with unknown paths defaulting to `G-engine` (fail closed).

### 1. `G-engine` (Governance engine, security/build manifests, security patches, and promoted witnesses)

- Governance & skills: `GOVERNANCE.md`, `.agents/**`, `.codex/**`, `CODEOWNERS`
- CI & lint/test configs: `.github/**`, `.eslintrc.js`, `.eslintignore`, `.prettierrc.js`, `.prettierignore`, `.markdownlint-cli2.jsonc`, `.pre-commit-config.yaml`, `apps/saddle/tsconfig.json`, `tools/tsconfig.json`, `packages/webview-assets/tsconfig.json`, `apps/saddle/jest.config.js`, `apps/saddle/jest.setup.js`, `apps/saddle/app.config.js`, `apps/saddle/app.json`, plus any newly introduced nested lint/type/test config (`.eslintrc*`, `eslint.config.*`, `clippy.toml`, `jest.config.*`, `tsconfig*.json`, `pyproject.toml`, `ruff.toml`)
- Native build, signing & test configs:
  - `apps/saddle/android/app/build.gradle`, `apps/saddle/android/gradle/wrapper/gradle-wrapper.properties`, `apps/saddle/android/gradle/wrapper/gradle-wrapper.jar`
  - `packages/react-native-saddle-ssh/android/build.gradle`, `packages/react-native-saddle-ssh/android/CMakeLists.txt`
  - `packages/expo-saddle-terminal-input/android/build.gradle`, `packages/saddle-native-spinner/android/build.gradle`
  - `rust/clippy.toml`, `rust/crates/*/clippy.toml`, `rust-toolchain.toml`
  - `rust/build-android.sh`, `rust/build-ios.sh`, `tools/build-android-xr.sh`, `tools/build-ios.sh`
- Security, backup, network, merged-manifest & privacy manifests (including variant overlays, **configuration-qualified resource directories** such as `res/xml-v31/**`, and participating library resources):
  - `apps/saddle/android/app/src/**/AndroidManifest.xml`, `packages/*/android/src/**/AndroidManifest.xml`
  - `apps/saddle/android/app/src/**/res/xml*/**`, `packages/*/android/src/**/res/xml*/**` (covering `backup_rules.xml`, `data_extraction_rules.xml`, `network_security_config.xml`, `browser_download_paths.xml`, `locales_config.xml`, and any API-qualified overrides)
  - `apps/saddle/ios/HerdR/Info.plist`, `apps/saddle/ios/HerdR/Saddle.entitlements`, `apps/saddle/ios/HerdR/PrivacyInfo.xcprivacy`
- Security-sensitive native/FFI/WebView patches:
  - `patches/react-native-webview+*.patch`, `patches/uniffi-bindgen-react-native+*.patch`, `patches/react-native-keychain+*.patch`, `patches/react-native-enriched-markdown+*.patch`
- Verification scripts, mandatory runner entrypoints, release harnesses & inventories (derived automatically from the trusted gate catalog where possible to prevent drift):
  - `tools/check-*`, `tools/sync-*`, `tools/app-version.cjs`, `tools/verify-android-version.sh`, `tools/native-app-source-snapshot.cjs`, `tools/instrument-terminal-bindings.ts`, `tools/governance-gate.*`, `tools/governance/**`
  - `tools/tests/run.py`, `tools/test-android-xr-ui.py`, `tools/record-android-journeys.py`, `rust/crates/saddle-ssh/tests/live-ssh.sh`
- Promoted governance test files (from the reviewed inventories) and shared test harnesses: `apps/saddle/__tests__/mockSaddleSsh.js`, `apps/saddle/test-support/**`, `apps/saddle/__mocks__/**`

### 2. `G-deps` (Dependencies, lockfiles, non-security patches, and license metadata)

- `package.json`, `package-lock.json`, `apps/saddle/package.json`, `packages/*/package.json`, `rust/Cargo.toml`, `rust/Cargo.lock`, `rust/crates/*/Cargo.toml`, `apps/saddle/ios/Podfile`, `apps/saddle/ios/Podfile.lock`, remaining `patches/**`, `licenses/**`
- Apply **parsed policy-key comparison** between base and head across **every** workspace and member `package.json` and `Cargo.toml` (checking `scripts`, lint tables `[workspace.lints.*]`/`[lints.*]`, `[workspace].members`/`exclude`, `[[test]]`/target paths, `package.build` scripts, `lib.name`). Any policy-key change upgrades the file to `G-engine`; **any manifest parse failure fails closed as an infrastructure error (`exit 1`)** consistent with the decision table below.

### 3. `N` (Neutral documentation — zero build or test consumer)

- Narrative docs only: `README.md`, `docs/*.md`, `packages/*/README.md`, `packages/*/PROVENANCE.md`, `rust/crates/agent-transcript-core/BENCHMARKS.md`, `rust/crates/herdr-protocol/UPSTREAM.md`
- **Excluded from `N` (classified as `I`):** `rust/crates/herdr-protocol/README.md`, `rust/crates/agent-transcript-core/README.md`, and `rust/crates/agent-transcript-view/README.md` — all three are compiled into Rust crates via `#![doc = include_str!("../README.md")]` and `agent-transcript-core/README.md` executes Rust doctests. Never couple tests to `N` files.

### 4. `I` (Implementation and ordinary feature tests)

- `apps/saddle/src/**`, `apps/saddle/App.tsx`, `apps/saddle/index*.js`, `apps/saddle/__tests__/**` (excluding promoted witnesses and `mockSaddleSsh.js`)
- `packages/react-native-saddle-ssh/{src,cpp,android,ios}/**` (excluding `android/build.gradle`, `android/CMakeLists.txt`, `android/src/**/AndroidManifest.xml`, and promoted/generated targets)
- `packages/expo-saddle-terminal-input/{src,android,ios}/**` (excluding `android/build.gradle` and manifests)
- `packages/saddle-native-spinner/{android,ios}/**` (excluding `android/build.gradle` and manifests)
- `packages/webview-assets/**` (excluding `tsconfig.json`)
- `apps/saddle/android/app/src/**` and `apps/saddle/ios/HerdR/**` (excluding the security/manifest/resource-overlay files in `G-engine`)
- `rust/crates/*/src/**`, `rust/crates/*/tests/**`, and compiled crate READMEs (excluding promoted governance witnesses)
- Non-gate QA tooling: `tools/android_emulator.py`, `tools/xr_journey_report.py`, `tools/xr-journeys.json`, `tools/tests/**` (excluding `tools/tests/run.py` and promoted witnesses)

## Inline suppression & weakening detection across `I` files

Active suppressions pass `--report-unused-disable-directives` and `allow_attributes_without_reason = "deny"`. Scan added lines in `I` files for newly introduced suppressions or test skips:

- TS/JS: `eslint-disable`, `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `test.skip`, `it.skip`, `describe.skip`, `xit`, `xtest`, `test.todo`, `it.todo`
- Rust: `#[allow(`, `#![allow(`, `#[expect(`, `#![expect(`, `#[ignore`
- Kotlin: `@Suppress`, `@Ignore`
- Python: `# noqa`, `# type: ignore`, `# pyright: ignore`, `@pytest.mark.skip`, `@unittest.skip`

## Total decision table (explicit precedence)

Evaluate from top to bottom; first matching row wins. Keep fixtures testing every row.

| Priority | Diff condition                                                                                                                                                                                                                                                   | Exit | Required handling                                                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | Classifier error, invalid SHA, ambiguous merge base, parse failure, or symlink redirect of protected path                                                                                                                                                        | `1`  | Infrastructure failure — block merge.                                                                                                             |
| 2        | `G-engine` **weakening/removal/bypass** (deleted/relaxed lint rule, removed/weakened mandatory witness or inventory case, weakened security manifest/patch, or new suppression inside a protected witness) **AND** any `I` change (with or without `G-deps`/`N`) | `3`  | **Mixed weakening blocked** — split PR or require explicit scoped policy-owner exception with before/after invariant evidence.                    |
| 3        | Any `G-engine` change (pure `G-engine`, `G-engine + N`, `G-engine + G-deps`, or inseparable `G-engine + I` **strengthening/wiring** such as bug fix + stronger witness or adapter + CMake update)                                                                | `2`  | **Policy-owner review required** (bound to `POLICY_SHA` + `HEAD_SHA`; for inseparable `G-engine + I`, reviewer verifies no control was weakened). |
| 4        | Any `G-deps` change (pure or combined with `I`/`N`) OR newly introduced inline suppression in `I`                                                                                                                                                                | `2`  | **Security/maintainer review required** (bound to `HEAD_SHA`).                                                                                    |
| 5        | Pure `I`, pure `N`, or `I + N` with zero new suppressions                                                                                                                                                                                                        | `0`  | Ordinary CI checks required.                                                                                                                      |

## Rollout, waivers, and solo-maintainer fallback

- **Consistent rollout schedule:** Deploy the classifier in **advisory mode in Phase 2** (commenting classification & newly added suppressions on every PR). Promote to a required blocking check in **Phase 4** only after Phase 1–2 gates are green, negative controls succeed, and a second independent policy owner exists.
- **Dated waivers:** Every temporary rule or CVE waiver requires `owner`, `scope` (rule ID + path), `reason`, and `expires` (`YYYY-MM-DD`), verified on every PR and weekly scheduled run with an injectable clock.
- **Solo-maintainer fallback (reduced assurance):** When Saddle has a single active maintainer, keep the classifier in **advisory/audit mode** (no custom GitHub App needed to adopt the skills). Surface every `G-engine` edit, inline suppression, and waiver in the PR summary and release checklist, explicitly labeled as **reduced assurance** (catches accidental drift and agent overreach, not independent two-person authorization).
