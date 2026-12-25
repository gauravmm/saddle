# Use only the local keyboard test image, built from the pinned E2E Dockerfile.
FROM saddle-keyboard-e2e:local

# The recorder is for automated keyboard tests only. Give reviewers an ordinary
# unprivileged shell. The password hash lives in the private runtime tmpfs.
RUN usermod --shell /bin/bash saddle \
    && rm /usr/local/bin/recorder /usr/local/bin/entrypoint /etc/shadow \
    && ln -s /run/private/shadow /etc/shadow

COPY sshd_config /etc/ssh/reviewer.conf
COPY prepare.sh /usr/local/bin/prepare-review
ENTRYPOINT ["/usr/bin/sleep", "infinity"]
