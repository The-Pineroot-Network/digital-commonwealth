#!/usr/bin/env bash
# Provision pinned Vere binary and bootstrap pill, then run isolated dual-ship Ames and pier portability tests.
set -euo pipefail

if [[ $# -gt 1 || $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  echo 'Usage on x86-64 Linux: bash lab/urbit/ship-continuity.sh [OUTPUT_DIRECTORY]' >&2
  exit 2
fi

umask 077
lab=$(cd -- "$(dirname -- "$0")" && pwd -P)
if [[ $# -eq 1 ]]; then
  mkdir -p -- "$1"
  output=$(cd -- "$1" && pwd -P)
else
  output=$(mktemp -d)
fi

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

vere_version=vere-v4.6
vere_asset=linux-x86_64.tgz
vere_url="https://github.com/urbit/vere/releases/download/${vere_version}/${vere_asset}"
vere_sha256=f332e96d66cb767f847fbf15e04b4f953fd078e610b449fbbc26629ea312a3ae
vere_bin=vere-v4.6-linux-x86_64

pill_name=urbit-v4.6.pill
pill_url="https://bootstrap.urbit.org/${pill_name}"
pill_sha256=f8b08c53dd6d0aa9c4f7654f0a7bcd11e94089222888a3c99c0a10eedcbb377b

{
  printf 'vere_url=%s\n' "$vere_url"
  if [[ -n "${URBIT_ASSET_CACHE:-}" && -f "$URBIT_ASSET_CACHE/$vere_asset" ]]; then
    cp -- "$URBIT_ASSET_CACHE/$vere_asset" "$scratch/$vere_asset"
  else
    curl --fail --silent --show-error --location --retry 3 --max-time 120 \
      --output "$scratch/$vere_asset" "$vere_url"
  fi
  (
    cd -- "$scratch"
    printf '%s  %s\n' "$vere_sha256" "$vere_asset" | sha256sum --check
    tar -xzf "$vere_asset" "$vere_bin"
    chmod +x -- "$vere_bin"
  )

  printf 'pill_url=%s\n' "$pill_url"
  if [[ -n "${URBIT_ASSET_CACHE:-}" && -f "$URBIT_ASSET_CACHE/$pill_name" ]]; then
    cp -- "$URBIT_ASSET_CACHE/$pill_name" "$scratch/$pill_name"
  else
    curl --fail --silent --show-error --location --retry 3 --max-time 300 \
      --output "$scratch/$pill_name" "$pill_url"
  fi
  (
    cd -- "$scratch"
    printf '%s  %s\n' "$pill_sha256" "$pill_name" | sha256sum --check
  )
} | tee "$output/downloads.log"

env -i PATH="$PATH" LC_ALL=C TZ=UTC unshare --user --map-root-user --net --mount --fork -- \
  bash -euc '
    scratch=$1
    output=$2
    lab=$3
    vere="$scratch/vere-v4.6-linux-x86_64"

    [[ $(ip -o link show | wc -l) == 1 && -d /sys/class/net/lo ]] || {
      echo "Failed: expected loopback-only network namespace" >&2
      exit 1
    }
    [[ $(readlink /proc/self/ns/mnt) != "$(readlink /proc/1/ns/mnt)" ]] || {
      echo "Failed: expected private mount namespace" >&2
      exit 1
    }

    printf "hosts: files\n" > "$scratch/nsswitch.conf"
    : > "$scratch/resolv.conf"
    mount --bind "$scratch/nsswitch.conf" /etc/nsswitch.conf
    mount --bind "$scratch/resolv.conf" /etc/resolv.conf
    ip link set lo up
    ip -brief address

    if ip -4 route get 1.1.1.1 > "$output/ipv4-route.log" 2>&1 ||
       ip -6 route get 2606:4700:4700::1111 > "$output/ipv6-route.log" 2>&1; then
      echo "Failed: external route found inside isolated namespace" >&2
      exit 1
    fi

    if curl --silent --show-error --connect-timeout 2 --max-time 3 http://192.0.2.1/ \
         > "$output/egress.log" 2>&1; then
      echo "Failed: unexpected external egress succeeded" >&2
      exit 1
    else
      egress_status=$?
      [[ $egress_status == 7 ]] || {
        echo "Failed: unexpected curl egress exit status $egress_status" >&2
        exit 1
      }
      printf "curl exited with status %s (failed to connect).\n" "$egress_status" >> "$output/egress.log"
    fi

    if getent ahosts urbit.org > "$output/dns.log" 2>&1; then
      echo "Failed: urbit.org unexpectedly resolved" >&2
      exit 1
    else
      dns_status=$?
      [[ $dns_status == 2 ]] || {
        echo "Failed: getent exited with status $dns_status" >&2
        exit 1
      }
      printf "getent ahosts urbit.org exited with status %s (no address).\n" "$dns_status" >> "$output/dns.log"
    fi

    uname -srmo
    "$vere" -R
    python3 -B "$lab/ship_experiment.py" "$scratch" "$output"
  ' _ "$scratch" "$output" "$lab" 2>&1 | tee "$output/run.log"

printf 'Evidence written to %s\n' "$output"
