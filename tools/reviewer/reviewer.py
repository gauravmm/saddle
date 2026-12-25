"""Disposable loopback-only SSH/SFTP and Herdr fixture for Saddle review."""

import argparse
import json
import os
import secrets
import signal
import socketserver
import subprocess
import tempfile
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

# Always run locally, even if the operator's Docker context points elsewhere.
DOCKER = ("docker", "--host=unix:///var/run/docker.sock")
IMAGE = "saddle-review:local"
CONTEXT = Path(__file__).resolve().parent
SSH_SERVER = ["/usr/sbin/sshd", "-i", "-e", "-f", "/etc/ssh/reviewer.conf"]
DEMO = """set -eu
mkdir -p project
printf '# Sample project\\n\\nThis is an offline, disposable Saddle workspace.\\n' > project/README.md
printf 'task,status\\nWelcome,ready\\n' > project/tasks.csv
hc run --bg --name demo --cwd /home/saddle/project bash -i
hc get demo >/dev/null
"""


def run(*args: str, data: bytes | None = None) -> str:
    return subprocess.run(args, input=data, stdout=subprocess.PIPE, check=True).stdout.decode().strip()


@contextmanager
def container(identity: Path, password: Path) -> Iterator[str]:
    identifier = run(
        *DOCKER,
        "run",
        "--pull=never",
        "--detach",
        "--rm",
        "--init",
        "--network=none",
        "--read-only",
        "--label=saddle.reviewer=1",
        "--security-opt=no-new-privileges",
        "--cap-drop=ALL",
        "--cap-add=SETUID",
        "--cap-add=SETGID",
        "--cap-add=SYS_CHROOT",
        "--cap-add=CHOWN",
        # Debian sshd rejects PTY sessions if it cannot record a login.
        "--cap-add=AUDIT_WRITE",
        "--pids-limit=128",
        "--memory=512m",
        "--cpus=1",
        "--tmpfs=/run:rw,nosuid,nodev,noexec,size=8m,mode=755",
        "--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777",
        "--tmpfs=/home/saddle:rw,nosuid,nodev,noexec,size=128m,mode=700,uid=1000,gid=1000",
        IMAGE,
    )
    try:
        run(
            *DOCKER,
            "exec",
            "-i",
            identifier,
            "sh",
            "/usr/local/bin/prepare-review",
            data=password.read_bytes() + identity.read_bytes(),
        )
        run(
            *DOCKER,
            "exec",
            "--user=saddle",
            "--workdir=/home/saddle",
            "--env=HOME=/home/saddle",
            identifier,
            "bash",
            "-c",
            DEMO,
        )
        yield identifier
    finally:
        run(*DOCKER, "rm", "--force", identifier)


class Listener(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, identifier: str, port: int):
        self.identifier = identifier
        self.slots = threading.BoundedSemaphore(8)
        super().__init__(("127.0.0.1", port), Session)


class Session(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        # Only sshd's standard streams cross the namespace. No published
        # Docker ports, host paths, Docker socket or external interfaces.
        server = self.server
        if not isinstance(server, Listener) or not server.slots.acquire(blocking=False):
            return
        try:
            subprocess.run(
                [*DOCKER, "exec", "-i", server.identifier, *SSH_SERVER],
                stdin=self.request,
                stdout=self.request,
                stderr=subprocess.DEVNULL,
                check=False,
            )
        finally:
            server.slots.release()


def check(directory: Path, port: int) -> None:
    known = directory / "known_hosts"
    public = (directory / "host.pub").read_text().strip()
    known.write_text(f"[127.0.0.1]:{port} {public}\n")
    common = [
        "-F",
        "/dev/null",
        "-o",
        f"Port={port}",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        f"UserKnownHostsFile={known}",
        "-o",
        "IdentityAgent=none",
        "-o",
        "PreferredAuthentications=password",
        "-o",
        "ConnectTimeout=10",
        "saddle@127.0.0.1",
    ]
    auth = ["sshpass", "-f", str(directory / "password")]
    run(
        *auth,
        "ssh",
        "-tt",
        *common,
        """set -eu
test -t 0
test "$(id -u)" = 1000
test "$(ls /sys/class/net)" = lo
test ! -S /var/run/docker.sock
test ! -r /run/private/host
test ! -w /etc
test ! -e project/copy.md
test -z "${HTTP_PROXY:-}${HTTPS_PROXY:-}"
hc server start --json
hc get demo
""",
    )
    # Saddle uses hc connect over SSH exec when direct stream forwarding is disabled.
    hello = b'{"jsonrpc":"2.0","id":0,"method":"hello","params":{"generation":1,"framed":true}}\n'
    reply = run(*auth, "ssh", *common, "hc connect --session default", data=hello)
    if not json.loads(reply)["result"]["framed"]:
        raise RuntimeError("Herdr did not negotiate the framed protocol")
    output = directory / "sample"
    run(
        *auth,
        "sftp",
        "-q",
        *common,
        data=f'get project/README.md "{output}"\nput "{output}" project/copy.md\n'.encode(),
    )
    if "offline, disposable" not in output.read_text():
        raise RuntimeError("Unexpected SFTP data")
    run(*auth, "ssh", *common, "cmp project/README.md project/copy.md")
    print("Verified pinned SSH, password login, PTY, isolation, Herdr protocol and an SFTP round trip.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=0, help="Loopback port (default: random)")
    parser.add_argument("--check", action="store_true", help="Smoke-test and remove the host")
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    with tempfile.TemporaryDirectory(prefix="saddle-review-") as temp:
        directory = Path(temp)
        # Do not inject Docker's configured proxy URLs or credentials.
        os.environ["DOCKER_CONFIG"] = str(directory / "docker")
        run(*DOCKER, "image", "inspect", "saddle-keyboard-e2e:local")
        run(*DOCKER, "build", "--network=none", "--pull=false", "--quiet", "--tag", IMAGE, str(CONTEXT))
        identity = directory / "host"
        run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "saddle-review", "-f", str(identity))
        password = directory / "password"
        password.touch(mode=0o600)
        password.write_text(secrets.token_urlsafe(24) + "\n")
        with container(identity, password) as identifier, Listener(identifier, args.port) as server:
            port = server.server_address[1]
            if args.check:
                worker = threading.Thread(target=server.serve_forever, daemon=True)
                worker.start()
                try:
                    check(directory, port)
                finally:
                    server.shutdown()
                return
            print(f"saddle@127.0.0.1 port {port}  |  Password file: {password}", flush=True)
            print(run("ssh-keygen", "-lf", str(identity.with_suffix(".pub"))), flush=True)
            server.serve_forever()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
