# Google Play app access

Use the [isolated Compose service](../../../tools/reviewer/compose/README.md) for persistent review access. The scripts below also support a local rehearsal. Both provide a shell, SFTP and a running Herdr Core session with dummy data. Only give Google a hostname and port after verifying them from the signed app on an outside network.

## Rehearse locally

Use a Linux machine with a local Docker Engine at `/var/run/docker.sock`, Python 3.12 or newer, OpenSSH clients and `sshpass`. From the repository root, build the [keyboard fixture](../../../tools/testing/keyboard_e2e/container/Dockerfile) once if its image is absent. That initial build downloads Debian packages and the pinned Herdr Core release.

```sh
docker build --tag saddle-keyboard-e2e:local tools/testing/keyboard_e2e/container
```

Run the [review launcher](../../../tools/reviewer/reviewer.py). The first command checks SSH host verification, password login, terminal access, isolation, the Herdr protocol and an SFTP upload and download. It removes the test container. The second starts a fresh instance and keeps it running.

```sh
python3 -I tools/reviewer/reviewer.py --check
python3 -I tools/reviewer/reviewer.py --port 2222
```

For a local Android emulator on the same machine, use host `10.0.2.2` with port `2222`. For a local SSH client, use `127.0.0.1`. Both addresses are for rehearsal only.

- The terminal prints the username, port, Ed25519 SHA-256 fingerprint and path of a private password file. Read the file privately. Each launch generates a new host key and random password. Keep the private key on the machine. Keep passwords out of Git, screenshots, videos and public artifacts.
- The launcher removes the keyboard recorder, seeds a sample project and starts a real shell in a Herdr terminal named `demo`. All users of one instance share the same disposable account. Supply only dummy data. No agent subscription or personal credentials are needed.
- Docker runs with networking disabled, a read-only root filesystem, temporary writable storage and resource limits. Each loopback connection reaches OpenSSH over standard input and output. The container has no host mounts or Docker socket. SSH forwarding is disabled. Herdr uses `hc connect` over SSH.
- Press Ctrl+C to close the listener, remove the container and delete temporary credentials. Restart to reset all files and sessions. If the process was killed abruptly, use `docker ps --filter label=saddle.reviewer=1` to identify the abandoned container, remove that instance and delete its private temporary directory. Recheck the new fingerprint before trusting a reset host.

## Hosting for review

The 1.0.0 Android build opens SSH over TCP. A successful test with a desktop Cloudflare client only verifies the tunnel and the server. Entering that hostname directly in Saddle still requires a separate TCP endpoint. On Cloudflare Free, use a DNS-only A or AAAA record for a dedicated disposable server. A [Cloudflare Tunnel for SSH](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/use-cases/ssh/ssh-cloudflared-authentication/) requires client software. [Spectrum SSH](https://developers.cloudflare.com/spectrum/protocols-per-plan/) requires a paid plan and an origin.

Keep the fixture on loopback. On the dedicated machine, use a supervised TCP relay with connection limits to forward the review port to the fixture. Keep administrative SSH separate. Test the public hostname and host key with Saddle on another network before providing access. Keep the service available for subsequent reviews. When retiring the host, remove its DNS record before releasing its IP address and revoke the login.

## Prepare the private Play Console entry

Keep the disposable review service isolated from the host. Keep unrelated accounts, infrastructure credentials, production services and real user data off it. Confirm access from a separate network, restrict abuse and keep the host, password and fingerprint stable throughout review. The Compose service preserves both across a workspace reset. The local rehearsal launcher rotates them on restart. If either changes, retest and update the private entry before submitting.

Put the SSH username `saddle` and the generated password in the private app access fields. Supply the approved host, port and full SHA-256 fingerprint alongside the instructions below. Require no personal account, second factor or installation on the reviewer's computer.

Replace the bracketed values in this short access note before pasting it into the private field.

> Settings → Add host. Enter [HOST], port [PORT] and the supplied SSH username and password. Keep Use Herdr enabled and tap Connect. Check that the key matches [SHA256 FINGERPRINT] before tapping Trust host. Open demo, run pwd and open Remote files to inspect project/tasks.csv. For monitoring, allow notifications and choose Settings → Notifications → Start background monitoring. Use only sample data. The demo has no outbound network access.

## Instructions for reviewers

1. Open Saddle and select **Settings → Add host**. Enter the supplied **SSH host or IP**, **Port**, **SSH user** and **SSH password**. Leave **Use Herdr** on and the jump host unset. Tap **Connect**.
2. Compare the displayed host fingerprint with the supplied SHA-256 fingerprint. Tap **Trust host** only if they match. Stop if the fingerprint differs.
3. Open the `demo` terminal. Enter `pwd` and `cat /home/saddle/project/README.md` to see the sample workspace. Open **Remote files** and browse the `project` folder to preview or download `tasks.csv`.
4. To test background monitoring, allow Android notifications. With the session open, go to **Settings → Notifications**, enable **Agent notifications** and tap **Start background monitoring**. Return to the home screen and check the status notification. Swipe it away or use **Stop background monitoring** in Saddle.
5. Disconnect when finished. The demo has no outbound network access or paid agent accounts. It contains only sample data. Avoid entering personal information or uploading private files.
