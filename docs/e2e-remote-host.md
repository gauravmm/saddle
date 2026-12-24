# Remote Android emulator host (macOS)

An Apple Silicon Mac can run the Android emulator and a small Linux container for end-to-end tests, driven over SSH from another machine. The Mac only runs things; the app is built elsewhere. `tools/testing/e2e-host-macos.sh` recreates the setup.

The setup was built and measured by hand on 2026-12-22. The same day the script was tested on that Mac in a second directory: install (under 2 minutes), one emulator boot, a container reached from the emulator, and remove.

## Requirements

- Apple Silicon. Tested on an M5 Max with 128 GB of memory and macOS 27.3.
- About 6 GB of free memory for the emulator, plus up to 2 GB for the container VM.
- 11 GB of disk after installation. The emulator's data partition can grow to 6 GB and the VM disk to 12 GB.
- SSH access. No administrator rights, Homebrew or desktop session are needed.

## Provision, check, remove

From the repository root, with `HOST` as the Mac's SSH name:

```bash
ssh HOST 'bash -s' < tools/testing/e2e-host-macos.sh
ssh HOST 'bash -s check' < tools/testing/e2e-host-macos.sh
ssh HOST 'bash -s remove' < tools/testing/e2e-host-macos.sh
```

Everything goes in `~/saddle-e2e` on the Mac. To use another directory, set `SADDLE_E2E_ROOT` in the remote command: `ssh HOST 'SADDLE_E2E_ROOT=/path bash -s'`. Installing accepts the Android SDK licences.

| Path                              | Contents                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| `env.sh`                          | Environment for all the tools; source it first in every shell                            |
| `jdk`, `sdk`                      | Temurin JDK 17; Android command-line tools, platform-tools, emulator, API 36 arm64 image |
| `avd`, `android-user`             | The `saddle-e2e-api36` AVD; adb key and Android tool state                               |
| `lima-dist`, `docker-cli`, `lima` | Lima, the docker client, and the VM named `docker`                                       |
| `shared`                          | The only directory containers can bind-mount                                             |
| `home`, `tmp`, `logs`             | Redirected `HOME` and `TMPDIR`; emulator logs                                            |

`install` skips pieces that are already present, so after changing a pinned version, run `remove` and then `install`. Google's package list may stop offering an older pinned version; the install then fails and the pin in the script needs updating.

## Run the emulator

On the Mac:

```bash
. ~/saddle-e2e/env.sh
nohup emulator -avd saddle-e2e-api36 -no-window -no-audio -no-boot-anim \
  -no-snapshot -no-metrics -accel on -cores 4 -memory 3072 -port 5580 \
  -camera-back none -camera-front none -gpu host \
  > "$E2E_ROOT/logs/emulator.log" 2>&1 < /dev/null &
adb -s emulator-5580 shell getprop sys.boot_completed
```

The last command prints `1` once Android has booted.

- `-no-window` runs without a desktop session. `-gpu host` still renders on the Mac's GPU in this mode.
- `-no-snapshot` makes every start a cold boot and saves no state on exit. Installed apps and data still persist; add `-wipe-data` for a clean device.
- `-accel on` fails instead of falling back to slow emulation if the Hypervisor framework is unavailable.
- `-port 5580` fixes the serial as `emulator-5580`, with adb on port 5581.
- `-no-metrics` turns off usage reporting.

The AVD has `hw.keyboard=no`, so Android shows its on-screen keyboard when a text field is focused.

To stop it:

```bash
adb -s emulator-5580 emu kill
adb kill-server
```

In a script sent through `ssh HOST 'bash -s'`, give each `adb shell` command `< /dev/null`. Otherwise it reads the rest of the script as its input.

## Run a container

```bash
. ~/saddle-e2e/env.sh
limactl start --tty=false docker
docker run -d --name NAME -p 127.0.0.1:2222:2222 IMAGE
```

The emulator reaches this container at `10.0.2.2:2222`: `10.0.2.2` is the Mac's loopback as seen from Android, and Lima forwards the published port there. The port is not reachable from the LAN. This was checked by reading the SSH banner of `linuxserver/openssh-server` from `adb shell`.

Bind mounts work only from `~/saddle-e2e/shared`, because the VM sees no other directory on the Mac. A test script that mounts files from `mktemp -d` needs `TMPDIR="$E2E_ROOT/shared"`.

To stop it:

```bash
docker rm -f NAME
limactl stop docker
```

## Record the user journeys

From the repository root on the build machine, rebuild the fixture app and re-record every flow:

```bash
tools/builds/build-android-journeys.sh && SADDLE_E2E_HOST=HOST python3 tools/testing/record-android-journeys.py
```

