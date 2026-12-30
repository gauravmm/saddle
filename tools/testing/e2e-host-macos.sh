#!/usr/bin/env bash
# Provision an Apple Silicon Mac as a headless Android emulator host.
# Run ON the Mac, or over ssh:
#   ssh HOST 'bash -s' < tools/testing/e2e-host-macos.sh            # install (default)
#   ssh HOST 'bash -s check' < tools/testing/e2e-host-macos.sh      # report, change nothing
#   ssh HOST 'bash -s remove' < tools/testing/e2e-host-macos.sh     # stop and delete
# Everything goes under $SADDLE_E2E_ROOT (default ~/saddle-e2e): no sudo, no
# Homebrew, no profile changes. Installing accepts the Android SDK licences.
# See docs/e2e-remote-host.md. Must run under macOS's bash 3.2.
set -euo pipefail

jdk_version='17.0.21.1+2'
jdk_url='https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jdk_aarch64_mac_hotspot_17.0.21.1_2.tar.gz'
jdk_sha256='2a88ccb044a8fb00957be93245da6357c11b55717511509d147cbcc5d93b2109'

# Command-line tools 24.0. Google publishes only a SHA-1 for this zip
# (5b48dd166df0f8c1fd468a2420f1b763df069a9c, in repository2-3.xml). The SHA-256
# was computed from a download that matched that SHA-1.
cmdline_tools_url='https://dl.google.com/android/repository/commandlinetools-mac_arm64-17093898_latest.zip'
cmdline_tools_sha256='ad8b5eb52d4c3138caa7cc23533d6ac2fb2768276c4c2ccf903965e89a39bb9a'

platform_tools_version='37.0.3'
emulator_version='37.3.10'
system_image='system-images/android-36/google_apis/arm64-v8a'
system_image_version='7'

lima_version='2.3.1'
lima_url='https://github.com/lima-vm/lima/releases/download/v2.3.1/lima-2.3.1-Darwin-arm64.tar.gz'
lima_sha256='79d2b6c357cfd1c4a93ead440d7f545c5b5e159d1c2090c4a2b418cfa4198bc1'

docker_version='29.10.2'
docker_url='https://download.docker.com/mac/static/stable/aarch64/docker-29.10.2.tgz'
docker_sha256='d014808f55a299eb8f61c8c13c47fc673bf8092a92ff87c48b33dc975fe895f6'

avd_name='saddle-e2e-api36'
vm_name='docker'
root="${SADDLE_E2E_ROOT:-$HOME/saddle-e2e}"

die() {
  echo "error: $*" >&2
  exit 1
}

