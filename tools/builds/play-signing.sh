#!/usr/bin/env bash
# Gewisse (WSL). The PKCS#12 password is sealed to the Windows user by DPAPI.
# Only the JDK signing process receives the unlocked password. Never run with tracing.
set +x
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
dir="$HOME/.config/saddle/play"
pin=store/google-play/upload-cert.sha256
# Shells without the Windows PATH still need PowerShell for DPAPI.
PATH="$PATH:/mnt/c/Windows/System32/WindowsPowerShell/v1.0"
powershell=(powershell.exe -NoProfile -NonInteractive -Command)
case "${1:-}" in
  init)
    if [[ -e "$pin" || -e "$dir" ]]; then
      echo 'An upload identity already exists. Do not replace it.' >&2
      exit 1
    fi
    mkdir -p "$(dirname "$dir")"
    mkdir "$dir"
    password="$(openssl rand -hex 32)"
    printf '%s\n' "$password" | "${powershell[@]}" '
      $ErrorActionPreference="Stop"
      $secret = ConvertTo-SecureString ([Console]::ReadLine()) -AsPlainText -Force
      ConvertFrom-SecureString $secret
    ' | tr -d '\r' > "$dir/password.dpapi"
    test -s "$dir/password.dpapi"
    ;;
  sign)
    [[ $# == 3 && -f "$2" && -f "$pin" ]] || exit 2
    ;;
  *) echo 'Usage: play-signing.sh init | sign unsigned.aab signed.aab' >&2; exit 2 ;;
esac
unlocked=$("${powershell[@]}" '
  $ErrorActionPreference="Stop"
  $secret = ConvertTo-SecureString ([Console]::ReadLine())
  [Console]::Write((New-Object System.Net.NetworkCredential("",$secret)).Password)
' < "$dir/password.dpapi")
[[ "$unlocked" =~ ^[a-f0-9]{64}$ ]] || exit 1
if [[ "$1" == init ]]; then
  [[ "$password" == "$unlocked" ]] || exit 1
  SADDLE_PASS="$unlocked" keytool -genkeypair -alias upload -keystore "$dir/upload.p12" \
    -storepass:env SADDLE_PASS -keyalg RSA -keysize 4096 -validity 10000 -storetype PKCS12 \
    -dname "CN=Saddle Android Upload, O=Gaurav Manek"
  SADDLE_PASS="$unlocked" keytool -exportcert -rfc -keystore "$dir/upload.p12" -alias upload \
    -storepass:env SADDLE_PASS -file "$dir/upload.pem"
  openssl x509 -in "$dir/upload.pem" -outform der | sha256sum | cut -d' ' -f1 > "$pin"
  chmod 644 "$pin"
  # Keep a second encrypted keystore outside the working key directory.
  mkdir -p "$HOME/.local/share/saddle-backup"
  cp -n "$dir/upload.p12" "$HOME/.local/share/saddle-backup/upload.p12"
  cmp "$dir/upload.p12" "$HOME/.local/share/saddle-backup/upload.p12"
else
  SADDLE_PASS="$unlocked" jarsigner -keystore "$dir/upload.p12" -storepass:env SADDLE_PASS \
    -signedjar "$3" "$2" upload
fi