The recorder writes a local diagnostic report to `artifacts/journeys/index.html`. Build and check the [Storybook gallery](README.build.md#storybook) with the captured frames. Add `--flow terminal` (repeatable) to re-record only some flows and keep the other frames.

- Recording all Android flows takes about 3 minutes, including booting and stopping the emulator.
- A rebuild after a change to JavaScript or the recorder takes about 1 minute, because Gradle reuses the native build. A JavaScript change needs no other route; a first build, or one after native changes, takes much longer.
- For changes confined to the journey declarations, run `python3 tools/testing/export-journeys.py` and record again. You can reuse the current app binaries.

Recording uses `~/saddle-e2e/journeys` on the Mac, with its own AVD, console port 5600 and adb server on port 5137, so it can run alongside the keyboard tests.

### Compare with the accepted frames

After a UI change, record with `--compare`:

```bash
tools/builds/build-android-journeys.sh
SADDLE_E2E_HOST=HOST python3 tools/testing/record-android-journeys.py --compare
SADDLE_E2E_HOST=HOST python3 tools/testing/record-android-journeys.py --android-unfolded --compare
```

The two captures share an emulator slot, so run them in sequence. Inspect the regular and unfolded reports in `artifacts/journeys-diff/index.html` and `artifacts/journeys-android-unfolded-diff/index.html`. A new display has no baseline yet. Review its full report in `artifacts/journeys-android-unfolded/index.html`. Each comparison reports changed, new and deleted frames. Correct unexpected differences and record again. Accept only the displays you have reviewed.

```bash
python3 tools/testing/record-android-journeys.py --accept
python3 tools/testing/record-android-journeys.py --android-unfolded --accept
```

- The comparison has no tolerance: two recordings of the same build give identical frames. For that, the recorder takes the emulator offline, turns animations off, and fixes the clock, date, status bar and system colours; it does not restore them. It also waits for each screen to stop moving. New content that keeps moving or shows the time needs the same care.
- To compare again without recording, use `--report-only --compare`.
- The regular and unfolded baselines live in the shared Git directory under `saddle-journeys/baseline` and `saddle-journeys/baseline-android-unfolded`, so all worktrees use the same one and nothing is committed. A branch without an accepted change therefore shows that change as a difference.
- `--accept` refuses frames that were not recorded from the current UI source. A build notes the source it used, so build and record again after any edit.
- A passing comparison or an accept writes `reviewed.json` in that display’s capture directory. The `ui-journeys` push check needs both marks when the pushed commits change the UI. `tools/governance/check-ui-journeys.cjs` lists the files that count.

## Drive it from another machine

Forward the Mac's adb server to a spare local port:

```bash
ssh -fN -L 127.0.0.1:15037:127.0.0.1:5037 HOST
adb -P 15037 -s emulator-5580 shell true
```

The adb server must already be running on the Mac; any `adb` command there starts it. Keep platform-tools at the same version on both machines (37.0.3 was tested). On a mismatch, the client may try to restart the server, which does not work through the tunnel.

Forwarding port 5581 and running `adb connect` is faster per command, but adds the emulator to a local adb server that may also hold other emulators and phones. A command without the right `-s` can then reach the wrong device.

For long sequences, run a script on the Mac over one SSH connection.

## Measurements

Taken on 2026-12-22 on the M5 Max, with `-gpu host` and the launch line above. The comparison is the x86_64 Linux host, where the emulator runs under nested virtualization.

| Measurement                                   | Mac            | x86_64 host           |
| --------------------------------------------- | -------------- | --------------------- |
| First boot, new data partition                | 20.1 s         |                       |
| Later cold boot                               | 10.4 s         | 37 s                  |
| Emulator resident memory, 60 s after boot     | 5.6 GB         | 4.4 GB                |
| Emulator CPU, 60 s after boot                 | 0.26 core      | 1.3–2 cores when idle |
| Emulator CPU, about 3.5 minutes after boot    | 0.08 core      |                       |
| Settings cold start (`am start -W`), two runs | 163 and 149 ms | 2.3–3.8 s             |
| `uiautomator dump`                            | 2.0–2.1 s      | about 5 s             |
| Container VM, first creation                  | 49 s           |                       |
| Container VM, restart                         | 3.3 s          |                       |

Median time for `adb shell true` from the Linux machine, 10 runs each:

| Method                                     | Median |
| ------------------------------------------ | ------ |
| New SSH connection per command             | 300 ms |
| Shared SSH connection (`ControlMaster`)    | 62 ms  |
| Forwarded adb server                       | 110 ms |
| Forwarded emulator port with `adb connect` | 49 ms  |

## Known caveats

- The emulator warns that API 36 requires GLES 3.1, while `-gpu host` provides 3.0 on macOS, where host OpenGL is deprecated. Settings and the journey fixture app rendered correctly. If something renders wrongly, try `-gpu swiftshader_indirect`, which is untested here.
- The first boot stays busy after `sys.boot_completed`: it was still using 2–3 cores about 20 seconds later. Wait, or boot once beforehand, before timing anything.
- The emulator writes crash-handler files to `/tmp/android-$USER`, outside the install directory. `remove` leaves them.
- `sdkmanager` calls Google's `android` tool, which reports usage by default. Call `android --no-metrics` directly instead.
- The `android` tool downloads its own current version on first use, so that one piece is not pinned.
