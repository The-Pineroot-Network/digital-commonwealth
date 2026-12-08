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
  sleep 0.5
  for pid in "${pids[@]}"; do
    kill -9 "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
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

submit_hello_update() {
  local profile=$1 port=$2 delta_file=$3 log_name=$4
  local status=0
  if client "$profile" "$port" execute update --timeout 20 "$hello_contract" "$delta_file" \
       > "$output/$log_name" 2>&1; then
    return 0
  else
    status=$?
    if [[ $status == 3 ]]; then
      record "Hello update ($log_name) timed out waiting for acknowledgement; verifying network state."
      return 0
    fi
    cat "$output/$log_name" >&2 || true
    fail "Hello update ($log_name) failed with status $status"
  fi
}

expect_hello_reject() {
  local profile=$1 port=$2 delta_file=$3 log_name=$4
  local status=0
  if client "$profile" "$port" execute update --timeout 15 "$hello_contract" "$delta_file" \
       > "$output/$log_name" 2>&1; then
    fail "Expected contract rejection for $log_name, but update succeeded"
  else
    status=$?
    [[ $status != 3 ]] || fail "Expected explicit contract rejection for $log_name, got timeout (status 3)"
    grep -Eqi 'InvalidUpdate|revoked|scope|authorization|failed|error' "$output/$log_name" || \
      fail "Expected contract rejection message in $log_name"
  fi
}

fetch_hello() {
  local profile=$1 port=$2 out_file=$3
  shift 3
  local deadline=$((SECONDS + 35))
  while (( SECONDS < deadline )); do
    if client "$profile" "$port" execute get --timeout 6 --output "$out_file" "$hello_contract" \
         >> "$output/hello-get-${profile}.log" 2>&1 &&
       python3 "$lab/hello-client.py" check-state --state "$out_file" "$@" \
         >> "$output/hello-get-${profile}.log" 2>&1; then
      return 0
    fi
    sleep 1
  done
  fail "$profile did not retrieve expected Commonwealth Hello state through port $port"
}

