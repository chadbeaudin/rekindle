#!/bin/sh
set -e

# Older images ran as root, so existing /data volumes may still be root-owned.
if [ "$(id -u)" = "0" ]; then
  chown -R node:node /data
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi

exec "$@"
