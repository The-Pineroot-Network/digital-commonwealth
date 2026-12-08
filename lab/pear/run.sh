#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

# Bring up only loopback in a new network namespace before running any peer.
exec unshare --user --map-root-user --net bash -euc '
  ip link set lo up
  exec node experiment.cjs
'