measure_hello_propagation() {
  local profile=$1 port=$2 out_file=$3 min_seq=$4 label=$5
  local start_ms end_ms elapsed_ms
  start_ms=$(date +%s%3N)
  local deadline=$((SECONDS + 35))
  while (( SECONDS < deadline )); do
    if [[ -s "$scratch/hello-d-sub.state" ]] &&
       python3 "$lab/hello-client.py" check-state --state "$scratch/hello-d-sub.state" --min-gov-seq "$min_seq" \
         > /dev/null 2>&1; then
      if client "$profile" "$port" execute get --timeout 6 --output "$out_file" "$hello_contract" \
           >> "$output/hello-get-${profile}.log" 2>&1 &&
         python3 "$lab/hello-client.py" check-state --state "$out_file" --min-gov-seq "$min_seq" \
           >> "$output/hello-get-${profile}.log" 2>&1; then
        end_ms=$(date +%s%3N)
        elapsed_ms=$((end_ms - start_ms))
        record "Propagation ($label) observed at port $port in ${elapsed_ms} ms (gov_max_seq >= $min_seq)."
        printf '%s %s_ms=%s\n' "$(date -u +%FT%TZ)" "$label" "$elapsed_ms" >> "$output/hello-propagation.log"
        return 0
      fi
    fi
    if client "$profile" "$port" execute get --timeout 6 --output "$out_file" "$hello_contract" \
         >> "$output/hello-get-${profile}.log" 2>&1 &&
       python3 "$lab/hello-client.py" check-state --state "$out_file" --min-gov-seq "$min_seq" \
         >> "$output/hello-get-${profile}.log" 2>&1; then
      end_ms=$(date +%s%3N)
      elapsed_ms=$((end_ms - start_ms))
      record "Propagation ($label) observed via GET at port $port in ${elapsed_ms} ms (gov_max_seq >= $min_seq)."
      printf '%s %s_ms=%s\n' "$(date -u +%FT%TZ)" "$label" "$elapsed_ms" >> "$output/hello-propagation.log"
      return 0
    fi
    sleep 1
  done
  fail "Propagation ($label) did not reach port $port within deadline"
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

# --- Commonwealth Hello custom WASM contract Phase A (with founder A running) ---
python3 "$lab/hello-client.py" self-test | tee "$output/hello-crypto-selftest.log"
mkdir -p -- "$scratch/hello-keys" "$scratch/hello-deltas"
python3 "$lab/hello-client.py" init-keys \
  --out-dir "$scratch/hello-keys" \
  --pub-dir "$output" > "$scratch/hello-keys/keys.json"
issuer_pub=$(tr -d '\n' < "$output/hello-issuer-public-key.hex")
alice_pub=$(tr -d '\n' < "$output/hello-alice-public-key.hex")
bob_x25519=$(tr -d '\n' < "$output/hello-bob-x25519-public-key.hex")

hello_contract=$(client hello-issuer 7501 execute get-contract-id \
  --code "$scratch/commonwealth_hello.wasm" \
  --parameters "$scratch/hello-keys/issuer.pub.bin")
[[ "$hello_contract" =~ ^[1-9A-HJ-NP-Za-km-z]{40,45}$ ]] || fail 'could not resolve Commonwealth Hello contract ID'
printf '%s\n' "$hello_contract" > "$output/hello-contract-id.txt"

record "Publishing Commonwealth Hello contract $hello_contract through founder A."
client hello-issuer 7501 execute put \
  --code "$scratch/commonwealth_hello.wasm" \
  --parameters "$scratch/hello-keys/issuer.pub.bin" \
  --timeout 25 \
  contract --state "$scratch/hello-keys/init.state" > "$output/hello-put.log" 2>&1

# 07 Membership authorization (admission and authenticated member entry through founder A)
python3 "$lab/hello-client.py" sign-gov \
  --key "$scratch/hello-keys/issuer.pem" --seq 1 --action admit \
  --member-pub-hex "$alice_pub" --member-id alice \
  --out "$scratch/hello-deltas/gov-1.json"
submit_hello_update hello-issuer 7501 "$scratch/hello-deltas/gov-1.json" hello-07-admit.log

python3 "$lab/hello-client.py" sign-op \
  --key "$scratch/hello-keys/alice.pem" --op-seq 1 --gov-seq 1 \
  --kind member_entry --resource member:entry \
  --payload "Authenticated member entry for Alice. Run $run_id." \
  --out "$scratch/hello-deltas/op-1.json"
submit_hello_update alice 7501 "$scratch/hello-deltas/op-1.json" hello-07-member-entry.log
fetch_hello hello-c-admit 7503 "$output/hello-initial-admit.state" --min-gov-seq 1 --require-resource member:entry
record 'Test 07: Alice redeemed charter invitation and published an authenticated member entry through founder A.'

# 09 Scoped permissions (grant alpha + control; accept alpha; reject ungranted beta)
python3 "$lab/hello-client.py" sign-gov \
  --key "$scratch/hello-keys/issuer.pem" --seq 2 --action grant-scope \
  --member-pub-hex "$alice_pub" --resource resource:alpha \
  --out "$scratch/hello-deltas/gov-2-3.json"
python3 "$lab/hello-client.py" sign-gov --append \
  --key "$scratch/hello-keys/issuer.pem" --seq 3 --action grant-scope \
  --member-pub-hex "$alice_pub" --resource resource:control \
  --out "$scratch/hello-deltas/gov-2-3.json"
submit_hello_update hello-issuer 7501 "$scratch/hello-deltas/gov-2-3.json" hello-09-grant.log

python3 "$lab/hello-client.py" sign-op \
  --key "$scratch/hello-keys/alice.pem" --op-seq 2 --gov-seq 3 \
  --kind scoped_publish --resource resource:alpha \
  --payload "Authorized resource:alpha entry. Run $run_id." \
  --out "$scratch/hello-deltas/op-2-alpha.json"
submit_hello_update alice 7501 "$scratch/hello-deltas/op-2-alpha.json" hello-09-alpha-ok.log

python3 "$lab/hello-client.py" sign-op \
  --key "$scratch/hello-keys/alice.pem" --op-seq 3 --gov-seq 3 \
  --kind scoped_publish --resource resource:beta \
  --payload "Unauthorized resource:beta entry." \
  --out "$scratch/hello-deltas/op-3-beta.json"
expect_hello_reject alice 7501 "$scratch/hello-deltas/op-3-beta.json" hello-09-beta-rejected.log
record 'Test 09: Freenet contract accepted resource:alpha and rejected ungranted resource:beta.'

# 06 Encrypted correspondence (publish X25519 + HKDF-SHA256 + ChaCha20-Poly1305 signed envelope)
secret_token=$(openssl rand -hex 12)
secret_plaintext="Secret correspondence for Bob. Run $run_id. Token $secret_token."
python3 "$lab/hello-client.py" encrypt-op \
  --ed-key "$scratch/hello-keys/alice.pem" \
  --recipient-x25519-hex "$bob_x25519" \
  --op-seq 4 --gov-seq 3 --resource correspondence:bob \
  --plaintext "$secret_plaintext" \
  --out "$scratch/hello-deltas/op-4-enc.json"
submit_hello_update alice 7501 "$scratch/hello-deltas/op-4-enc.json" hello-06-publish.log
fetch_hello hello-b-pre 7502 "$output/hello-survivor-pre-founder-stop.state" \
  --min-gov-seq 3 --require-resource member:entry --require-resource resource:alpha \
  --require-resource correspondence:bob --forbid-resource resource:beta
fetch_hello hello-c-pre 7503 "$output/hello-initial-pre-founder-stop.state" \
  --min-gov-seq 3 --require-resource correspondence:bob --forbid-resource resource:beta
record 'Test 06: Alice published signed encrypted envelope and replicated it to survivor B and initial peer C.'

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

# --- Commonwealth Hello Phase B (after founder A stopped and removed) ---
# 06 Encrypted correspondence: fetch from replacement peer D, inspect survivor B on disk, verify unrelated key fails, decrypt as Bob
fetch_hello hello-d-pre 7504 "$output/hello-replacement-pre-revoke.state" \
  --min-gov-seq 3 --require-resource member:entry --require-resource resource:alpha \
  --require-resource correspondence:bob --forbid-resource resource:beta
python3 "$lab/hello-client.py" inspect-state \
  --state "$output/hello-survivor-pre-founder-stop.state" \
  --secret "$secret_token" \
  --data-dir "$scratch/survivor/data" > "$output/hello-06-inspection.log"
if grep -Fq "Secret correspondence for Bob" "$output/hello-survivor-pre-founder-stop.state"; then
  fail 'plaintext phrase appeared in survivor state'
fi
{
  python3 "$lab/hello-client.py" decrypt-op \
    --state "$output/hello-replacement-pre-revoke.state" \
    --resource correspondence:bob \
    --x25519-key "$scratch/hello-keys/unrelated-x25519.pem" \
    --expected-sender-hex "$alice_pub" \
    --expect-fail
  python3 "$lab/hello-client.py" decrypt-op \
    --state "$output/hello-replacement-pre-revoke.state" \
    --resource correspondence:bob \
    --x25519-key "$scratch/hello-keys/bob-x25519.pem" \
    --expected-sender-hex "$alice_pub" \
    --expected-plaintext "$secret_plaintext"
} > "$output/hello-06-decrypt.log"
record 'Test 06: Confirmed plaintext absence on survivor B, failed unrelated key decryption, and decrypted payload at Bob via replacement peer D.'

# Keep replacement peer D subscribed to Commonwealth Hello so post-founder updates propagate cleanly.
mkdir -p -- "$scratch/hello-d-subscriber/config" "$scratch/hello-d-subscriber/data" \
  "$scratch/hello-d-subscriber/log" "$scratch/hello-d-subscriber/cache"
XDG_CONFIG_HOME="$scratch/hello-d-subscriber/config" \
  XDG_DATA_HOME="$scratch/hello-d-subscriber/data" \
  XDG_CACHE_HOME="$scratch/hello-d-subscriber/cache" \
  TOKIO_WORKER_THREADS=2 RUST_LOG=warn "$fdev" \
  --config-dir "$scratch/hello-d-subscriber/config" \
  --data-dir "$scratch/hello-d-subscriber/data" \
  --log-dir "$scratch/hello-d-subscriber/log" \
  --address 127.0.0.1 --port 7504 network execute subscribe \
  --output "$scratch/hello-d-sub.state" "$hello_contract" > "$output/hello-d-sub.log" 2>&1 &
pids[hello-d-sub]=$!
sub_deadline=$((SECONDS + 20))
while (( SECONDS < sub_deadline )); do
  if grep -q 'Subscribed to' "$output/hello-d-sub.log" 2>/dev/null; then
    break
  fi
  sleep 0.5
done
grep -q 'Subscribed to' "$output/hello-d-sub.log" || fail 'replacement peer D did not subscribe to Commonwealth Hello'

# 09 Scoped permissions (revoke alpha via B, reject retry, preserve control)
python3 "$lab/hello-client.py" sign-gov \
  --key "$scratch/hello-keys/issuer.pem" --seq 4 --action revoke-scope \
  --member-pub-hex "$alice_pub" --resource resource:alpha \
  --out "$scratch/hello-deltas/gov-4.json"
submit_hello_update hello-issuer 7502 "$scratch/hello-deltas/gov-4.json" hello-09-revoke-alpha.log
measure_hello_propagation hello-d-rev-alpha 7504 "$output/hello-d-after-alpha-revoke.state" 4 revoke_alpha

python3 "$lab/hello-client.py" sign-op \
  --key "$scratch/hello-keys/alice.pem" --op-seq 5 --gov-seq 4 \
  --kind scoped_publish --resource resource:alpha \
  --payload "Retry resource:alpha after revocation." \
  --out "$scratch/hello-deltas/op-5-alpha-retry.json"
expect_hello_reject alice 7504 "$scratch/hello-deltas/op-5-alpha-retry.json" hello-09-alpha-retry-rejected.log

python3 "$lab/hello-client.py" sign-op \
  --key "$scratch/hello-keys/alice.pem" --op-seq 6 --gov-seq 4 \
  --kind scoped_publish --resource resource:control \
  --payload "Preserved control grant entry. Run $run_id." \
  --out "$scratch/hello-deltas/op-6-control.json"
submit_hello_update alice 7502 "$scratch/hello-deltas/op-6-control.json" hello-09-control-ok.log
fetch_hello hello-d-control 7504 "$output/hello-d-after-control.state" --min-gov-seq 4 --require-resource resource:control
record 'Test 09: Revoked resource:alpha, rejected post-revocation retry at D and verified preserved resource:control.'

# 07 Membership authorization (revoke Alice via B, reject post-revocation op at D, standalone Ed25519 persists)
python3 "$lab/hello-client.py" sign-gov \
  --key "$scratch/hello-keys/issuer.pem" --seq 5 --action revoke-member \
  --member-pub-hex "$alice_pub" \
  --out "$scratch/hello-deltas/gov-5.json"
submit_hello_update hello-issuer 7502 "$scratch/hello-deltas/gov-5.json" hello-07-revoke-member.log
measure_hello_propagation hello-d-rev-member 7504 "$output/hello-final-replacement.state" 5 revoke_member

python3 "$lab/hello-client.py" sign-op \
  --key "$scratch/hello-keys/alice.pem" --op-seq 7 --gov-seq 5 \
  --kind member_entry --resource member:entry \
  --payload "Post-revocation member attempt." \
  --out "$scratch/hello-deltas/op-7-post-revoke.json"
expect_hello_reject alice 7504 "$scratch/hello-deltas/op-7-post-revoke.json" hello-07-post-revoke-rejected.log

python3 "$lab/hello-client.py" check-state \
  --state "$output/hello-final-replacement.state" \
  --min-gov-seq 5 --min-ops 4 \
  --require-resource member:entry \
  --require-resource resource:alpha \
  --require-resource correspondence:bob \
  --require-resource resource:control \
  --forbid-resource resource:beta

challenge="CW-IDENTITY-CHALLENGE|$run_id"
alice_challenge_sig=$(python3 "$lab/hello-client.py" sign-challenge \
  --key "$scratch/hello-keys/alice.pem" --challenge "$challenge")
python3 "$lab/hello-client.py" verify-identity \
  --pub-hex "$alice_pub" --challenge "$challenge" --sig-hex "$alice_challenge_sig" \
  > "$output/hello-07-identity-persists.log"
record 'Test 07: Freenet contract rejected post-revocation member op at D while Alice standalone Ed25519 identity signature still verified.'

kill -9 "${pids[hello-d-sub]}" 2>/dev/null || true
wait "${pids[hello-d-sub]}" 2>/dev/null || true
unset 'pids[hello-d-sub]'

record 'Freenet experiment completed.'
