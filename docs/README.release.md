# Saddle on Google Play

Build Android releases on Gewisse. Use Fervir for disposable Android emulators. Keep the Play Console login, reviewer credentials, signing files, bundles, logs, source maps and test APKs out of public galleries.

## Application identity

Use `com.gauravmanek.saddle` for internal, closed, open and production Play releases. Promote the same tested bundle between tracks. The version name comes from the [root package](../package.json) and matches the [app package](../apps/saddle/package.json). Increase the integer `versionCode` in [Gradle](../apps/saddle/android/app/build.gradle) for each new upload. Code 1 starts version 1.0.0. Use a tag such as `saddle-v1.0.0-1` to distinguish Saddle from upstream history.

The debug, local preview, test and screenshot variants have suffixes `.debug`, `.preview`, `.e2e` and `.journeys`. They can coexist with Play. Existing installations of the earlier package keep their own app data. Add hosts afresh when switching. Use the Play test link on the Oppo to verify Play signing and updates. Never install the temporary smoke APK on a personal phone.

## Signing on Gewisse

Use Play App Signing with a Google-generated distribution key. The local upload key authenticates submissions. On Gewisse, the protected key directory is `~/.config/saddle/play/`. The encrypted PKCS#12 file uses a random password sealed by Windows DPAPI to the current Windows user. Only the signing process unlocks it. The public [certificate fingerprint](../store/google-play/upload-cert.sha256) is pinned separately. The [initialization helper](../tools/builds/play-signing.sh) refuses to replace an existing identity.

The second encrypted keystore in `~/.local/share/saddle-backup/` is a local copy. Losing the Windows profile can lose access to both copies. Keep a separate recovery copy in an approved password vault before machine replacement. If necessary, request an upload key reset in Play Console. Never replace the certificate pin to work around a verification failure.

## Build and verification

Start from the reviewed commit with the [Android prerequisites](README.build.md). Run inside Gewisse WSL with the Windows profile available. The first run downloads Google's pinned bundletool release and checks its digest.

```sh
npm ci
npm run build:android-play
npm run verify:android-play
SADDLE_E2E_HOST=fervir bash tools/testing/smoke-play.sh
```

The build uses R8 and resource shrinking. It signs outside Gradle and writes `dist/google-play/<version>-<code>/`. The verifier checks the signature on each payload entry, artifact checksums, bundle structure, package, version, release flags, foreground service types, unwanted permissions, R8 map and 16 KB compatibility. The temporary APK uses a disposable test certificate. The emulator smoke test checks the actual kernel page size and starts that APK.

Upload **only saddle.aab** in the App bundles field. Archive the mapping file, native symbols, manifest, source revision and checksums privately. Confirm that App Bundle Explorer has the deobfuscation file and debug symbols. Verify the package and device catalog before starting the internal test.

## Regenerating review materials

The [1.0.0 marketing gallery](https://artifacts.manek.sg/cd0144e7-a03c-40a3-a718-cb44ad1f3776/) includes the listing text, icon, feature graphic, seven phone screenshots and three foldable screenshots. The listing highlights how Saddle connects to the same sessions as the Herdr app through Herdr Core. See the [asset workflow](../store/google-play/README.md) for image review and validation.

Run one emulator capture at a time per suite. The live review job owns the keyboard emulator, starts with a fresh device and uses the disposable SSH fixture. The marketing capture uses a separate journey emulator. Run from a stable checkout.

```sh
source tools/builds/play-config.sh
export SADDLE_E2E_HOST=fervir
npm run store:capture
npm run store:videos -- --release-apk "$release/universal.apk"
node tools/marketing/google-play.ts --hashes
npm run store:generate
npm run store:validate
```

The listing goes to `marketing/listing/` and the recordings to `marketing/review-videos/`. Both are gitignored.

Inspect changed frames before replacing [approved image hashes](../store/google-play/reviewed.json). Only use the sample projects and clean emulator status bars. Review both MP4s for legibility and absence of personal data. Publish `marketing/listing/` without the review recordings. Keep the [privacy policy](privacy/index.html) at its existing verified URL.

## Play Console sequence

1. Confirm personal developer verification, Android device verification, contact details, target countries, trader status, price and package registration. Create Saddle as an app. Review the permanent package name before the first upload.
2. Set up the internal test, enroll in Play App Signing and upload the verified bundle. Check the processed app signature, permissions, device compatibility, pre-launch report and clean install on a tester device.
3. Enter the listing and support email. Complete the [app content worksheet](../store/google-play/review/data-safety.md), [service declarations](../store/google-play/review/foreground-services.md), [reviewer access](../store/google-play/review/app-access.md) and content rating questionnaire. Review real SDK traffic before certifying data practices.
4. Create a closed track using the [tester invitation and test plan](../store/google-play/review/closed-test.md). Recruit more than 12 consenting testers to allow for dropouts. Each tester needs the opt-in link, feedback channel and instructions. Keep at least 12 opted in continuously for 14 days. Internal testers should opt out of internal testing before joining the closed track.
5. Record the devices, journeys tested, anonymized feedback, defects and follow-up changes. When eligible, apply for production access with the actual results. Google reviews the request. Promote the qualified build after approval and monitor Android vitals. Use staged rollouts for subsequent updates.

See [Play App Signing](https://developer.android.com/studio/publish/app-signing), [asset specifications](https://support.google.com/googleplay/android-developer/answer/9866151) and [personal account testing](https://support.google.com/googleplay/android-developer/answer/14151465).
