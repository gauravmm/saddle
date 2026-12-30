# Throwaway SSH server for the terminal keyboard end-to-end tests.
# No credential is baked in: the entrypoint makes host keys and takes a password per run.
FROM debian@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates curl git openssh-server python3 \
  && rm -rf /var/lib/apt/lists/* /etc/ssh/ssh_host_*

# The same herdr-core release the Rust protocol crate is pinned to
# (rust/crates/herdr-protocol/UPSTREAM.md). Checksums from its manifest.json.
ARG HC_VERSION=0.1.16
RUN set -eu; \
  case "$(uname -m)" in \
    x86_64) arch=x86_64 sha=58d6861176dc6fe905b58880d5bff07a9959be613a98e5d66b4583b04b6cfa45 ;; \
    aarch64) arch=aarch64 sha=b6573137d70baff24fb346c957a9879af6bdc4c641188cdf9e47a7b2a677bc92 ;; \
    *) echo "unsupported machine" >&2; exit 1 ;; \
  esac; \
  curl --fail --silent --show-error --location --retry 3 \
    --connect-timeout 15 --speed-limit 10000 --speed-time 30 \
    --output /tmp/hc.tar.gz \
    "https://releases.herdr.dev/core/$HC_VERSION/herdr-core-linux-$arch.tar.gz"; \
  echo "$sha  /tmp/hc.tar.gz" | sha256sum --check --strict; \
  tar -xzf /tmp/hc.tar.gz -C /usr/local/bin herdr-core; \
  ln -s herdr-core /usr/local/bin/hc; \
  rm /tmp/hc.tar.gz

COPY recorder.py /usr/local/bin/recorder
COPY entrypoint.sh /usr/local/bin/entrypoint
RUN chmod 0755 /usr/local/bin/recorder /usr/local/bin/entrypoint \
  && echo /usr/local/bin/recorder >> /etc/shells \
  && useradd --create-home --shell /usr/local/bin/recorder saddle \
  && mkdir -p /record /run/sshd && chown saddle /record

EXPOSE 2222
ENTRYPOINT ["/usr/local/bin/entrypoint"]
