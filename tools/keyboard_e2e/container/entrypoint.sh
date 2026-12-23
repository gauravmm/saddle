#!/bin/sh
# SADDLE_E2E_PASSWORD is random per run. Host keys are generated here, so they die with the container.
set -eu
printf 'saddle:%s\n' "${SADDLE_E2E_PASSWORD:?}" | chpasswd
unset SADDLE_E2E_PASSWORD
ssh-keygen -q -t ed25519 -N '' -f /etc/ssh/ssh_host_ed25519_key
mkdir -p /home/saddle/.config/herdr-core "/home/saddle/test projects/docs"
ln -s /usr/local/bin/recorder /usr/local/bin/pi
printf 'shell = ["/usr/local/bin/recorder"]\n' > /home/saddle/.config/herdr-core/config.toml
chown -R saddle /home/saddle/.config
exec /usr/sbin/sshd -D -e -p 2222 \
  -o PermitRootLogin=no -o AllowUsers=saddle -o PasswordAuthentication=yes -o UsePAM=no \
  -o HostKey=/etc/ssh/ssh_host_ed25519_key -o MaxStartups=50 -o MaxSessions=50
