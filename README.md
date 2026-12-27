# Saddle

<p align="center">
  <img src="docs/assets/saddle-logo.svg" alt="Saddle logo" width="104" height="104" />
</p>

Saddle is an SSH client for Android, Android XR and iOS. **Saddle works with Herdr Core and the Herdr app.** Connect to the machine running Herdr Core to pick up the same sessions you use on your desktop, check which agents need input and reply from your phone. You can also open an ordinary SSH shell without Herdr.

<p align="center">
  <img src="docs/assets/screenshots/herd.png" width="19%" alt="Running and blocked tasks grouped by machine and Herdr space" />
  <img src="docs/assets/screenshots/terminal.png" width="23%" alt="Remote shell above the full-width command composer and terminal controls" />
  <img src="docs/assets/screenshots/glasses.png" width="23%" alt="Glasses preview with controls for the resting angle and pan sensitivity" />
</p>

## Pick up a session

Open **Settings → Add host** and enter the SSH address, username and password or private key. Check the host fingerprint on first connection. For machines behind a bastion, set up a jump host.

For an SSH service published through **Cloudflare Tunnel**, enter the public hostname (for example, `ssh.example.com`) and enable **Advanced → Cloudflare Tunnel**. Saddle uses a secure WebSocket on port 443 with normal SSH authentication and host key verification. Leave the SSH port at 22 unless you use a different port for the host key. The server connector selects the destination. You can use a tunnel as your first jump host. Routes requiring Cloudflare Access sign-in are unsupported.

Open a regular SSH shell, or use **Spaces** to browse running Herdr sessions. The feed and jump bar list machines in the order you added them, even when they disconnect. Tap **Needs you** to find blocked work, or search by project path or task name.

On Herdr Core, press and hold a pane and turn on **Pin pane** or **Pin agent**. A shortcut labeled with its machine and path, such as `Cherusci:docs`, appears above the machines. The original pane stays in its space. When a pane needs attention, the dot replaces its pin until the request clears.

Connected machines show a latency graph. When a machine disconnects, its header changes color and shows when Saddle last heard from it. With Herdr Core, a completed session stays **Done** until you view its terminal. It then becomes **Idle**. Dismissing a completion alert leaves the result unread.

If you connect to B directly and A also lists B, Saddle uses the direct connection for B’s panes and notifications. If that link drops, B’s available panes stay under B with a **via A** label. Tap a pane or its notification to open it through A. A vouches for the forwarded machine. File transfers require a direct SSH connection to B.

If a connection drops while you are typing, Saddle pauses input. Choose **Reopen via A** or **Reopen directly** to move your unsent draft to the available connection. Check the terminal before resending a command that may already have arrived. Restoring the direct link leaves a working terminal on its current connection.

Tap **+** beside a host to choose a remote folder and launch an agent or shell. Tap an existing pane to return to it.

Saddle reads activity and completion from Herdr. The agent’s output stays in its terminal.

To keep receiving agent alerts while using other apps on Android, allow notifications and choose **Settings → Notifications → Start background monitoring** with a session open. Stop it there or swipe away its status notification to pause it.

## Work from the terminal

The terminal follows your device’s light or dark mode by default. Choose **Settings → Appearance → Color theme** to set a fixed theme. Open terminals switch in place. Some remote programs choose their own colors or check the background only at startup. The XR terminal stays dark.

- **Switch shells** by holding the keyboard-off button. The menu also has **Back to Spaces**.
- **Customize the key row** in **Settings → Terminal → Terminal toolbar**. Choose the keyboard shown or hidden layout. Drag a handle to reorder a key or divider. Tap a row to remove it, change modifiers or pin it to specific agents. Shared tools appear in both layouts. **Reset both layouts** asks for confirmation before clearing your changes and learned order.
- **Type directly** for commands, tab completion and interactive programs. Keystrokes go straight to the terminal. Hold Backspace on the key row to delete through a command recalled from shell history.
- **Compose a draft** when you want to edit a longer command or prompt. The full-width editor keeps the draft local until you tap Send. Expand it for multiline messages.
- **Inspect the result** with the SFTP file browser, Git diff viewer and in-app browser. Open a link from terminal output or preview a service running on the remote machine through SSH.

## Use a second display

Show the active terminal on a compatible external display and adjust its font size independently. With supported XREAL glasses, you can enable head tracking, set a comfortable resting angle and look up to read earlier output. The glasses screenshot above uses the built-in simulator.

Open a webpage in Saddle to see the active tab on the display. The address bar and controls stay on the phone. With tracking on, look down from your resting angle to read the lower half of the preview. An outline on the phone shows what you see through the glasses. Swipe on the phone to scroll further.

## Build and test

Follow the [build guide](docs/README.build.md) for the Android SDK, JDK, Rust and Node.js prerequisites. Saddle uses native modules and requires a custom build.

```sh
npm ci
npm run typecheck
npm test
npm run build:android-xr
```

The [feature map](docs/feature-map.md) points to the implementation of each workflow. The [architecture guide](docs/ARCHITECTURE.md) covers the React Native app, Rust transport and terminal renderer. Android is the supported target. iOS is a compatibility build.

See the [Google Play release guide](docs/README.release.md) for signing, testing and store assets. Read the [Android privacy policy](https://artifacts.manek.sg/89d547c7-5577-4c76-a9c6-dfa5da3f11f5/).

## Checks

Run `npm run gate -- --stage commit` for a quick check or `npm run gate -- --stage push` before sharing changes. Each stage includes the earlier checks. Run `npm run gate -- --list` to see what runs locally, in CI and before a release.

After a full Android run, `npm run check:dead-code` checks for unreachable app files, missing user flows and unobserved screens. Use `npm run check:dead-code:static` for the import check alone. The [UI testing guide](docs/README.build.md#finding-unused-ui-and-test-gaps) explains how to investigate gaps and combine scenarios.

The [keyboard tests](docs/README.build.md#terminal-keyboard-end-to-end-tests) check what reaches a real SSH server. The [Android journey recorder](docs/e2e-remote-host.md#record-the-user-journeys) produces the screenshots above from sample sessions.

## License

Saddle is derived from [Whip](https://github.com/kosumic/whip) and licensed under [AGPL-3.0-or-later](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies.
