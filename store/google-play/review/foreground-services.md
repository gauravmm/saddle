# Foreground service declarations

Use the two private video links in Play Console under App content. Never link the AAB, signing material or reviewer credentials from the listing. Regenerate both recordings from the release APK with the [release guide](../../../docs/README.release.md).

## Special use — monitoring remote development sessions

A user who has opened an SSH session enables agent notifications and chooses **Start background monitoring** in Settings → Notifications. Saddle maintains requested SSH connections so it can report when a remote coding agent needs input or finishes. The user can leave the app and see the connection count and blocked work in the ongoing notification. They can stop monitoring from Settings or dismiss the notification to pause it.

Interrupting this service stops live session monitoring and delays requests for human input. A periodic background job cannot keep an interactive SSH channel open or provide timely alerts. The remote task can keep running independently. This does not upload or synchronize a dataset. The service is limited to the monitoring the user requested.

Use the recording named `ssh-monitoring.mp4`. Confirm the demonstration matches this version before submitting it for special-use review.

## Data sync — active SFTP download

The user selects a remote file, initiates a download and chooses an Android destination. Saddle transfers it over SSH. The ongoing download notification provides progress and a cancellation action while the user switches to another app. Execution ends on completion, cancellation or failure.

Interrupting this service can leave a partially transferred file and require a retry. The user expects the selected transfer to continue when switching apps. It is independent of background session monitoring.

Use the recording named `sftp-download.mp4`. These recordings demonstrate app behavior for the review team. A promotional YouTube video is optional and separate.
