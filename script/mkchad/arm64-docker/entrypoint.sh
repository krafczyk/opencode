#!/bin/sh
# Image setup and dependency retrieval are operator-invoked Docker work only.
set -eu
umask 077
exec env -i PATH=/usr/local/bin:/usr/sbin:/usr/bin:/bin LANG=C.UTF-8 \
  python3 -B /opt/mkchad-arm64/entrypoint.py "$@"
