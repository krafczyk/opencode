ARG NODE_IMAGE=node:24-bookworm
ARG BUN_IMAGE=oven/bun:1.4.2-debian
FROM ${BUN_IMAGE} AS bun
FROM ${NODE_IMAGE}
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-setuptools make g++ pkg-config git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY entrypoint.sh entrypoint.py /opt/mkchad-arm64/
WORKDIR /work
RUN chmod 1777 /work
ENTRYPOINT ["/bin/sh", "/opt/mkchad-arm64/entrypoint.sh"]
