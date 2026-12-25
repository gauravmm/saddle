#!/bin/sh
# docker compose build shell
# docker compose run --rm -T setup < /private/path/to/password
# docker compose up -d shell relay
# Repeat setup and restart shell to rotate the password, keeping the host key.
set -eu
umask 077
cd /credentials
chmod 700 .
IFS= read -r password || test -n "$password"
test -n "$password"
if ! test -f host; then
    ssh-keygen -q -t ed25519 -C saddle-review -N '' -f host
fi
hash=$(printf '%s\n' "$password" | openssl passwd -6 -stdin)
unset password
test -n "$hash"
printf 'saddle:%s:%s:0:99999:7:::\n' "$hash" "$(($(date +%s) / 86400))" > shadow.new
mv shadow.new shadow
ssh-keygen -y -f host
