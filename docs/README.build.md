# Building Whip

[Back to the main README](../README.md)

Build and validate Whip from source. Run commands from the repository root unless instructed otherwise.

## Contents

- [Development](#development)
  - [iOS](#ios)
  - [App versions](#app-versions)
  - [Generated terminal assets](#generated-terminal-assets)
  - [Validation](#validation)
  - [Terminal keyboard end-to-end tests](#terminal-keyboard-end-to-end-tests)

## Development

Whip uses Expo SDK 58 with custom native builds. It cannot run in Expo Go because the shared Rust SSH transport, platform credential stores, and terminal renderer use native modules.

Install Node.js 24.3 or newer in the Node 24 LTS line, JDK 17, Android SDK Platform 37, Build Tools 37.0.0, NDK 27.1.12297006, and CMake 3.22.1, with `ANDROID_HOME` set. Android compiles against SDK 37 and targets SDK 36. Start Metro in one terminal, in offline mode with Whip's explicit development-client scheme and a LAN bind so the USB-reversed IPv4 endpoint works:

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

### iOS

iOS is a compatibility-only tier; see [Current implementation](ARCHITECTURE.md#current-implementation). On macOS with Xcode and CocoaPods installed, `npm run build:ios` runs [`tools/build-ios.sh`](../tools/build-ios.sh) for a simulator build (`--device` and `--archive` select other targets).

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

### Terminal keyboard end-to-end tests

These drive the real app with Android's on-screen keyboard against an SSH server in a container, and compare the bytes the shell receives. They need Linux with KVM, Docker, Python 3.12, and the tools listed under [Development](#development). CI runs the same commands on the same emulator image.

```bash
tools/build-android-e2e.sh      # installs beside other builds as io.github.gauravmm.saddle.e2e
tools/e2e-emulator.sh start     # headless API 36 Google APIs emulators, from emulator-5580
tools/run-keyboard-e2e.py       # add -k NAME to select scenarios
tools/e2e-emulator.sh stop
```

Build before booting; both are heavy. The scenarios are split over `SADDLE_E2E_SHARDS` emulators, fewer if memory is short. `SADDLE_E2E_CORES` and `SADDLE_E2E_MEMORY` (MB) size each one, and `SADDLE_E2E_PORT` moves the first. If your account is in the `kvm` group but the current shell predates that, the script enters the group itself. Logs and screenshots of failures go to `artifacts/keyboard-e2e/`, one directory for each emulator.

To run them on an Apple Silicon Mac instead, build with `SADDLE_ANDROID_ABI=arm64-v8a` and set `SADDLE_E2E_HOST` to its ssh name for the other three commands. The Mac needs `~/saddle-e2e/env.sh`, which puts the Android SDK, `docker`, `uv` and a Lima VM named `docker` on the `PATH`; [`tools/e2e-remote.sh`](../tools/e2e-remote.sh) copies the rest. Four emulators is the default there.
