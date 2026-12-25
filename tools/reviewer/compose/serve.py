"""Connect a bounded TCP relay to inetd-mode sshd across a shared Unix socket."""

import os
import select
import socket
import socketserver
import sys
from pathlib import Path

SOCKET = Path("/transport/ssh.sock")


class Login(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        os.dup2(self.request.fileno(), 0)
        os.dup2(self.request.fileno(), 1)
        os.execl("/usr/sbin/sshd", "sshd", "-i", "-e", "-f", "/etc/ssh/reviewer.conf")  # noqa: S606


class Relay(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        with socket.socket(socket.AF_UNIX) as backend:
            client = self.request
            client.settimeout(30)
            backend.settimeout(30)
            backend.connect(str(SOCKET))
            peers = {client: backend, backend: client}
            while peers:
                readable, _, _ = select.select(list(peers), [], [], 1800)
                if not readable:
                    break
                for source in readable:
                    data = source.recv(65536)
                    if data:
                        peers[source].sendall(data)
                    else:
                        peers.pop(source).shutdown(socket.SHUT_WR)


class LoginServer(socketserver.ForkingMixIn, socketserver.UnixStreamServer):
    max_children = 8


class RelayServer(socketserver.ForkingTCPServer):
    allow_reuse_address = True
    max_children = 8


if __name__ == "__main__":
    if sys.argv[1] == "relay":
        # Listen on the Compose network. Only the host's loopback publishes this port.
        with RelayServer(("0.0.0.0", 2222), Relay) as relay:  # noqa: S104
            relay.serve_forever()
    else:
        SOCKET.unlink(missing_ok=True)
        with LoginServer(str(SOCKET), Login) as server:
            os.chmod(SOCKET, 0o660)
            os.chown(SOCKET, 0, 65534)
            server.serve_forever()
