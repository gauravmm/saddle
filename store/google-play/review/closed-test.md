# Saddle closed test

The personal Play account needs at least 12 testers opted into the closed track continuously for 14 days before applying for production access. Check [Google's current requirements](https://support.google.com/googleplay/android-developer/answer/14151465) and the Play Console dashboard. Recruit a few extra volunteers. Someone who joined the internal track must [leave it before joining the closed test](https://support.google.com/googleplay/android-developer/answer/9845334).

## Invitation draft

I'm testing Saddle, an Android SSH client for keeping track of coding agents and working with remote terminals. Would you like to try it for two weeks?

You'll need an Android phone or foldable and an SSH server you can safely experiment on. Saddle works with Herdr Core and the Herdr app. If you already use Herdr on your desktop, try opening the same session on your phone. An ordinary SSH shell also works. Please use a test project without production data or sensitive files.

Join using the closed-test opt-in link and install Saddle from Google Play. Please stay opted in for at least 14 continuous days and try it on several days. You can leave whenever you want.

Send feedback to <app@gauravmanek.com>. Include your device model, Android version, what you tried, what you expected and what happened. Please remove addresses, terminal output, private files, keys and passwords before sharing any screenshots.

## Test plan

| Session       | Try                                                                   | Check                                                                           |
| ------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Set up        | Add a test SSH host and compare the fingerprint with the server.      | Authentication succeeds. An unexpected fingerprint is never accepted silently.  |
| Type          | Recall a long command, delete it, compose and send a multiline draft. | The terminal receives exactly the text you intended.                            |
| Files         | Inspect a diff, download a large file, switch apps and cancel it.     | Progress is visible and cancellation stops the transfer.                        |
| Monitoring    | With Herdr, enable notifications and start background monitoring.     | Alerts arrive for other sessions. Dismissing the status card pauses monitoring. |
| Recovery      | Disconnect Wi-Fi and reconnect with an unsent draft.                  | The draft remains available and previously sent commands are not replayed.      |
| Large screens | Rotate or unfold the phone. Hide and reveal Spaces.                   | The selected pane and draft survive the layout change.                          |
| Finish        | Stop monitoring, remove the host and clear any downloaded files.      | No further session notifications appear.                                        |

## Production access evidence

Keep tester addresses in Play Console. Record anonymized feedback privately for each build, including device class, tested flows, reproducible issues, changes and retest results. When the dashboard confirms eligibility, summarize the actual recruitment method, use, feedback, intended audience, product value and readiness. Do not count emulator runs as opted-in testers.