# The path is written into env.sh and the VM config, and `remove` deletes it.
validate_root() {
  [[ "$root" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "SADDLE_E2E_ROOT must be a plain absolute path: $root"
  if [[ -d "$root" ]]; then
    root="$(cd "$root" && pwd -P)"
  fi
  [[ "$root" != / ]] || die 'SADDLE_E2E_ROOT must not be /'
  case "$(cd "$HOME" && pwd -P)/" in
    "$root"/*) die "SADDLE_E2E_ROOT must not contain the home directory: $root" ;;
  esac
}

# True when env.sh shows that this script (or the original setup) owns $root.
owns_root() {
  [[ -f "$root/env.sh" ]] && grep -qxF "export E2E_ROOT=\"$root\"" "$root/env.sh"
}

# fetch URL SHA256 FILE
fetch() {
  echo "Downloading $1"
  curl -fsSL --retry 3 --connect-timeout 15 --speed-limit 10000 --speed-time 30 -o "$3" "$1"
  echo "$2  $3" | shasum -a 256 -c -
}

revision() {
  sed -n 's/^Pkg\.Revision *= *//p' "$root/sdk/$1/source.properties" 2>/dev/null || true
}

write_env() {
  cat >"$root/env.sh" <<EOF
# Source this in each shell. It keeps all tool state, including HOME, in this directory.
export E2E_ROOT="$root"
export HOME="\$E2E_ROOT/home"
export JAVA_HOME="\$E2E_ROOT/jdk/Contents/Home"
export JDK_JAVA_OPTIONS="-Duser.home=\$HOME"
export ANDROID_HOME="\$E2E_ROOT/sdk"
export ANDROID_USER_HOME="\$E2E_ROOT/android-user"
export ANDROID_EMULATOR_HOME="\$ANDROID_USER_HOME"
export ANDROID_AVD_HOME="\$E2E_ROOT/avd"
export TMPDIR="\$E2E_ROOT/tmp/"
export LIMA_HOME="\$E2E_ROOT/lima"
export DOCKER_CONFIG="\$HOME/.docker"
export DOCKER_HOST="unix://\$LIMA_HOME/$vm_name/sock/docker.sock"
export PATH="\$E2E_ROOT/lima-dist/bin:\$E2E_ROOT/docker-cli:\$JAVA_HOME/bin:\$ANDROID_HOME/platform-tools:\$ANDROID_HOME/emulator:\$ANDROID_HOME/cmdline-tools/latest/bin:\$PATH"
EOF
}

write_vm_config() {
  cat >"$root/lima-docker.yaml" <<EOF
# Small Docker VM for the end-to-end test SSH server container.
minimumLimaVersion: 2.0.0
vmType: vz
arch: aarch64
cpus: 2
memory: 2GiB
disk: 12GiB
images:
- location: "https://cloud-images.ubuntu.com/minimal/releases/resolute/release-20261206/ubuntu-26.04-minimal-cloudimg-arm64.img"
  arch: aarch64
  digest: "sha256:2ad6ef5430ff0cd53fbd490e56e83294587412c9caae3310095b3a37fe7736c2"
# From Lima's own Ubuntu 26.04 template: avoids a 120 s network wait at boot.
param:
  internal_netplanOptional: "true"
# The only host directory visible in the VM; bind mounts for containers go here.
mounts:
- location: "$root/shared"
  writable: true
containerd:
  system: false
  user: false
provision:
- mode: system
  script: |
    #!/bin/bash
    set -eux -o pipefail
    command -v dockerd >/dev/null 2>&1 && exit 0
    export DEBIAN_FRONTEND=noninteractive
    apt-get update
    apt-get install -y --no-install-recommends docker.io
    mkdir -p /etc/systemd/system/docker.socket.d
    printf '[Socket]\nSocketUser=%s\n' "{{.User}}" > /etc/systemd/system/docker.socket.d/override.conf
    systemctl daemon-reload
    systemctl stop docker.service docker.socket
    systemctl start docker.socket docker.service
probes:
- script: |
    #!/bin/bash
    timeout 120s bash -c "until test -S /run/docker.sock && pgrep dockerd; do sleep 2; done"
  hint: See /var/log/cloud-init-output.log in the guest
portForwards:
- guestSocket: "/run/docker.sock"
  hostSocket: "{{.Dir}}/sock/docker.sock"
# Only TCP is needed; keep guest mDNS/NTP sockets off the Mac.
- guestIP: "0.0.0.0"
  proto: udp
  ignore: true
- guestIP: "127.0.0.1"
  proto: udp
  ignore: true
EOF
}

install_jdk() {
  [[ ! -d "$root/jdk" ]] || return 0
  fetch "$jdk_url" "$jdk_sha256" "$root/dl/jdk.tgz"
  mkdir "$root/dl/jdk"
  tar -xzf "$root/dl/jdk.tgz" -C "$root/dl/jdk" --strip-components 1
  mv "$root/dl/jdk" "$root/jdk"
}

install_cmdline_tools() {
  [[ ! -d "$root/sdk/cmdline-tools/latest" ]] || return 0
  fetch "$cmdline_tools_url" "$cmdline_tools_sha256" "$root/dl/cmdline-tools.zip"
  mkdir "$root/dl/unzipped"
  ditto -x -k "$root/dl/cmdline-tools.zip" "$root/dl/unzipped"
  mkdir -p "$root/sdk/cmdline-tools"
  mv "$root/dl/unzipped/cmdline-tools" "$root/sdk/cmdline-tools/latest"
}

sdk_packages_match() {
  [[ "$(revision platform-tools)" == "$platform_tools_version" &&
    "$(revision emulator)" == "$emulator_version" &&
    "$(revision "$system_image")" == "$system_image_version" ]]
}

# sdkmanager is a deprecated wrapper around `android` that cannot pass
# --no-metrics, so call `android` directly. It checks its own downloads.
install_sdk_packages() {
  ! sdk_packages_match || return 0
  "$ANDROID_HOME/cmdline-tools/latest/bin/android" --no-metrics --sdk="$ANDROID_HOME" sdk install \
    "platform-tools@$platform_tools_version" \
    "emulator@$emulator_version" \
    "$system_image@$system_image_version.0.0"
  sdk_packages_match || die 'the installed Android packages do not match the pinned versions'
}

create_avd() {
  local config="$ANDROID_AVD_HOME/$avd_name.avd/config.ini"
  [[ ! -f "$ANDROID_AVD_HOME/$avd_name.ini" ]] || return 0
  avdmanager create avd -n "$avd_name" -d medium_phone -k "${system_image//\//;}" <<<'no'
  # hw.keyboard=no makes Android show its on-screen keyboard.
  sed -E '/^(hw\.keyboard|disk\.dataPartition\.size) *=/d' "$config" >"$root/tmp/config.ini"
  printf '%s\n' 'hw.keyboard=no' 'disk.dataPartition.size=6G' >>"$root/tmp/config.ini"
  mv "$root/tmp/config.ini" "$config"
}

install_containers() {
  if [[ ! -d "$root/lima-dist" ]]; then
    fetch "$lima_url" "$lima_sha256" "$root/dl/lima.tgz"
    mkdir "$root/dl/lima"
    tar -xzf "$root/dl/lima.tgz" -C "$root/dl/lima"
    mv "$root/dl/lima" "$root/lima-dist"
  fi
  if [[ ! -d "$root/docker-cli" ]]; then
    fetch "$docker_url" "$docker_sha256" "$root/dl/docker.tgz"
    mkdir "$root/dl/docker"
    tar -xzf "$root/dl/docker.tgz" -C "$root/dl/docker" --strip-components 1
    mv "$root/dl/docker" "$root/docker-cli"
  fi
  [[ ! -f "$LIMA_HOME/$vm_name/lima.yaml" ]] || return 0
  write_vm_config
  limactl validate "$root/lima-docker.yaml"
  if ! limactl start --tty=false --name "$vm_name" "$root/lima-docker.yaml" ||
    ! docker version --format 'Docker server {{.Server.Version}} {{.Server.Arch}}'; then
    limactl stop "$vm_name" || true
    die "the $vm_name VM did not start correctly; logs are in $LIMA_HOME/$vm_name"
  fi
  limactl stop "$vm_name"
}

install_all() {
  [[ "$(uname -s) $(uname -m)" == 'Darwin arm64' ]] || die 'this needs an Apple Silicon Mac'
  # `remove` deletes the whole directory, so never adopt one with other contents.
  if [[ -d "$root" && -n "$(ls -A "$root")" ]] && ! owns_root; then
    die "$root exists and was not created by this script"
  fi
  mkdir -p "$root"
  root="$(cd "$root" && pwd -P)"
  write_env
  rm -rf "$root/dl"
  mkdir -p "$root"/{dl,sdk,avd,home,android-user,tmp,logs,lima,shared}
  # shellcheck source=/dev/null
  . "$root/env.sh"
  install_jdk
  install_cmdline_tools
  install_sdk_packages
  create_avd
  install_containers
  rm -rf "$root/dl"
  check_all
}

# report NAME EXPECTED ACTUAL
report() {
  if [[ -z "$3" ]]; then
    echo "MISSING  $1 (expected $2)"
    failed=1
  elif [[ "$3" != *"$2"* ]]; then
    echo "DIFFERS  $1: $3 (expected $2)"
    failed=1
  else
    echo "ok       $1: $3"
  fi
}

# present PATH: prints "present" if it exists
present() {
  if [[ -e "$1" ]]; then echo present; fi
}

check_all() {
  failed=0
  owns_root || die "no install found in $root"
  # shellcheck source=/dev/null
  . "$root/env.sh"
  echo "Root: $root ($(du -sh "$root" | cut -f1))"
  report JDK "$jdk_version" "$("$JAVA_HOME/bin/java" -version 2>&1 | sed -n 's/.*Runtime Environment //p' || true)"
  report 'command-line tools' present "$(present "$ANDROID_HOME/cmdline-tools/latest/bin/android")"
  report platform-tools "$platform_tools_version" "$(revision platform-tools)"
  report emulator "$emulator_version" "$(revision emulator)"
  report 'system image' "$system_image_version" "$(revision "$system_image")"
  report "AVD $avd_name" present "$(present "$ANDROID_AVD_HOME/$avd_name.ini")"
  report Lima "$lima_version" "$("$root/lima-dist/bin/limactl" --version 2>/dev/null || true)"
  report 'docker CLI' "$docker_version" "$("$root/docker-cli/docker" --version 2>/dev/null || true)"
  report "VM $vm_name" present "$(present "$LIMA_HOME/$vm_name/lima.yaml")"
  return "$failed"
}

# PIDs of processes running from $root. adb's server does not show its path in
# ps, so find it by its open executable; an adb from elsewhere is left alone.
own_pids() {
  {
    ps -axo pid=,command= | awk -v emulator="$root/sdk/emulator/" -v lima="$root/lima-dist/" '
      { pid = $1; sub(/^ *[0-9]+ +/, "") }
      index($0, emulator) == 1 || index($0, lima) == 1 { print pid }'
    if [[ -e "$root/sdk/platform-tools/adb" ]]; then
      lsof -t "$root/sdk/platform-tools/adb" 2>/dev/null || true
    fi
  } | sort -u
}

signal_own() {
  local pid
  for pid in $(own_pids); do
    kill "-$1" "$pid" 2>/dev/null || true
  done
}

remove_all() {
  if [[ ! -e "$root" ]]; then
    echo "Nothing to remove: $root does not exist"
    return 0
  fi
  owns_root || die "refusing to delete $root: it was not created by this script"
  echo "Will stop everything running from, and delete, $root:"
  du -sh "$root"
  ls -A "$root"
  # In a subshell so that HOME and PATH do not keep pointing into $root.
  if [[ -x "$root/lima-dist/bin/limactl" && -f "$root/lima/$vm_name/lima.yaml" ]]; then
    # shellcheck source=/dev/null
    (. "$root/env.sh" && limactl stop "$vm_name") || echo "note: limactl stop failed; the VM may already be stopped"
  fi
  signal_own TERM
  for _ in $(seq 1 30); do
    [[ -n "$(own_pids)" ]] || break
    sleep 1
  done
  signal_own KILL
  sleep 1
  [[ -z "$(own_pids)" ]] || die "processes are still running from $root; nothing was deleted"
  cd /
  rm -rf "$root"
  echo "Deleted $root"
  echo "The emulator may have left crash-handler files in /tmp/android-$(id -un); other emulators use that directory too."
}

main() {
  validate_root
  case "${1:-install}" in
    install) install_all ;;
    check) check_all ;;
    remove) remove_all ;;
    *) die "unknown command: $1 (use install, check or remove)" ;;
  esac
}

# With `bash -s` the script itself is stdin, so no command may read from it.
main "$@" </dev/null
