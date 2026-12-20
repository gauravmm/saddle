# Whip XR for Android

Whip XR uses one SSH session and one terminal grid. In shell mode the grid fits the presentation display. The phone shows a scaled preview and keeps the keyboard available. Attaching and disconnecting the glasses resizes the PTY, so programs can reflow. Chat keeps the phone aspect ratio. The phone controls input, speech and scrolling.

In **More → Settings → Terminal**, **Font size** controls the phone and **XR · Font size** controls the glasses. XR starts at 8 px and supports 8–24 px. Pinching the connected terminal changes the shared XR preference. Phone pane zoom is preserved. With the XR shell keyboard open, Android Back hides it and returns to the Herd workspace. The session stays connected. Search, history and voice controls can take focus from the shell.

## Try head tracking

1. Connect the Air 2 Pro directly. Open **More → Settings → Whip XR → Head tracking** and approve Android’s USB prompt. On reconnect, approve the new USB prompt to resume panning. If dismissed, use **Allow USB access** or **Retry**.
2. Look where you want to see the bottom of the terminal, then tap **Set bottom here** in settings or **Set bottom** in the phone toolbar. The live number is pitch relative to horizontal, with positive angles upward. The **Bottom angle** slider also allows manual adjustment in 1° steps. The saved angle survives reconnection.
3. At or below this angle, the bottom half of the shell stays visible. Look up to see earlier output. The phone shows the whole double-height canvas. The first degree above the bottom is a dead zone. At 100% sensitivity, another 22.58° reaches the top. At 200%, the same travel takes 11.29°. Changing sensitivity keeps the bottom fixed.
4. Turn off **Head tracking** to return to the ordinary full-screen terminal. A missing grant, unsupported device or stale sensor also restores the fixed view. Chat remains fixed throughout.

## Interface map

| UI or behavior | Start here | Useful states to preview |
| --- | --- | --- |
| Navigation, appearance and preferences | `src/components/AppShell.tsx`, `SettingsScreen.tsx`, `src/services/devicePreferences.ts` | Phone, foldable, font extremes |
| Session, shell and chat selection | `LiveSessionView.tsx`, `SessionScreen.tsx`, `AgentChatView.tsx` | Streaming output, switch pane, switch to chat |
| Phone preview, keyboard, toolbar, composer | `TerminalScreen.tsx`, `src/hooks/usePresentationSize.ts` | IME hidden, visible, dismissed, unplugged |
| WebView, PTY and zoom | `TerminalRendererHost.tsx`, `scripts/sync-terminal-assets.ts` | 80-column text, full-screen editor, long scrollback |
| Android window and routing | `ExternalViewport.kt`, `ViewportPresentation.kt`, `WhipDeviceModule.kt` | No output, one 1920 × 1080 display, multiple displays |

Component names above are relative to `src/components`. Kotlin files live under `android/app/src/main/java/io/github/kaminarios/whip`. Edit the asset generator to change the terminal HTML.

### Record user journeys

Open `artifacts/journeys/index.html` after recording. Each story starts with a goal and shows the steps in order. Select a screenshot to enlarge it and use the arrow keys to move between steps. The file embeds the screenshots and works offline. Open a **Full page** card to scroll through the enlarged image, or use **Save full screenshot** to keep the original PNG. The dedicated Settings capture is also available as `artifacts/journeys/settings-01.png`. Captions are authored alongside the actions. Recording makes no judgments about whether the UI is correct.

The normal app has no catalog. A separate emulator build (`io.github.kaminarios.whip.xr.journeys`) starts at `index.journeys.js` and uses in-memory fixtures. Android instrumentation opens each story in a fresh process, performs the actions through Android accessibility and touch input, and captures the emulator display. The host script starts the recorder and packages the images. Use a dedicated unlocked English-language emulator without personal accounts or notifications. Screenshots include the system UI.

| Story | What is shown | What is simulated |
| --- | --- | --- |
| Choose a server | HostsScreen, HerdScreen, space filter and open space | Saved hosts, agent states and shell |
| Search across spaces | Search by tab name in Herd | A queue of sample tasks |
| Save a server | ConnectionScreen and the updated Hosts list | Prefilled profile, saved in memory |
| Settings | SettingsSection on its own, with expanded cards | Default preferences and unlocked features |
| Recover a session | HostSessionRecoveryScreen, timeout and retry | SSH state and restored shell |
| Find the current directory | Command entry, output and recall | A small command interpreter and shell toolbar using AnsiOutput |
| Share notes | AgentChatView and MessageComposer | Local attachment and scripted conversation |
| Read earlier output | Phone fit, glasses crop, calibration and head movement | Pitch and display geometry in the XR simulator |

These are guided scenarios. They omit production navigation, network connections, physical keyboards and USB devices. The XR simulator shows the cropped view on the emulator display. A headset is unnecessary.

Use an AVD supporting `arm64-v8a` directly or through translation. From the project root with JDK 17 and the Android SDK configured, run

