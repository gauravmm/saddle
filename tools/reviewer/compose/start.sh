#!/bin/sh
set -eu
mkdir -m 0755 /run/sshd
ln -s /credentials /run/private
test -s /etc/shadow
/usr/sbin/sshd -t -f /etc/ssh/reviewer.conf
HOME=/home/saddle setpriv --reuid=saddle --regid=saddle --init-groups sh seed.sh
exec python3 -I -B serve.py shell
