#!/usr/bin/env bash
set -euo pipefail

scratch=$1
output=$2
lab=$(cd -- "$(dirname -- "$0")" && pwd -P)
freenet="$scratch/freenet"
fdev="$scratch/fdev"
declare -A pids

stop_nodes() {
  local pid
  for pid in "${pids[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait
}

trap stop_nodes EXIT

record() {
  printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"
}

fail() {
  record "Failed: $*" >&2
  exit 1
}

# Stop before launching any peer if the caller omitted namespace isolation.
[[ $(ip -o link show | wc -l) == 1 && -d /sys/class/net/lo ]] || fail 'expected only loopback'
[[ $(readlink /proc/self/ns/mnt) != "$(readlink /proc/1/ns/mnt)" ]] || fail 'expected a private mount namespace'
printf 'hosts: files\n' > "$scratch/nsswitch.conf"
: > "$scratch/resolv.conf"
mount --bind "$scratch/nsswitch.conf" /etc/nsswitch.conf
mount --bind "$scratch/resolv.conf" /etc/resolv.conf
ip link set lo up
ip -brief address
if ip -4 route get 1.1.1.1 > "$output/ipv4-route.log" 2>&1 ||
   ip -6 route get 2606:4700:4700::1111 > "$output/ipv6-route.log" 2>&1; then
  fail 'found a route outside the lab'
fi
if curl --silent --show-error --connect-timeout 2 --max-time 3 http://192.0.2.1/ \
     > "$output/egress.log" 2>&1; then
  fail 'unexpected connection outside the lab'
else
  egress_status=$?
  [[ $egress_status == 7 ]] || fail "unexpected egress check status $egress_status"
  printf 'curl exited with status %s (failed to connect).\n' "$egress_status" >> "$output/egress.log"
fi
if getent ahosts example.com > "$output/dns.log"; then
  fail 'conventional hostname unexpectedly resolved'
else
  dns_status=$?
  [[ $dns_status == 2 ]] || fail "getent exited with status $dns_status"
  printf 'getent ahosts example.com exited with status %s (no address).\n' "$dns_status" >> "$output/dns.log"
fi
record 'No external IPv4 or IPv6 route and no conventional DNS. All lab endpoints use numeric loopback addresses.'
uname -srmo
"$freenet" --version
"$fdev" --version
openssl version

make_transport_key() {
  local node=$1
  mkdir -- "$scratch/$node"
  openssl genpkey -algorithm X25519 -outform DER -out "$scratch/$node/x25519.der"
  tail -c 32 "$scratch/$node/x25519.der" | od -An -v -tx1 | tr -d ' \n' > "$scratch/$node/transport-key"
  openssl pkey -inform DER -in "$scratch/$node/x25519.der" -pubout -outform DER |
    tail -c 32 | od -An -v -tx1 | tr -d ' \n'
}

start_node() {
  local node=$1 transport_port=$2 api_port=$3
  shift 3
  local dir="$scratch/$node"
  mkdir -p -- "$dir/config" "$dir/data" "$dir/log" "$dir/cache"
  local key_args=()
  if [[ -f "$dir/transport-key" ]]; then
    key_args=(--transport-keypair "$dir/transport-key")
  fi
  XDG_CONFIG_HOME="$dir/config" XDG_DATA_HOME="$dir/data" XDG_CACHE_HOME="$dir/cache" \
    RUST_LOG=info "$freenet" network --skip-load-from-network --disable-auto-update \
    --otel-telemetry-enabled=false --shutdown-drain-secs 0 \
    --config-dir "$dir/config" --data-dir "$dir/data" --log-dir "$output/$node-logs" \
    --network-address 127.0.0.1 --network-port "$transport_port" \
    --public-network-address 127.0.0.1 --public-network-port "$transport_port" \
    --ws-api-address 127.0.0.1 --ws-api-port "$api_port" \
    --min-number-of-connections 2 --max-number-of-connections 8 \
    "${key_args[@]}" "$@" > "$output/$node.log" 2>&1 &
  pids[$node]=$!
  record "Started $node on 127.0.0.1:$transport_port with local API 127.0.0.1:$api_port."
}

client() {
  local profile=$1 port=$2
  shift 2
  local dir="$scratch/$profile"
  mkdir -p -- "$dir/config" "$dir/data" "$dir/log" "$dir/cache"
  XDG_CONFIG_HOME="$dir/config" XDG_DATA_HOME="$dir/data" XDG_CACHE_HOME="$dir/cache" \
    TOKIO_WORKER_THREADS=2 RUST_LOG=warn timeout --kill-after=2s 28s "$fdev" \
    --config-dir "$dir/config" --data-dir "$dir/data" --log-dir "$dir/log" \
    --address 127.0.0.1 --port "$port" network "$@"
}

wait_peer() {
  local node=$1 port=$2 expected_port=$3 label=$4
  local deadline=$((SECONDS + 40))
  while (( SECONDS < deadline )); do
    kill -0 "${pids[$node]}" 2>/dev/null || fail "$node stopped before it connected"
    if client observer "$port" query > "$output/$label.log" 2>&1 &&
       grep -Eq "127\.0\.0\.1:${expected_port}[[:space:]]*\|" "$output/$label.log"; then
      record "$node reported connected peer 127.0.0.1:$expected_port."
      return
    fi
    sleep 1
  done
  fail "$node did not report expected peer 127.0.0.1:$expected_port"
}

