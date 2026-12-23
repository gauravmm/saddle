# Saddle

<p align="center">
  <img src="docs/assets/saddle-logo.svg" alt="Saddle logo" width="104" height="104" />
</p>

Saddle is an SSH client for Android and Android XR. Open a shell on a remote machine, or connect to Herdr to see which coding agents need your attention across all your projects.

<p align="center">
  <img src="docs/assets/screenshots/herd.png" width="19%" alt="Herd groups running and blocked tasks by machine and directory" />
  <img src="docs/assets/screenshots/terminal.png" width="23%" alt="Remote shell above the full-width command composer and terminal controls" />
  <img src="docs/assets/screenshots/chat.png" width="23%" alt="Agent conversation with a tool call and a Markdown attachment" />
  <img src="docs/assets/screenshots/glasses.png" width="23%" alt="Glasses preview with controls for the resting angle and pan sensitivity" />
</p>

## Pick up a session

Open **Settings → Add host** and enter the SSH address, username and password or private key. Check the host fingerprint on first connection. For machines behind a bastion, set up a jump host.

Open a regular SSH shell, or use **Herd** to browse running Herdr sessions. The feed groups windows by machine and directory. Tap **Needs you** to find blocked work, or search by project path or task name.

Connected machines show a latency graph. When a machine disconnects, its header changes color and shows when Saddle last heard from it. With Herdr Core, a completed session stays **Done** until you view its terminal or chat. It then becomes **Idle**. Dismissing a completion alert leaves the result unread.

Tap **+** beside a host to run a command or open a shell. Tap the space name to change the destination or create a space. Hold a space name to rename or close it. Returning to Herd keeps every host in view.

Codex tabs keep a steady name while the agent works. Herd shows the reported activity below the name. In chat, a single line shows the current tool, progress, or question. Tap that line while reading earlier messages to jump to the latest output.

## Work from the terminal or chat

- **Type directly** for commands, tab completion and interactive programs. Keystrokes go straight to the terminal. Hold Backspace on the key row to delete through a command recalled from shell history.
- **Compose a draft** when you want to edit a longer command or prompt. The full-width editor keeps the draft local until you tap Send. Expand it for multiline messages.
- **Read agent conversations** with code, diffs, diagrams and tool results. Saddle supports Claude Code, Codex, OpenCode, Pi and Antigravity CLI. You can revisit cached transcripts offline.
- **Inspect the result** with the SFTP file browser, Git diff viewer and in-app browser. Open a link from terminal output or preview a service running on the remote machine through SSH.

## Use a second display

Show the active terminal or chat on a compatible external display and adjust its font size independently. With supported XREAL glasses, you can enable head tracking, set a comfortable resting angle and look up to read earlier output. The glasses screenshot above uses the built-in simulator.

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

## Checks

Run `npm run gate -- --stage commit` for a quick check or `npm run gate -- --stage push` before sharing changes. Each stage includes the earlier checks. Run `npm run gate -- --list` to see what runs locally, in CI and before a release.

After a full Android run, `npm run check:dead-code` checks for unreachable app files, missing user flows and unobserved screens. Use `npm run check:dead-code:static` for the import check alone. The [UI testing guide](docs/README.build.md#finding-unused-ui-and-test-gaps) explains how to investigate gaps and combine scenarios.

The [keyboard tests](docs/README.build.md#terminal-keyboard-end-to-end-tests) check what reaches a real SSH server. The [Android journey recorder](docs/e2e-remote-host.md#record-the-user-journeys) produces the screenshots above from sample sessions.

## License

Saddle is derived from [Whip](https://github.com/kosumic/whip) and licensed under [AGPL-3.0-or-later](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies.
