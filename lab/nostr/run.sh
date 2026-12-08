#!/usr/bin/env bash
set -euo pipefail
lab=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
url=https://github.com/fiatjaf/nak/releases/download/v0.22.3/nak-nodb-v0.22.3-linux-amd64
curl -fsSL --retry 3 "$url" -o nak
echo 'a0d2b7be59572cddeb63f216fd5b0d4b63f73b4a0ae2216114ffc35a3e6c4b2b  nak' | sha256sum -c -
chmod +x nak
unshare --user --map-root-user --net bash -ec '
  ip link set lo up
  exec python3 "$1"
' _ "$lab/events.py"