write_website() {
  printf '<!doctype html>\n<html lang="en"><meta charset="utf-8"><title>Commonwealth Hello</title><p>%s</p></html>\n' "$1" > "$scratch/site/index.html"
  printf '%s\n' "$1" > "$scratch/site/hello.txt"
}

fetch_website() {
  local profile=$1 port=$2 label=$3
  local url="http://127.0.0.1:$port/v1/contract/web/$contract/"
  local deadline=$((SECONDS + 30))
  local asset="$output/$label-hello.txt"
  while (( SECONDS < deadline )); do
    if client "$profile" "$port" execute get --return-code --timeout 6 \
         --output "$output/$label.state" "$contract" >> "$output/$label-get.log" 2>&1 &&
       curl --fail --silent --show-error --max-time 8 --output /dev/null "$url" &&
       curl --fail --silent --show-error --max-time 8 --output "$asset" "${url}hello.txt" &&
       cmp -s "$scratch/site/hello.txt" "$asset"; then
      if python3 "$lab/verify-state.py" "$output/$label.state" "$output/publisher-public-key.hex" \
           "$asset" 2>> "$output/$label-get.log" | tee "$output/$label-signature.log"; then
        record "$profile fetched Freenet state and the expected website asset through port $port."
        return
      fi
    fi
    sleep 1
  done
  fail "$profile did not retrieve matching, signed Freenet state and website asset"
}

founder_key=$(make_transport_key founder)
survivor_key=$(make_transport_key survivor)
[[ "$founder_key" != "$survivor_key" ]] || fail 'gateway keys must be distinct'

start_node founder 31371 7501 --is-gateway
start_node survivor 31372 7502 --is-gateway --gateway "127.0.0.1:31371,$founder_key"
wait_peer survivor 7502 31371 survivor-to-founder

mkdir -- "$scratch/site"
run_id=$(openssl rand -hex 8)
write_website "Hello, Commonwealth. Run $run_id."
client publisher 7501 website init commonwealth > "$output/publisher-init.log" 2>&1
contract=$(awk '/^Your website contract key: / {print $5}' "$output/publisher-init.log")
[[ "$contract" =~ ^[1-9A-HJ-NP-Za-km-z]{40,45}$ ]] || fail 'could not resolve website contract ID'
awk -F '"' '/^verifying_key = / {print $2}' \
  "$scratch/publisher/config/freenet/website-keys/commonwealth.toml" > "$output/publisher-public-key.hex"
record "Publishing signed website $contract through the founding gateway."
client publisher 7501 website publish --key commonwealth --timeout 25 "$scratch/site" \
  > "$output/publish.log" 2>&1

start_node initial-peer 31373 7503 --gateway "127.0.0.1:31372,$survivor_key"
wait_peer initial-peer 7503 31372 initial-peer-to-survivor
fetch_website initial-reader 7503 initial
fetch_website survivor-reader 7502 survivor-initial
cmp "$output/initial.state" "$output/survivor-initial.state"

kill "${pids[founder]}"
wait "${pids[founder]}" || true
unset 'pids[founder]'
if curl --silent --max-time 2 http://127.0.0.1:7501/ >/dev/null; then
  fail 'founder client API still reachable after shutdown'
fi
rm -rf -- "$scratch/founder"
record 'Stopped the founding gateway, confirmed its client port is unreachable and removed its disposable store.'
wait_peer initial-peer 7503 31372 initial-peer-after-founder

start_node replacement-peer 31374 7504 --gateway "127.0.0.1:31372,$survivor_key"
wait_peer replacement-peer 7504 31372 replacement-peer-to-survivor
fetch_website replacement-reader 7504 replacement-original
cmp "$output/initial.state" "$output/replacement-original.state"
record 'A newly bootstrapped peer fetched byte-identical original state after the founder stopped.'

python3 - "$output/replacement-original.state" "$scratch/modified.state" <<'PY'
from pathlib import Path
import sys

state = bytearray(Path(sys.argv[1]).read_bytes())
state[-1] ^= 1
Path(sys.argv[2]).write_bytes(state)
PY
if python3 "$lab/verify-state.py" "$scratch/modified.state" "$output/publisher-public-key.hex" \
     "$output/replacement-original-hello.txt" > "$output/modified-state.log" 2>&1; then
  fail 'modified website state passed signature verification'
fi
grep -q 'Signature Verification Failure' "$output/modified-state.log"
record 'OpenSSL rejected a one-byte change to the signed archive.'

# Keep the same website address by moving the application signing key to a separate client profile.
mkdir -p -- "$scratch/replacement-publisher/config/freenet/website-keys"
mv -- "$scratch/publisher/config/freenet/website-keys/commonwealth.toml" \
  "$scratch/replacement-publisher/config/freenet/website-keys/commonwealth.toml"
write_website "Hello again, Commonwealth. Run $run_id."
if client replacement-publisher 7502 website update --key commonwealth --timeout 12 "$scratch/site" \
  > "$output/update.log" 2>&1; then
  grep -Fq "/v1/contract/web/$contract/" "$output/update.log"
  record 'The surviving gateway acknowledged the signed update under the same contract ID.'
else
  update_status=$?
  [[ $update_status == 3 ]] || fail "signed update returned status $update_status"
  record 'The signed update timed out waiting for acknowledgement. Checking the network state separately.'
fi

fetch_website updated-reader 7504 replacement-updated
sha256sum "$output/initial.state" "$output/replacement-original.state" "$output/replacement-updated.state"
record 'Freenet experiment completed.'
