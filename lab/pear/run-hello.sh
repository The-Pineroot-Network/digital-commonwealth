#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

# Isolate user, mount, network and PID namespaces with empty /etc/resolv.conf,
# hosts: files /etc/nsswitch.conf and loopback as the sole network interface.
exec unshare --user --map-root-user --net --mount --pid --fork --kill-child bash -euc '
  iso=$(mktemp -d)
  trap "rm -rf -- \"\$iso\"" EXIT
  printf "hosts: files\n" > "$iso/nsswitch.conf"
  : > "$iso/resolv.conf"
  mount --bind "$iso/nsswitch.conf" /etc/nsswitch.conf
  mount --bind "$iso/resolv.conf" /etc/resolv.conf
  ip link set lo up
  exec node commonwealth-hello.cjs
'
