#!/bin/sh
# Run once inside the networkless container. The input comes from the local
# launcher, before the first connection. No password is placed in the image.
set -eu
umask 077
mkdir /run/private
mkdir -m 0755 /run/sshd
IFS= read -r password
hash=$(printf '%s\n' "$password" | openssl passwd -6 -stdin)
unset password
printf 'saddle:%s:%s:0:99999:7:::\n' "$hash" "$(($(date +%s) / 86400))" > /run/private/shadow
cat > /run/private/host
/usr/sbin/sshd -t -f /etc/ssh/reviewer.conf
