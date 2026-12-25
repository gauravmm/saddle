# Run a shared Saddle review host

All logins share the `saddle` account, files and Herdr Core terminals. Use an isolated service and a unique review password. Keep real data and personal credentials out of the workspace. Restart the shell between reviewers.

## Build and start

Run on the deployment host from the repository root with Docker Compose v2 or later. The first build downloads dependencies. The two review images build offline.

```sh
docker build -t saddle-keyboard-e2e:local tools/testing/keyboard_e2e/container
docker build --network=none --pull=false -t saddle-review:local tools/reviewer
cd tools/reviewer/compose
docker compose build shell
```

Provide a strong, single-line password on standard input from a private file outside the checkout. The setup service stores its hash and the Ed25519 host key in a root-only volume. Its standard output contains only the public key.

```sh
docker compose run --rm -T setup < /private/path/to/password > host.pub
ssh-keygen -lf host.pub
docker compose up -d shell relay
```

To keep the password file on your workstation, run setup over SSH instead. Adjust the checkout path as needed.

```sh
ssh cherusci 'cd ~/services/saddle-review && docker compose run --rm -T setup > host.pub && ssh-keygen -lf host.pub && docker compose up -d shell relay' < /private/path/to/password
```

## Verify and reset

On the deployment host, compare the SSH prompt with the fingerprint from setup before accepting the key.

```sh
ssh -p 19222 saddle@127.0.0.1 'hc get demo && git -C project diff'
sftp -P 19222 saddle@127.0.0.1
```

Expect a live terminal named `demo`, one added line in `project/tasks.csv` and a 2 MiB `sample.bin` in the home directory. The shell has only loopback networking. A separate relay accepts up to eight active connections on the Compose network and reaches SSH through a Unix socket. The host publishes only `127.0.0.1:19222`.

- `docker compose restart shell` ends all sessions and resets the workspace. The password and host key persist.
- To rotate the password, repeat setup with the new file and restart the shell to end existing sessions.
- `docker compose down` stops both services. Adding `--volumes` also destroys the credentials and changes the fingerprint on the next setup.

## Optional Cloudflare Tunnel

Use the override only on the deployment host. Configure the tunnel origin as `ssh://relay:2222`. Place the token in a private file named `tunnel-token` beside the override, owned by the deployment user with mode `0600`. Only the tunnel service mounts it.

```sh
export TUNNEL_UID="$(id -u)" TUNNEL_GID="$(id -g)"
docker compose -f compose.yaml -f cloudflare.yaml up -d
```

Use the same two Compose files and exported IDs when stopping the tunnel.

On Cherusci the service directory is `~/services/saddle-review/`. The local `.env` selects both Compose files and sets the tunnel user and group. The base and fixture build contexts are `base/` and `fixture/`. Keep the deployment directory private and copy only tracked source files when updating it. Preserve the private password, connector token and environment settings.

To check the Cloudflare path from a second computer with cloudflared installed, start a local forward. Use the SSH and SFTP checks above against this local port. Compare the host fingerprint with the value on the service host before signing in.

```sh
cloudflared access tcp --hostname "$REVIEW_HOST" --url 127.0.0.1:19222
```

For the [Play app access check](../../../store/google-play/review/app-access.md), enter the public hostname in Saddle 1.0.0 build 2 or later and turn on **Advanced → Cloudflare Tunnel**. Keep SSH port 22. Verify the fingerprint before accepting. Saddle connects directly to the published SSH route over WSS. Interactive Cloudflare Access challenges are unsupported.
