# expo-saddle-terminal-input

A standalone React Native package for native terminal keyboard input on Android and iOS, implemented with Expo Modules. This package requires Expo Modules Core; a bare React Native app must install Expo modules. Saddle consumes it as a local package. It is not published to npm.

Android uses a custom `InputConnection` and iOS uses UIKit’s `UITextView`. Both request that the keyboard disable automatic capitals and autocorrection for direct input. Android presents the editor as a visible password field because some keyboards ignore the weaker no-suggestions flag; keyboards may also turn off glide typing there. Every edit reaches the terminal immediately, including updates while the keyboard is composing text. Typing `/resume` opens a matching menu without waiting for Enter.

The component is a nonvisual keyboard owner. Your terminal renderer remains responsible for output, cursor drawing, selection and paste encoding. Disable its own hidden input element to prevent duplicate keyboard input.

```tsx
import { useRef } from 'react';
import {
  NativeTerminalInput,
  type NativeTerminalInputHandle,
} from 'expo-saddle-terminal-input';

const input = useRef<NativeTerminalInputHandle>(null);

<NativeTerminalInput
  ref={input}
  binding="session-id:editor-generation"
  onTerminalInput={({ nativeEvent }) => {
    if (nativeEvent.data) enqueueTerminalInput(nativeEvent.data);
    if (nativeEvent.commandId !== undefined) acknowledgeBarrier(nativeEvent.commandId);
  }}
  onCommandError={reportInputError}
/>;

// After mounting, enable and focus when terminal keyboard input is requested.
input.current?.setEnabled(true);
input.current?.focus();
```

Android delivers Back to the keyboard before the app. Set `interceptBack` while Back should reach the app instead: each press then arrives once as an event with `back: true`, and the keyboard stays up until the app disables the input. Clear it when the input is off screen, because it takes Back from the whole window. iOS has no equivalent.

The package has no SSH, Rust, WebView or Herdr dependency. Its event payload is `{ binding, data?, commandId?, back? }`; events are never coalesced. A new binding retires the previous editor and rejects its late IME callbacks. The app must also reject events whose binding differs from its active session generation.

`NativeTerminalInputHandle` exposes `setEnabled`, `focus`, `blur`, `reset`, `barrier(binding, commandId)`, `cursorKeys(application)`, `modifiedInput(active)` and `kittyKeyboard(reportAll)`. Commands execute on the native UI thread. Calling `barrier` clears active composition before emitting its acknowledgment in the input event stream. Wait for that event before queuing external keys or pastes; returning from a method is not a transport barrier. Command failures are delivered to `onCommandError`; the app should reject pending barriers and report the error. Without a handler the error is logged.

The editor retains only unfinished composition. It discards committed text immediately. On Android it reports a few short stand-in words before the cursor, because SwiftKey sends nothing for Backspace when it sees no text to delete. The stand-in text never reaches the terminal. Backspace still sends DEL when the editor is empty, so the remote application can edit text recalled from history. Never populate this editor from terminal output or remote shell history. External navigation, paste and session changes must retire context with a barrier or reset.

Expo autolinking registers the package on both platforms using `expo-module.config.json`. Rebuild the native app after installation. There is no manual React Native view-manager registration or platform config plugin.

In the Saddle checkout, run the package's Android tests:

```sh
apps/saddle/android/gradlew -p apps/saddle/android \
  :expo-saddle-terminal-input:testDebugUnitTest -PreactNativeArchitectures=arm64-v8a
```

The Android tests exercise the input connection and its lifecycle. The iOS XCTest target covers marked text, commit, repeated Backspace and retired editors. Saddle’s JavaScript tests cover session routing and input ordering. The [keyboard end-to-end suite](../../docs/README.build.md#terminal-keyboard-end-to-end-tests) checks what reaches the remote process when the user taps the software keyboard or holds the Backspace button.
