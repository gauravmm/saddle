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
npm ci --prefix storybook
npm --prefix storybook exec -- playwright install chromium --only-shell
python3 tools/testing/run-mobile-tests.py --host fervir
python3 tools/testing/run-mobile-tests.py --host fervir --platform android
python3 tools/testing/run-mobile-tests.py --host fervir --platform ios
python3 tools/testing/run-mobile-tests.py --host fervir --suite journeys
python3 tools/testing/run-mobile-tests.py --host fervir --suite e2e --no-build
```

By default the runner captures journeys and then runs the SSH tests. With `--platform both` (the default), Android and iOS run in parallel within each stage. A single-platform run uses only the selected host and writes a platform-specific gallery. Only use `--no-build` with current binaries. After comparing the captures, the runner builds Storybook in `artifacts/storybook/` and checks its stories in Chromium. Differences fail the run and leave the gallery available for inspection. An incomplete capture skips the gallery build. The Android SSH suite independently runs `npm run check:e2e-coverage`. Only its native observations supply evidence for dead-code checks. Storybook, unit tests and iOS runs cannot raise those counts.

### Storybook

Use Storybook to explore designs. Use the native Android and iOS journeys to approve the UI. Install the isolated dependencies and Chromium with the two npm commands above once per checkout. Use `npm run check:components` for the shared React Native controls without any mobile captures. These checks exercise interactive states and scaled text through React Native Web. Use the simulator journeys for native styling and behavior.

To rebuild from existing captures, run the following commands. Choose `android`, `ios` or `both`. Append `--include-coverage` only after refreshing the Android E2E report with `npm run check:e2e-coverage`. The gallery includes aggregate counts even if the check identified missing flows.

```bash
npm run build:storybook -- --platform both
npm run test:storybook
python3 -m http.server 6006 --bind 127.0.0.1 --directory artifacts/storybook
```

Open [the local gallery](http://127.0.0.1:6006/). Under **Journeys**, choose **Android**, **Android Unfolded** or **iOS** to inspect the screenshots recorded by the mobile tests. Use **Previous**, **Next** or the step menu to move through the flow. **Android + iOS** shows both phones at the same step in one scrolling pane. Click a screenshot for the full-resolution PNG.

Turn on the **Outline** tool in the Storybook toolbar to see control bounds reported by the emulator or simulator. Expand **Visible controls** below the image for labels, dimensions and positions in Android pixels or iOS points. Stitched Android pages combine multiple scroll positions. Their coordinates refer to individual viewports, so the viewer lists the measurements and skips the overlay.

The Android runner records each journey twice with the same app build. The unfolded emulator matches the Find N5 inner display at 2248 × 2480 pixels and 520 dpi. Open **Journeys → Shell**, select **Android Unfolded** and step through **Hide Spaces** and **Show Spaces**. The toggle sits immediately before the three keyboard modes. Layout checks measure the terminal’s top clearance on both screens and the toggle’s position on the inner screen. The recorder checks that the same terminal expands and returns to its original width with the draft intact. The separate live SSH test also resizes the running app and verifies the bytes sent to the original pane.

Under Components, start with Basic for individual primitives, Intermediate for assembled controls and Composite for larger sections. Adjust the story arguments and inspect the rendered size, padding, radius, type and clipping. Compare the result with the native capture. Android previews load the app’s Inter weights. iOS previews use the local system UI font, which varies by browser host.

Edit the [E2E journey declarations](../tools/testing/keyboard_e2e/journeys.py) and [launcher steps](../tools/testing/keyboard_e2e/launcher_journey.py). Both SSH runners and the mobile orchestrator generate [xr-journeys.json](../tools/testing/xr-journeys.json) before starting devices. For an offline export or a read-only drift check, run these commands.

```bash
python3 tools/testing/export-journeys.py
python3 tools/testing/export-journeys.py --check
```

Android instrumentation, iOS XCUITest and the [Storybook generator](../tools/testing/prepare-storybook.py) consume the export. The generator joins each step to its recorded PNG and accessibility controls. To update a production journey, edit the shared steps if the flow changed, then record it again. Interactive previews live under **Components** and **Experiments**.

The [live SSH scenarios](../tools/testing/keyboard_e2e/scenarios.py) verify the ordered Terminal and Browser steps and eight shared launcher checkpoints. The gallery starts Shell after demonstrating an agent change. The live launcher starts Pi, checks the process directory and adds a shell in the renamed space. Live tests also verify bytes and process lifecycles. The remaining visual journeys use the simulator fixture. Device logs and failed actions never become expected steps. Each live scenario records its observations in a separate `.ui.json` file.

The browser tests compare every published PNG with its native source byte for byte and check step navigation, paired scrolling and the Outline toggle. Use native screenshot comparisons for visual approval. Publish only the static Storybook directory.

For deterministic regeneration, archive the PNGs and matching `.ui.json` files in `artifacts/journeys/`, `artifacts/journeys-android-unfolded/` and `artifacts/journeys-ios/` with the source revision. Restore the directories before rebuilding Storybook. For the standalone two-phone report, run the following command from the repository root.

```bash
python3 tools/testing/record-android-journeys.py --combined
```

This offline step writes `artifacts/journeys/index.html` from saved captures and journey definitions. Baseline approval remains manual.

The iOS suite runs the shared SSH scenarios with XCUITest. The [scenario list](../tools/testing/keyboard_e2e/scenarios.py) and [parity test](../tools/tests/test_ios_e2e.py) identify the Android-only cases for Back, keyboard dismissal, USB input, ADB timing, unfolding and machine outages. The outage test uses ADB reverse and inspects Android notification keys. Set `SADDLE_IOS_SHARDS` to split the suite across fresh iPhone simulators. The input tests select each mode directly. Two taps on Compose should keep Compose selected, even when the iOS suggestions bar moves the controls.

To run just iOS after building the two test apps, use the following commands.

```bash
export SADDLE_IOS_HOST=fervir
python3 tools/testing/run-ios-e2e.py
python3 tools/testing/record-android-journeys.py --ios --compare
npm run build:storybook -- --platform ios
```

The recorder follows [the shared journey definitions](../tools/testing/xr-journeys.json). iOS omits the Android notification shade and the glasses head-tilt simulator. Inspect the iOS viewport captures in `artifacts/journeys-ios/index.html` and any comparison in `artifacts/journeys-ios-diff/index.html`. For the first baseline or after reviewing intentional changes, run `python3 tools/testing/record-android-journeys.py --ios --accept`. Accepting one platform leaves the other baseline intact. Use `npm run build:storybook -- --platform both` to compare complete recordings.

### App versions

For Google Play packaging, signing, marketing captures and review videos, see the [Android release guide](README.release.md).

The root `package.json` `version` is the only marketing version source. Use `MAJOR.MINOR.PATCH` (without a `v` prefix or prerelease suffix). Expo reads it in `apps/saddle/app.config.js` through `tools/builds/app-version.cjs`, and Android Gradle reads it for `versionName`. Do not add a version to `apps/saddle/app.json`.

For example, to bump both workspace versions from `1.0.0` to `1.0.1`:

```bash
npm version 1.0.1 --no-git-tag-version
npm version 1.0.1 --workspace apps/saddle --no-git-tag-version
npm run check:app-version
apps/saddle/android/gradlew -p apps/saddle/android :app:checkAppVersion -PreactNativeArchitectures=arm64-v8a
```

Commit both package manifests and the root lockfile. Increase Android `versionCode` separately for each store upload.

To inspect a local APK:

```bash
bash tools/builds/verify-android-version.sh apps/saddle/android/app/build/outputs/apk/release/app-release.apk
```

### Generated terminal assets

The contents of `apps/saddle/android/app/src/main/assets/` are generated and ignored by Git. Edit [`tools/builds/sync-terminal-assets.ts`](../tools/builds/sync-terminal-assets.ts), its imported helpers, or the canonical fonts and manifest in [`apps/saddle/assets/terminal-fonts/`](../apps/saddle/assets/terminal-fonts/) instead.

`npm ci` regenerates these files through `postinstall`. To regenerate manually, including before tests after deleting generated assets:

```sh
node tools/builds/sync-terminal-assets.ts
node tools/builds/sync-terminal-assets.ts --check
```

The check verifies both rendered HTML and copied dependencies, fonts, and licenses without changing files.

### Validation

Run the governance gate before opening a pull request; see [Checks](../README.md#checks) for the stages and commands.

The native core is maintained in [`packages/react-native-saddle-ssh`](../packages/react-native-saddle-ssh) and [`rust/crates/saddle-ssh`](../rust/crates/saddle-ssh). Both mobile platforms link the same Rust/Russh library and expose the same WhipSsh TurboModule; there is no second SSH native fallback.

### Finding unused UI and test gaps

Run the [full Android suite](#terminal-keyboard-end-to-end-tests), then run `npm run check:dead-code`. Run simulation and runtime coverage checks on maintainer hardware only. The local push gate runs the checker’s self-tests and `npm run check:dead-code:static` without needing an emulator.

- **Unreachable files.** Knip starts at the shipping app entry point. Review native registrations, generated assets and dynamic imports before deleting anything.
- **Missing flows.** Every entry in [the flow inventory](../tools/governance/e2e-flows.json) requires its actions and results in order within a single passing Android scenario. Other actions can occur between steps. Add an entry when introducing a user path, including a meaningful result such as the expected bytes arriving at the SSH server. The inventory defines the scope of the guarantee.
- **Unobserved UI.** The E2E APK records the first execution of JSX per file per JavaScript runtime. The checker requires a hit for each production `*Screen.tsx` and `*View.tsx` under `apps/saddle/src` except for [five approved screens](../GOVERNANCE.md#approved-screen-coverage). Other unobserved TSX files are review candidates. A hidden modal can execute JSX. A re-export may have no JSX. Confirm visibility and interaction through the flow rules. No production usage data is collected.

In `artifacts/coverage/e2e/report.json`, `approvedScreens` lists the files counted as viewed by approval alone. These files stay out of `missingScreens` and `unobserved`. A real JSX hit takes precedence. Approvals leave scenario traces and flow coverage unchanged.

For a missing flow, inspect the closest scenario and the next missing step. Each scenario lists all flows it covers and those it covers exclusively. Before combining tests, preserve separate assertions about timing, failures and isolation even if their paths overlap. Per-scenario traces and sampled visible and tapped controls are in `artifacts/keyboard-e2e/shard-*/*.ui.json`.

Use `npm run check:e2e-coverage` to evaluate just the Android evidence. Exit 1 indicates gaps. Exit 2 indicates invalid or absent evidence. A failed, skipped, filtered or stale run cannot satisfy the check. The runner fingerprints the app, APK, harness and individual reports. A flow rule change alone can be checked against a matching run.

For branch-level detail, `npm run coverage:ui` writes Jest coverage to `artifacts/coverage/ui/index.html`. The [gallery](e2e-remote-host.md#compare-with-the-accepted-frames) records simulated journeys for visual review. Neither source satisfies Android E2E requirements.

### Terminal keyboard end-to-end tests

The standard Android suite includes `MachineRoutes.test_direct_failure_and_recovery`. It starts two disposable SSH containers running Herdr Core. The emulator connects to both, and A reaches B independently over the Docker bridge. The test cuts the direct phone link to B and restores it, then repeats the outage on A. Finally it breaks A’s link to B while A remains reachable. It checks that only B goes offline and that both routes recover. The forwarding switches affect only these test containers. It checks the visible owner, the blocked count, Android's posted notifications, the unsent draft and the exact bytes received on each terminal. A visible notification count cannot establish how many sounds played.

For a focused rerun with the Android E2E APK already built on Gewisse, start the emulators as below and pass `-k MachineRoutes` to the SSH runner. Set `SADDLE_E2E_HOST=fervir` and `SADDLE_ANDROID_ABI=arm64-v8a` for all three emulator commands on that host. Only a complete suite can refresh release evidence.

These drive the real app with Android's on-screen keyboard against an SSH server in a container, and compare the bytes the shell receives. They need Linux with KVM, Docker, Python 3.12, and the tools listed under [Development](#development).

```bash
tools/builds/build-android-e2e.sh      # installs beside other builds as com.gauravmanek.saddle.e2e
tools/testing/e2e-emulator.sh start     # headless API 36 Google APIs emulators, from emulator-5580
tools/testing/run-keyboard-e2e.py       # add -k NAME to select scenarios
tools/testing/e2e-emulator.sh stop
```

Build before booting; both are heavy. The scenarios are split over `SADDLE_E2E_SHARDS` emulators, fewer if memory is short. `start` checks the free memory itself, and stops with an error if even one does not fit. `SADDLE_E2E_CORES` and `SADDLE_E2E_MEMORY` (MB) size each one, and `SADDLE_E2E_PORT` moves the first. If your account is in the `kvm` group but the current shell predates that, the script enters the group itself. Logs and screenshots of failures go to `artifacts/keyboard-e2e/`, one directory for each emulator.

To run them on an Apple Silicon Mac instead, build with `SADDLE_ANDROID_ABI=arm64-v8a` and set `SADDLE_E2E_HOST` to its ssh name for the other three commands. The Mac needs `~/saddle-e2e/env.sh`, which puts the Android SDK, `docker`, `uv` and a Lima VM named `docker` on the `PATH`; [`tools/testing/e2e-remote.sh`](../tools/testing/e2e-remote.sh) copies the rest. Four emulators is the default there.

#### Open problems in the keyboard tests

Run these Android checks offline on `fervir` with the arm64 build from `gewisse`. Standard CI does not start emulators.

**Regression watch for Compose behind the keyboard.** On 24 December 2026 the draft survived 36 Home-and-return cycles with the keyboard visible on four Fervir emulators. Twelve returns each used delays of 0, 500 and 1500 ms. Send stayed 149 pixels above the keyboard and delivered the draft. Earlier loops reproduced an overlap. If it recurs, compare window insets and keyboard events with [`useKeyboardInset`](../apps/saddle/src/hooks/useKeyboardInset.ts), which clears the height on return.

**Closed investigation for unexpected keyboard activation.** With `MainActivity.onWindowAttributesChanged` preserving `SOFT_INPUT_STATE_UNCHANGED`, all 40 launcher scenarios and 60 bare returns kept the dismissed keyboard hidden on 24 December 2026. Keep `Returning.test_compose_keeps_the_draft_and_leaves_the_keyboard_alone` as regression coverage.

**Closed investigation — Back during slow keyboard startup.** Keep `Back.test_compose_first_loses_the_keyboard_then_closes` in the offline regression suite. It passed in the latest Android run. The original setup stayed in Keys and typed a comma, consistent with the arriving keyboard covering the intended tap target. There were no failures in 32 runs under CPU load. Restarting and throttling the keyboard process and delaying the tap reproduced the failure 7 times in 40 attempts. `Phone.tap` now waits for the target to settle clear of the keyboard, with 0 failures in 40 attempts under the same conditions. If it recurs, inspect the screenshot for a stray character.
