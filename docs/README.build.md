# Building Saddle

[Back to the main README](../README.md)

Build and validate Saddle from source. Run commands from the repository root unless instructed otherwise.

## Contents

- [Development](#development)
  - [Build and test machines](#build-and-test-machines)
  - [iOS](#ios)
    - [Mobile regression tests](#mobile-regression-tests)
  - [App versions](#app-versions)
  - [Generated terminal assets](#generated-terminal-assets)
  - [Validation](#validation)
  - [Finding unused UI and test gaps](#finding-unused-ui-and-test-gaps)
  - [Terminal keyboard end-to-end tests](#terminal-keyboard-end-to-end-tests)

## Development

Saddle uses Expo SDK 58 with custom native builds. It cannot run in Expo Go because the shared Rust SSH transport, platform credential stores, and terminal renderer use native modules.

Install Node.js 24.3 or newer in the Node 24 LTS line, JDK 17, Android SDK Platform 37, Build Tools 37.0.0, NDK 27.1.12297006, and CMake 3.22.1, with `ANDROID_HOME` set. Android compiles against SDK 37 and targets SDK 36. Start Metro in one terminal, in offline mode with Saddle's explicit development-client scheme and a LAN bind so the USB-reversed IPv4 endpoint works:

```bash
npm ci
npm start -- --scheme saddle --host lan --offline
```

Then connect an ARM64 device and build only its architecture from a second terminal:

```bash
adb reverse tcp:8081 tcp:8081
ORG_GRADLE_PROJECT_reactNativeArchitectures=arm64-v8a npm run android -- --no-bundler
```

If the development client does not open the project automatically, launch the USB-forwarded localhost URL with the app's `saddle` scheme:

```bash
adb shell am start -W \
  -a android.intent.action.VIEW \
  -d 'saddle://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081'
```

See [DEBUG.md](DEBUG.md) for the complete emulator and physical-device loop.

Mermaid diagrams in chat, file previews, and Markdown render locally with bundled Pele in WebViews. Existing Mermaid syntax works offline. Remote code previews and editing use bundled CodeMirror 6 with language detection, completion, folding, search and replace, multiple selections, undo/redo, and keyboard shortcuts. The editor includes One Dark syntax colors, frosted controls, and pinch-to-zoom text with independent zoom controls.

### Build and test machines

| Machine   | Role                                      | When to use it                                                                                                                                   |
| --------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `gewisse` | Android build host                        | Run the mobile test command here. For a phone install, build the APK here and use ADB over wireless debugging to install it on the Oppo Find N5. |
| `fervir`  | Automated iOS builds and mobile test host | Build iOS with Xcode and run both the iOS Simulator and Android emulator here for unattended E2E tests and journey screenshots.                  |
| `frisian` | Interactive iOS development               | Build and run here whenever Gaurav needs to see the simulator or install the app on an iPhone.                                                   |

For an interactive simulator build use `npm run build:ios -- --host frisian`. For an iPhone build add `--device`. Launch the simulator or install the signed app from `frisian` after the build. The automated test command leaves physical devices alone.

### iOS

Build the simulator app on a Mac with `npm run build:ios`. From another machine, select an Apple Silicon Mac over SSH. The remote builder uses a dedicated `~/saddle-ios` directory for project sources, dependencies and build outputs. Keep personal files out of that directory. Install Xcode with an iOS simulator runtime, Node, rustup, CocoaPods and ccache on the Mac first. The test tools also need uv, Ruby with xcodeproj, and a Docker engine for SSH fixtures.

```bash
npm run build:ios -- --host fervir
npm run build:ios -- --host fervir --journeys
npm run build:ios -- --host fervir --e2e
```

Replace `fervir` with another SSH alias or export `SADDLE_IOS_HOST`. Simulator builds stay on the Mac under `~/saddle-ios/artifacts/ios/` as `simulator.app`, `journeys.app` or `e2e.app`. The latter two have separate bundle IDs. Use `--device` or `--archive` for a signing-enabled target on a configured Mac. See [Current implementation](ARCHITECTURE.md#current-implementation) for support limits.

#### Mobile regression tests

Run from the repository root on `gewisse`. Android requires [the emulator setup](e2e-remote-host.md) on the remote Mac. iOS requires Xcode there. Set `SADDLE_E2E_HOST` and `SADDLE_IOS_HOST` separately to override the shared host. GitHub Actions does not run these suites.

```bash
python3 tools/run-mobile-tests.py --host fervir
python3 tools/run-mobile-tests.py --host fervir --platform android
python3 tools/run-mobile-tests.py --host fervir --platform ios
python3 tools/run-mobile-tests.py --host fervir --suite journeys
python3 tools/run-mobile-tests.py --host fervir --suite e2e --no-build
```

By default the runner captures journeys and then runs the SSH tests. With `--platform both` (the default), Android and iOS run in parallel within each stage. A single-platform run uses only the selected host and writes a platform-specific gallery. Only use `--no-build` with current binaries. The journey stage compares both sets of screenshots, then writes a single portable `artifacts/journeys/index.html` with a platform selector. Differences fail the run and leave the gallery available for inspection. An incomplete capture fails before combining the recordings. Only the Android E2E run supplies evidence to `npm run check:dead-code`.

For deterministic regeneration, archive the PNGs and matching `.ui.json` files in `artifacts/journeys/` and `artifacts/journeys-ios/` with the source revision. Restore both directories and run this from the repository root.

```bash
python3 tools/record-android-journeys.py --design-review
```

This offline step writes `artifacts/journeys/index.html` from the saved captures, journey definitions and [review source](../tools/xr-design-review.html). It requires no simulator or SSH connection and fails if the Android images differ from the reviewed set. Findings retain their original IDs when resolved entries are deleted. The script reproduces the reviewed material. New design judgments and baseline approval remain manual.

The iOS suite runs the shared SSH scenarios with XCUITest. The [parity test](../tools/tests/test_ios_e2e.py) lists the Android-only Back, IME dismissal, USB and ADB timing cases. Set `SADDLE_IOS_SHARDS` to split the suite across fresh iPhone simulators. The iOS double-tap test uses a fixed point inside both positions of the mode button. On the iPhone 17 simulator the suggestions bar moved the button up 27 points, enough for a second tap at the original center to miss.

To run just iOS after building the two test apps, use the following commands.

```bash
export SADDLE_IOS_HOST=fervir
python3 tools/run-ios-e2e.py
python3 tools/record-android-journeys.py --ios --compare
python3 tools/record-android-journeys.py --combined
```

The recorder follows [the shared journey definitions](../tools/xr-journeys.json). iOS omits the Android notification shade and the glasses head-tilt simulator. Inspect the iOS viewport captures in `artifacts/journeys-ios/index.html` and any comparison in `artifacts/journeys-ios-diff/index.html`. For the first baseline or after reviewing intentional changes, run `python3 tools/record-android-journeys.py --ios --accept`. Accepting one platform leaves the other baseline intact. Use `--combined` after either standalone capture to refresh the shared page.

### App versions

The root `package.json` `version` is the only marketing version source. Use `MAJOR.MINOR.PATCH` (without a `v` prefix or prerelease suffix). Expo reads it in `apps/saddle/app.config.js` through `tools/app-version.cjs`, and Android Gradle reads it for `versionName`. Do not add a version to `apps/saddle/app.json`.

For example, to bump `2.7.1` to `2.7.2`:

```bash
npm version 2.7.2 --no-git-tag-version
npm run check:app-version
apps/saddle/android/gradlew -p apps/saddle/android :app:checkAppVersion -PreactNativeArchitectures=arm64-v8a
```

Commit `package.json` and `package-lock.json`. Android `versionCode` remains a separate build identifier; increment it as required for store uploads.

To inspect a local APK:

```bash
bash tools/verify-android-version.sh apps/saddle/android/app/build/outputs/apk/release/app-release.apk
```

### Generated terminal assets

The contents of `apps/saddle/android/app/src/main/assets/` are generated and ignored by Git. Edit [`tools/sync-terminal-assets.ts`](../tools/sync-terminal-assets.ts), its imported helpers, or the canonical fonts and manifest in [`apps/saddle/assets/terminal-fonts/`](../apps/saddle/assets/terminal-fonts/) instead.

`npm ci` regenerates these files through `postinstall`. To regenerate manually, including before tests after deleting generated assets:

```sh
node tools/sync-terminal-assets.ts
node tools/sync-terminal-assets.ts --check
```

The check verifies both rendered HTML and copied dependencies, fonts, and licenses without changing files.

### Validation

Run the governance gate before opening a pull request; see [Checks](../README.md#checks) for the stages and commands.

The native core is maintained in [`packages/react-native-saddle-ssh`](../packages/react-native-saddle-ssh) and [`rust/crates/saddle-ssh`](../rust/crates/saddle-ssh). Both mobile platforms link the same Rust/Russh library and expose the same WhipSsh TurboModule; there is no second SSH native fallback.

### Finding unused UI and test gaps

Run the [full Android suite](#terminal-keyboard-end-to-end-tests), then run `npm run check:dead-code`. Run simulation and runtime coverage checks on maintainer hardware only. The local push gate runs the checker’s self-tests and `npm run check:dead-code:static` without needing an emulator.

- **Unreachable files.** Knip starts at the shipping app entry point. Review native registrations, generated assets and dynamic imports before deleting anything.
- **Missing flows.** Every entry in [the flow inventory](../tools/governance/e2e-flows.json) requires its actions and results in order within a single passing Android scenario. Other actions can occur between steps. Add an entry when introducing a user path, including a meaningful result such as the expected bytes arriving at the SSH server. The inventory defines the scope of the guarantee.
- **Unobserved UI.** The E2E APK records the first execution of JSX per file per JavaScript runtime. The checker requires a hit for each production `*Screen.tsx` and `*View.tsx` under `apps/saddle/src`. Other unobserved TSX files are review candidates. A hidden modal can execute JSX. A re-export may have no JSX. Confirm visibility and interaction through the flow rules. No production usage data is collected.

Open `artifacts/coverage/e2e/report.json`. For a missing flow, inspect the closest scenario and the next missing step. Each scenario lists all flows it covers and those it covers exclusively. Before combining tests, preserve separate assertions about timing, failures and isolation even if their paths overlap. Per-scenario traces and sampled visible and tapped controls are in `artifacts/keyboard-e2e/shard-*/*.ui.json`.

Use `npm run check:e2e-coverage` to evaluate just the Android evidence. Exit 1 indicates gaps. Exit 2 indicates invalid or absent evidence. A failed, skipped, filtered or stale run cannot satisfy the check. The runner fingerprints the app, APK, harness and individual reports. A flow rule change alone can be checked against a matching run.

For branch-level detail, `npm run coverage:ui` writes Jest coverage to `artifacts/coverage/ui/index.html`. The [gallery](e2e-remote-host.md#compare-with-the-accepted-frames) records simulated journeys for visual review. Neither source satisfies Android E2E requirements.

### Terminal keyboard end-to-end tests

These drive the real app with Android's on-screen keyboard against an SSH server in a container, and compare the bytes the shell receives. They need Linux with KVM, Docker, Python 3.12, and the tools listed under [Development](#development).

```bash
tools/build-android-e2e.sh      # installs beside other builds as io.github.gauravmm.saddle.e2e
tools/e2e-emulator.sh start     # headless API 36 Google APIs emulators, from emulator-5580
tools/run-keyboard-e2e.py       # add -k NAME to select scenarios
tools/e2e-emulator.sh stop
```

Build before booting; both are heavy. The scenarios are split over `SADDLE_E2E_SHARDS` emulators, fewer if memory is short. `SADDLE_E2E_CORES` and `SADDLE_E2E_MEMORY` (MB) size each one, and `SADDLE_E2E_PORT` moves the first. If your account is in the `kvm` group but the current shell predates that, the script enters the group itself. Logs and screenshots of failures go to `artifacts/keyboard-e2e/`, one directory for each emulator.

To run them on an Apple Silicon Mac instead, build with `SADDLE_ANDROID_ABI=arm64-v8a` and set `SADDLE_E2E_HOST` to its ssh name for the other three commands. The Mac needs `~/saddle-e2e/env.sh`, which puts the Android SDK, `docker`, `uv` and a Lima VM named `docker` on the `PATH`; [`tools/e2e-remote.sh`](../tools/e2e-remote.sh) copies the rest. Four emulators is the default there.

#### Open problems in the keyboard tests

Counts are failures of attempts on arm64 emulators on a fast machine.

**Android raises the keyboard on return from the launcher, in `compose` with the keyboard left down.** `Returning.test_compose_keeps_the_draft_and_leaves_the_keyboard_alone` then reports an unexpected `show`, and the log gives the reason as `SHOW_AUTO_EDITOR_FORWARD_NAV`.

- *Measured:* before any change, 3 of 40 scenario runs and 10 of 60 bare returns. With `stateUnchanged` in the manifest, 4 of 48 and 4 of 60, so that did not fix it and was dropped. The current code, in `MainActivity.onWindowAttributesChanged`, has not been looped.
- *Ruled out:* the app asking for the keyboard; the logged request is Android's own.
- *Best hypothesis:* the window's soft input state was unspecified. `react-native-keyboard-controller` sets the whole soft input mode at runtime, which removed the state given in the manifest. With the current code, `dumpsys window windows` shows `state=unchanged` on the running window.
- *Next:* repeat the scenario at least 40 times, and at least 60 bare returns, on the current build. If `SHOW_AUTO_EDITOR_FORWARD_NAV` still appears, check the window's mode at the moment of return.

**`Back.test_compose_first_loses_the_keyboard_then_closes` stays in `keys` during set-up.** It timed out in CI waiting for `hidden`. It was the first scenario of the run, and the screenshot shows a comma typed in the shell.

- *Measured:* no failure in 32 runs under CPU load. With the keyboard process restarted and throttled, and the tap delayed until the keyboard had arrived, the same set-up failed 7 of 40 times with the same comma. With the current harness it failed 0 of 40.
- *Ruled out:* the launcher problem above; this failure comes before the scenario leaves the terminal.
- *Best hypothesis:* the harness took the position of Hide before a slow first keyboard was drawn, and tapped the comma key that then covered it. `Phone.tap` now waits for the keyboard to be drawn and clear of the target.
- *Next:* watch CI, since the failure was reproduced only by forcing the delay. If it returns, look for a stray character in the screenshot first.

**The composer is behind the keyboard after a very quick return from the launcher.** In `compose` with the keyboard up, going home and reopening the app at once can leave the keyboard on screen, covering the composer and its buttons.

- *Measured:* up to 15 such returns in a row on each of 4 emulators hit it on all 4 before any change, and on 3 of 4 with the manifest change. In the log examined, the app was in the background for about 50 ms. No scenario in the suite covers it.
- *Ruled out:* the changes above as the cause, since the unchanged app does it too. Longer absences were not measured.
- *Best hypothesis:* `useKeyboardInset` discards the last keyboard state on going to the background and waits for a new keyboard event. On a quick return the keyboard never went away, so no event comes and the inset stays 0.
- *Next:* repeat with absences of 0, 0.5 and 1.5 s and log keyboard events around the return. If none arrives, read the window's actual keyboard insets on return.
