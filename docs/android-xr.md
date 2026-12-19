# Whip XR for Android

Whip XR uses one SSH session and one terminal grid. In shell mode the grid fits the presentation display. The phone shows a scaled preview and keeps the keyboard available. Attaching and disconnecting the glasses resizes the PTY, so programs can reflow. Chat keeps the phone aspect ratio. The phone controls input, speech and scrolling.

In **More → Settings → Terminal**, **Font size** controls the phone and **XR · Font size** controls the glasses. XR starts at 8 px and supports 8–24 px. Pinching the connected terminal changes the shared XR preference. Phone pane zoom is preserved. Search, history and voice controls can take focus from the shell.

## Interface map

| UI or behavior | Start here | Useful states to preview |
| --- | --- | --- |
| Navigation, appearance and preferences | `src/components/AppShell.tsx`, `SettingsScreen.tsx`, `src/services/devicePreferences.ts` | Phone, foldable, font extremes |
| Session, shell and chat selection | `LiveSessionView.tsx`, `SessionScreen.tsx`, `AgentChatView.tsx` | Streaming output, switch pane, switch to chat |
| Phone preview, keyboard, toolbar, composer | `TerminalScreen.tsx`, `src/hooks/usePresentationSize.ts` | IME hidden, visible, dismissed, unplugged |
| WebView, PTY and zoom | `TerminalRendererHost.tsx`, `scripts/sync-terminal-assets.ts` | 80-column text, full-screen editor, long scrollback |
| Android window and routing | `ExternalViewport.kt`, `ViewportPresentation.kt`, `WhipDeviceModule.kt` | No output, one 1920 × 1080 display, multiple displays |

Component names above are relative to `src/components`. Kotlin files live under `android/app/src/main/java/io/github/kaminarios/whip`. Edit the asset generator to change the terminal HTML.

For an interactive component catalog, use [on-device Storybook for React Native](https://github.com/storybookjs/react-native) with fixture sessions in a development build. Stories would cover toolbar, composer and layout variants. Storybook is not bundled here. For live view geometry use [Layout Inspector](https://developer.android.com/studio/debug/layout-inspector) in a debuggable build. For dual-screen checks use an ARM64 Android device with [Simulate secondary displays](https://developer.android.com/studio/debug/dev-options) or the virtual display test below. The preview APK is ARM64 only.

## Preview handoff

The full-screen revision retains Whip XR 2.9.1 (259) and the same local signing certificate. The original APKs remain available without the fullscreen suffix. The local copies below are in the ignored `artifacts/` directory. Rebuilding writes to the Gradle output directories and leaves these copies alone.

- Install `artifacts/Whip-XR-2.9.1-fullscreen-arm64.apk` for normal use.
- `artifacts/Whip-XR-2.9.1-fullscreen-arm64-androidTest.apk` is the optional instrumentation package.
- Verify both copies with `(cd artifacts && sha256sum -c Whip-XR-2.9.1-fullscreen.sha256)`.

The original preview at `05fdab22` passed the virtual display test and ran on an OPPO CPH2671 with Android 17 and XREAL Air 2 Pro at 1920 × 1080. Repeat the checks below on the full-screen revision before relying on it.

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
| Connect during a running command | Attach glasses while text streams. Verify all four edges, first and last rows, and the live cursor. Confirm the PTY fits the glasses, pinch to zoom, unplug and verify the original phone font returns. Reconnect and verify the XR size persists. |
| Keep typing without covering output | Dismiss the IME and confirm it reopens in the connected shell. Try search and the composer. Type and use terminal shortcuts. Watch the full terminal on the glasses while the keyboard and composer stay on the phone. |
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

## Pitch tracking feasibility

The display rotation flag describes screen orientation. Head motion requires a separate sensor stream. The [Air-series Android HID notes](https://halone.dev/hardware/xreal-hid) describe an Air 2 Pro IMU on USB interface 3, VID/PID `3318:0432`. [ar-drivers-rs](https://github.com/badicsalex/ar-drivers-rs) is an open-source reference. Verify the actual descriptors and request [USB permission](https://developer.android.com/reference/android/hardware/usb/UsbManager) for the device before reading motion. This build does not request USB access.

A first experiment could fuse gyro pitch with gravity, recenter on demand, and clamp the offset to a taller canvas. Pan the presentation crop at display cadence. Keep the PTY dimensions constant during motion, and return to a fixed viewport if samples stop. Test with real glasses for drift, lag and direction.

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
