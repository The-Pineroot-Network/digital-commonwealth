#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  echo 'Usage on x86-64 Linux: bash install-binaries.sh OUTPUT_DIRECTORY' >&2
  exit 2
fi

destination=$1
release=holochain-0.7.2
base_url="https://github.com/holochain/holochain/releases/download/$release"
mkdir -p "$destination"
download_dir=$(mktemp -d "$destination/.holochain-download.XXXXXX")
trap 'rm -rf -- "$download_dir"' EXIT

while read -r digest binary; do
  curl --fail --silent --show-error --location --retry 2 --max-time 180 \
    "$base_url/$binary-x86_64-unknown-linux-gnu" --output "$download_dir/$binary"
  (cd "$download_dir" && printf '%s  %s\n' "$digest" "$binary" | sha256sum -c -)
  install -m 0755 "$download_dir/$binary" "$destination/$binary"
done <<'EOF'
52af35d1d68ebe40b15af8ae998b0a2dc50bd3bb488451b609d48587a68171bb hc
7db9c857fe06beae6eb81491bfbbd2f09aa1c8d540f86b8fe78d2bfc29acc3c2 holochain
c235d6e4af1a056f164541443964d4e9bb9a01a6399f203d014c2e0ab6721fa4 kitsune2-bootstrap-srv-iroh-relay
EOF
