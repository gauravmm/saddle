# Whip XR for Android

This ARM64 preview adds a second, read-only view of the active Whip terminal or chat. You can still see and operate Whip on the phone. The glasses show the whole current viewport at the phone's aspect ratio, with black space as needed. Scroll on the phone to read earlier output. A portrait session will occupy only part of wide glasses. The preview keeps the same terminal rows and columns when you attach glasses.

## Preview handoff

The first verified build is Whip XR 2.9.1 (259). The local copies below are in the ignored `artifacts/` directory. Rebuilding writes to the Gradle output directories and leaves these copies alone.

- Install `artifacts/Whip-XR-2.9.1-arm64.apk` for normal use.
- `artifacts/Whip-XR-2.9.1-arm64-androidTest.apk` is the optional instrumentation package.
- Verify both copies with `(cd artifacts && sha256sum -c Whip-XR-2.9.1.sha256)`.

Both APKs compiled and passed Android signature verification with the same local certificate. The application contains the ARM64 SSH library, terminal HTML and bundled JavaScript. All 4,284 Jest tests passed across 307 suites. TypeScript and lint checks passed. No phone was connected during this build, so installation, the Android instrumentation test and the physical glasses checks remain open.

## What I need from Gaurav

- A phone and glasses for the end-to-end test. Record the phone model, Android version, glasses model, and whether a hub or desktop mode is involved. No vendor software is required if Android already provides a presentation display.
- For wireless install, leave the USB-C port free for the glasses. Enable **Developer options → Wireless debugging** on a trusted network reachable from the development machine. Android 11 or newer supports the pairing flow below.
- Share the main **IP address & port** when ready. Open **Pair device with pairing code** and keep the dialog open during pairing. It has a separate temporary port and six-digit code. Enter the code interactively at the ADB prompt or provide it live to the operator. Keep credentials, codes, and device addresses out of version control.
- Use a test session first. Whip XR has its own app data, so existing Whip credentials and sessions will not automatically appear. Leave the existing app installed.

**Display privacy.** Whip automatically selects a single public Android presentation display. Android can also offer a TV, monitor or cast receiver. Disconnect untrusted destinations before opening sensitive sessions. With multiple eligible destinations Whip declines to choose. Android may still mirror the entire phone whenever Whip has no presentation window. A mirror-only adapter or a vendor-only glasses API cannot provide independent keyboard placement through this implementation.

## User stories and acceptance checks

| As a phone user, I want to… | Check on device |
| --- | --- |
| Use Whip normally without glasses | Open SSH, scroll, type, switch tabs, open a chat and dictate. Check the usual layout and controls, with no extra prompts. |
| Connect during a running command | Attach glasses while text streams. Verify all four edges, first and last rows, and the live cursor. The session and scrollback should survive. |
| Keep typing without covering output | Show and hide the IME. Type and use terminal shortcuts. Watch the full terminal on the glasses while the keyboard and composer stay on the phone. |
| Read and control a conversation | Switch into chat, scroll back, follow a streaming reply, and return to the terminal. Check that the old view disappears. |
| Use speech hands-free | Test dictation into an unsent draft and the existing read-aloud control on a reply. Verify microphone permission, input focus and the desired Android audio route. |
| Disconnect or leave safely | Unplug while editing, reconnect, rotate, switch apps, lock and resume. Check the draft and focus. Leave the session and confirm no previous session remains in Whip's presentation. |

## Build and install

The checkout is Gaurav's `gauravmm/whip` fork, originally at `83363c40`. Follow [the build guide](../README.build.md) for general prerequisites. The preview helper targets Linux x86-64, including WSL. Use Node 24, JDK 17, Rust from `rust-toolchain.toml`, SDK platform 37, Build Tools 37.0.0, NDK 27.1.12297006 and CMake 3.22.1. On this machine the JDK lives at `$HOME/.local/share/jdk/17` and the SDK at `$HOME/Android/Sdk`.

From the repository root, with nvm loaded, run

```bash
nvm use 24
export JAVA_HOME="$HOME/.local/share/jdk/17"
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$JAVA_HOME/bin:$HOME/.cargo/bin:$ANDROID_HOME/platform-tools:$PATH"
rustup target add aarch64-linux-android
npm ci
scripts/build-android-xr.sh --max-workers=6
```

The helper sets the ARM64 linker, requests a bundled release APK without R8, and enables preview signing. The helper creates a local debug signing key at `~/.android/whip-xr.keystore` on first use. The XR preview uses this key and package `io.github.kaminarios.whip.xr`. Keep that key to install updates over this build. The normal package remains `io.github.kaminarios.whip`. The preview needs no Metro server. No store upload or Firebase configuration is involved.

For the first install, substitute the live addresses and ports below. Skip pairing when the phone already trusts this workstation. If discovery fails in WSL, use the explicit connect address. If the ADB client stalls before starting a server, run `adb server nodaemon` in a separate terminal.

```bash
adb pair PHONE_IP:PAIRING_PORT
adb connect PHONE_IP:DEBUGGING_PORT
adb devices -l
adb -s PHONE_IP:DEBUGGING_PORT install -r android/app/build/outputs/apk/release/app-release.apk
adb -s PHONE_IP:DEBUGGING_PORT shell am start -W -n io.github.kaminarios.whip.xr/io.github.kaminarios.whip.MainActivity
adb -s PHONE_IP:DEBUGGING_PORT shell dumpsys display
```

Look for a separate display marked `FLAG_PRESENTATION` with the glasses attached. Check both the main debugging port and Wi-Fi reachability if the phone reconnects. Disable wireless debugging when finished.

## How it works

- `TerminalScreen.tsx` marks one visible Android view with `whip-external-viewport`. Terminal mode marks the full-size canvas so the phone's keyboard translation does not crop it. Chat marks the containing viewport to include the overlay and its background. The phone composer, system IME and controls outside that subtree stay local.
- `MainActivity` starts and stops `ExternalViewport` on resume and pause. It tracks display changes, skips the default, activity and private displays, and uses React Native's native ID notifications to resolve the mounted view before drawing. When no session is active the presentation clears to black.
- `ViewportPresentation` draws the selected Android view into a non-focusable, non-touchable hardware canvas on the second display. It refreshes from phone draw events. It creates no second SSH connection or transcript, never reparents the WebView, and does not change speech or audio routing. No screen-recording permission is needed.
- The rendering path depends on Android hardware acceleration. A real WebView, keyboard, and glasses are necessary to verify device-specific behavior. This is a flat second screen without head tracking or spatial anchoring.

## Repeatable checks

```bash
node_modules/.bin/jest --runInBand __tests__/terminalComposerKeyboard.test.tsx __tests__/sessionChatOpen.test.tsx
node_modules/.bin/tsc --noEmit
node_modules/.bin/eslint src/components/TerminalScreen.tsx __tests__/terminalComposerKeyboard.test.tsx
```

With one paired ARM64 test device, run the following from the root. This builds and installs the preview and its test package. The test uses a private virtual display to check pixels, live WebView updates and phone focus. It bypasses automatic display selection, so also perform the physical checks above.

```bash
scripts/build-android-xr.sh -Pwhip.testBuildType=release :app:connectedReleaseAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=io.github.kaminarios.whip.ViewportPresentationTest
```
