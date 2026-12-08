#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  echo 'Usage on x86-64 Linux: bash lab/freenet/run.sh NEW_OUTPUT_DIRECTORY' >&2
  exit 2
fi

umask 077
lab=$(cd -- "$(dirname -- "$0")" && pwd -P)
mkdir -- "$1"
output=$(cd -- "$1" && pwd -P)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

version=v0.2.172
release="https://github.com/freenet/freenet-core/releases/download/$version"
for binary in freenet fdev; do
  case "$binary" in
    freenet) digest=7529fab43b1e8a7797241c5eacdaf16da4b80597867a5d8a87093dbd1558065c ;;
    fdev) digest=d106173b51d1a26dc776dd52cdadce701c8d7f898d00f6c98507366c8614f689 ;;
  esac
  asset="$binary-x86_64-unknown-linux-musl.tar.gz"
  curl --fail --silent --show-error --location --retry 3 --max-time 120 \
    --output "$scratch/$asset" "$release/$asset"
  (
    cd -- "$scratch"
    printf '%s  %s\n' "$digest" "$asset" | sha256sum --check
    tar -xzf "$asset" "$binary"
    chmod +x -- "$binary"
  )
done | tee "$output/downloads.log"

{
  if ! cargo build --manifest-path "$lab/contract/Cargo.toml" \
      --target-dir "$scratch/contract-target" \
      --release --locked --offline --target wasm32-unknown-unknown; then
    cargo fetch --manifest-path "$lab/contract/Cargo.toml" --locked --target wasm32-unknown-unknown
    cargo build --manifest-path "$lab/contract/Cargo.toml" \
      --target-dir "$scratch/contract-target" \
      --release --locked --offline --target wasm32-unknown-unknown
  fi
  cp -- "$scratch/contract-target/wasm32-unknown-unknown/release/commonwealth_hello.wasm" \
    "$scratch/commonwealth_hello.wasm"
  sha256sum "$scratch/commonwealth_hello.wasm" > "$output/hello-contract-wasm.sha256"
} 2>&1 | tee "$output/contract-build.log"

# The binaries, peers and clients run only after the new namespace is created.
env -i PATH="$PATH" LC_ALL=C TZ=UTC unshare --user --map-root-user --net --mount --fork -- \
  bash "$lab/experiment.sh" "$scratch" "$output" 2>&1 | tee "$output/run.log"
