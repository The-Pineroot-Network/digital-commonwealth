#!/usr/bin/env bash
set -euo pipefail
if [[ $# -gt 1 ]]; then
  echo 'Usage: bash lab/nostr/run.sh [SUMMARY_JSON_PATH]' >&2
  exit 2
fi
lab=$(cd -- "$(dirname -- "$0")" && pwd -P)
summary_out=${1:-${NOSTR_SUMMARY_FILE:-}}
if [[ -n "$summary_out" ]]; then
  mkdir -p -- "$(dirname -- "$summary_out")"
  summary_dir=$(cd -- "$(dirname -- "$summary_out")" && pwd -P)
  summary_out="$summary_dir/$(basename -- "$summary_out")"
fi
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
url=https://github.com/fiatjaf/nak/releases/download/v0.22.3/nak-nodb-v0.22.3-linux-amd64
curl -fsSL --retry 3 "$url" -o nak
echo 'a0d2b7be59572cddeb63f216fd5b0d4b63f73b4a0ae2216114ffc35a3e6c4b2b  nak' | sha256sum -c - >&2
chmod +x nak
unshare --user --map-root-user --net --mount bash -ec '
  set -euo pipefail
  work=$1
  events_py=$2
  summary_out=$3
  if [[ $(ip -o link show | wc -l) != 1 || ! -d /sys/class/net/lo ]]; then
    echo "Expected only loopback interface inside network namespace" >&2
    exit 1
  fi
  if [[ $(readlink /proc/self/ns/mnt) == "$(readlink /proc/1/ns/mnt)" ]]; then
    echo "Expected a private mount namespace" >&2
    exit 1
  fi
  printf "hosts: files\n" > "$work/nsswitch.conf"
  : > "$work/resolv.conf"
  mount --bind "$work/nsswitch.conf" /etc/nsswitch.conf
  mount --bind "$work/resolv.conf" /etc/resolv.conf
  ip link set lo up
  if [[ -n $(ip -4 route show) || -n $(ip -6 route show) ]]; then
    echo "Unexpected IPv4 or IPv6 routes inside isolated namespace" >&2
    exit 1
  fi
  if ip -4 route get 1.1.1.1 >/dev/null 2>&1 ||
     ip -6 route get 2606:4700:4700::1111 >/dev/null 2>&1; then
    echo "Unexpected external route inside isolated namespace" >&2
    exit 1
  fi
  if getent ahosts example.com >/dev/null 2>&1; then
    echo "Conventional DNS resolution unexpectedly succeeded" >&2
    exit 1
  fi
  export NOSTR_SUMMARY_FILE="$summary_out"
  exec python3 "$events_py"
' _ "$work" "$lab/events.py" "$summary_out"
