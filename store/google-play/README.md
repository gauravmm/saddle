# Google Play listing

The English (US) listing lives in `en-US/`. [screenshots.json](screenshots.json) selects Android captures in display order and supplies captions and image descriptions. [landscape.svg](landscape.svg) provides the background. Sharp uses Saddle’s logo, Inter and JetBrains Mono from the app.

## Capture and review

Use a [configured Android emulator host](../../docs/e2e-remote-host.md#record-the-user-journeys) and the current Play build’s verified `universal.apk`. The capture command records the Android journeys. The reviewer walkthrough records Git and SFTP against a disposable sample repository. Run both commands from the repository root.

```bash
source tools/builds/play-config.sh
export SADDLE_E2E_HOST=HOST
npm run store:capture
npm run store:videos -- --release-apk "$release/universal.apk"
node tools/marketing/google-play.ts --hashes
```

Review the selected PNGs under `artifacts/journeys/` and `artifacts/journeys-play-{square,wide,cover,live}/`. Check each screen against its caption and description. Confirm sample data, a settled layout, a clean status bar and the absence of real accounts, host details or notifications. Update `store/google-play/reviewed.json` with the printed SHA-256 values only for frames you have inspected. This review is separate from the app’s journey baselines.

## Generate and verify

```bash
node tools/marketing/google-play.test.ts
npm run store:generate
npm run store:validate
```

Open `artifacts/google-play/<version>-<code>/marketing/index.html` to review the listing and download individual assets. Keep this directory separate from release binaries, credentials and reviewer instructions. Validation regenerates the files in memory and checks every byte and filename, including the offline gallery. It rejects stale recording metadata, incorrect Android controls, unreviewed screenshots and invalid dimensions.

The phone artwork places a full 1080 × 2400 capture on a 1080 × 1920 canvas without stretching or cropping. Foldable images retain their native dimensions. Check [Play’s preview asset requirements](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en) before changing formats.

The generated `release-notes.txt` includes the language tags for the [Play Console release editor](https://support.google.com/googleplay/android-developer/answer/9859348?hl=en). Keep the [listing fields](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en) and [metadata policy](https://support.google.com/googleplay/android-developer/answer/9898842?hl=en) in mind when editing the copy.
