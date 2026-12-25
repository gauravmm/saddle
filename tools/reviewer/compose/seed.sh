#!/bin/sh
set -eu
cd "$HOME"
git init -q -b main project
cd project
git config user.name 'Saddle Reviewer'
git config user.email 'reviewer@example.invalid'
printf '# Sample project\n\nThis is an offline, disposable Saddle workspace.\n' > README.md
printf 'task,status\nWelcome,ready\n' > tasks.csv
git add README.md tasks.csv
git commit -qm 'Start sample project'
printf 'Review changes,in progress\n' >> tasks.csv
truncate -s 2M "$HOME/sample.bin"
hc run --bg --name demo --cwd "$PWD" bash -i
hc get demo >/dev/null