```bash
scripts/build-android-xr.sh -Pwhip.journeys=true -Pexpo.useLegacyPackaging=true \
  -Pwhip.testBuildType=release :app:assembleReleaseAndroidTest
python3 scripts/record-android-journeys.py --serial emulator-5554 \
  --apk android/app/build/outputs/apk/release/app-release.apk \
  --test-apk android/app/build/outputs/apk/androidTest/release/app-release-androidTest.apk
```

Use the serial shown by `adb devices`. For WSL with a dedicated Windows server started by `adb.exe -P 5038 start-server`, append `--adb /mnt/c/Users/User/AppData/Local/Android/Sdk/platform-tools/adb.exe --port 5038`. Omit both APK arguments to record again with the installed fixture. Use `--flow xr --output artifacts/xr-only` for one story.

Edit goals, captions and actions in `scripts/xr-journeys.json` and rerun without rebuilding. For a single image, set `start` to a visible accessibility label. Otherwise the recorder waits for the first control before taking the opening frame. Use `fullHeight: true` to capture a vertical page. The recorder scrolls the largest visible native scroll view, keeps fixed controls only at the ends, then restores its position. Use `scrollToEnd: true` before tapping a control at the bottom of a form and `hideKeyboard: true` to dismiss the IME before a scrolling capture. After recording individual stories, run `python3 scripts/record-android-journeys.py --report-only` to combine the existing PNGs into the complete storyboard. Use `settle` in milliseconds for animations. Rebuild the fixture when changing React components or simulated behavior in `src/stories/JourneyApp.tsx` and its imports.

### Existing viewport smoke test

For the native virtual display test, build without `-Pwhip.journeys=true` and use `scripts/test-android-xr-ui.py` with the same serial and APK arguments. The viewport test is independent of story recording. USB permission, live motion and real keyboard behavior still need a phone and glasses.

## Preview handoff

The motion preview retains Whip XR 2.9.1 (259) and the same local signing certificate. The original APKs remain available alongside the motion preview. The local copies below are in the ignored `artifacts/` directory. Rebuilding writes to the Gradle output directories and leaves these copies alone.

- Install `artifacts/Whip-XR-2.9.1-motion-arm64.apk` for normal use.
- `artifacts/Whip-XR-2.9.1-motion-arm64-androidTest.apk` is the optional instrumentation package.
- Verify both copies with `(cd artifacts && sha256sum -c Whip-XR-2.9.1-motion.sha256)`.

On an OPPO CPH2671 running Android 17 with XREAL Air 2 Pro at 1920 × 1080, the first motion build passed the virtual display test and received live pitch data. The bottom-angle update was installed and verified by checksum. Check calibration and Back in a live shell after updating.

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
| Keep typing without covering output | Press Android Back with the IME visible and check that Herd opens and the keyboard hides. Return to the shell. Verify the keyboard opens again. Try search and the composer. Type and use terminal shortcuts. Watch the full terminal on the glasses while the keyboard and composer stay on the phone. |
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

- `TerminalScreen.tsx` marks one visible Android view with `whip-external-viewport` or `whip-panning-viewport`. Terminal mode marks the full-size canvas so the phone's keyboard translation does not crop it. Chat marks the containing viewport to include the overlay and its background. The phone composer, system IME and controls outside that subtree stay local.
- `MainActivity` starts and stops `ExternalViewport` on resume and pause. It tracks display changes, skips the default, activity and private displays, and uses React Native's native ID notifications to resolve the mounted view before drawing. When no session is active the presentation clears to black.
- `ViewportPresentation` draws the selected Android view into a non-focusable, non-touchable hardware canvas on the second display. It refreshes from phone draw events. It creates no second SSH connection or transcript, never reparents the WebView, and does not change speech or audio routing. No screen-recording permission is needed.
- The rendering path depends on Android hardware acceleration. A real WebView, keyboard, and glasses are necessary to verify device-specific behavior.

## Motion implementation

`XrealTracker.kt` checks the USB vendor and product IDs (`3318:0432`) and claims only HID interface 3. The app requests [USB permission](https://developer.android.com/reference/android/hardware/usb/UsbManager) when tracking is enabled and a connected sensor needs access. It checks for delayed USB enumeration for up to ten seconds. Cancelling the prompt leaves the shell at normal height until a manual retry or a new attachment. Bounded USB reads require Android 8 or later. Acquisition runs while tracking is enabled and the activity has an Air 2 Pro presentation. Pausing or detaching stops the reader. Sensor samples stay in memory.

`XrealImu.kt` decodes signed 24-bit readings, integrates the gyro with device timestamps and corrects toward gravity. The presentation samples pitch on the display clock. Motion changes the crop without repeatedly resizing the PTY. Enabling and disabling the tall canvas can reflow terminal contents. The protocol reference is the [Air-series Android HID documentation](https://halone.dev/hardware/xreal-hid). No calibration, brightness, firmware or display-mode commands are issued.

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
