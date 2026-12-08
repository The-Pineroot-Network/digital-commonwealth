#!/usr/bin/env bash
set -euo pipefail
work=$1
lab_dir=$2
bootstrap=127.0.0.1:49739
unavailable_bootstrap=127.0.0.1:49740

dump_diagnostics() {
  local rc=$?
  trap - EXIT
  if (( rc != 0 )); then
    printf 'runtime-experiment.sh failed with exit code %d\n' "$rc" >&2
    for f in "$work"/*.log "$work"/*.jsonl "$work"/*/.config/pear/pear.log; do
      if [[ -f $f ]]; then
        printf '=== %s ===\n' "$f" >&2
        tail -n 100 -- "$f" >&2 || true
      fi
    done
  fi
  exit "$rc"
}
trap dump_diagnostics EXIT

ip link set lo up
ip -j link show | jq -e 'map(.ifname) == ["lo"]' > /dev/null
for family in -4 -6; do
  ip -j "$family" route show | jq -e 'length == 0' > /dev/null
done
printf '%s\n' '{"step":"isolation","interfaces":["lo"],"ipv4Routes":0,"ipv6Routes":0}'
cd -- "$work"

pear_cli() {
  local profile=$1
  shift
  HOME="$work/$profile" XDG_CONFIG_HOME="$work/$profile/.config" \
    "$work/pear" "$@"
}

wait_for_log() {
  local file=$1 pattern=$2
  for ((attempt = 0; attempt < 100; attempt++)); do
    if grep -Fq -- "$pattern" "$file"; then return; fi
    sleep 0.1
  done
  cat "$file" >&2
  return 1
}

verify_tamper_control() {
  local profile=$1 destination=$2 target=$3
  local copy_dir="$work/tampered-$profile"
  rm -rf -- "$copy_dir"
  cp -a -- "$destination" "$copy_dir"
  node -e '
    const fs = require("node:fs");
    const p = process.argv[1];
    const buf = fs.readFileSync(p);
    buf[0] ^= 0x01;
    fs.writeFileSync(p, buf);
  ' "$copy_dir/$target"
  local tamper_rc=0
  (
    cd -- "$copy_dir"
    sha256sum --check --status "$work/expected.sha256"
  ) || tamper_rc=$?
  rm -rf -- "$copy_dir"
  if (( tamper_rc == 0 )); then
    printf 'Modified-copy verification control unexpectedly passed\n' >&2
    exit 1
  fi
  jq -nc --arg profile "$profile" --arg target "$target" --argjson exitCode "$tamper_rc" \
    '{step:"modified-copy-control", profile:$profile, target:$target, mutatedBytes:1, sha256CheckExitCode:$exitCode, rejected:true}'
}

check_install() {
  local profile=$1 destination=$2 transcript=$3 tamper_control=${4:-false}
  [[ -z $(find "$work/$profile" -mindepth 1 -print -quit) ]]
  [[ -z $(find "$destination" -mindepth 1 -print -quit) ]]
  pear_cli "$profile" install "$link" --dht-bootstrap "$bootstrap" \
    --to "$destination" --timeout 10 --json > "$transcript"
  jq -esc --arg profile "$profile" --arg versionLink "$version_link" '
    [ .[] | select(.tag == "app") | .data ] as $targets
    | ([ $targets[].app ] | sort) as $names
    | [ .[] | select(.tag == "final") | .data ] as $final
    | select($names == ["bare", "commonwealth-hello.js"])
    | select($targets | all(.verlink == $versionLink))
    | select($final == [{success:true, installed:2, exists:[]}])
    | {step:"clean-install", profile:$profile, initiallyEmpty:true, versionLink:$versionLink, targets:$names}
  ' "$transcript"
  if [[ $tamper_control == true ]]; then
    verify_tamper_control "$profile" "$destination" commonwealth-hello.js
  fi
  (
    cd -- "$destination"
    sha256sum --check --status "$work/expected.sha256"
    output=$(./bare ./commonwealth-hello.js)
    [[ $output == 'Hello, Commonwealth. v1.40.0' ]]
    jq -nc --arg profile "$profile" --arg output "$output" \
      '{step:"verified-payload", profile:$profile, sha256Matched:true, output:$output}'
  )
  grep -F 'DHT bootstrap set' "$work/$profile/.config/pear/pear.log" | grep -Fq 'port: 49739'
}

mkdir publisher blocked replica fresh installed-replica installed-fresh blocked-output
node "$lab_dir/node_modules/hyperdht/bin.js" --bootstrap --host 127.0.0.1 --port 49739 \
  > bootstrap.log 2>&1 &
wait_for_log bootstrap.log 'Fully started Hyperswarm DHT bootstrap node'
jq -nc --arg address "$bootstrap" '{step:"bootstrap", address:$address}'

pear_cli publisher --dht-bootstrap "$bootstrap" touch --json > touch.jsonl
link=$(jq -esr '[.[] | select(.tag == "final" and .data.success).data.link] | .[0]' touch.jsonl)
pear_cli publisher stage "$link" "$work/source" --json > stage.jsonl
jq -es 'any(.tag == "final" and .data.success)' stage.jsonl > /dev/null
version_link=$(jq -esr '[.[] | select(.tag == "addendum").data.verlink] | .[0]' stage.jsonl)
rm -r -- "$work/source"
jq -nc --arg link "$link" --arg versionLink "$version_link" \
  '{step:"staged", link:$link, versionLink:$versionLink, sourceRemoved:true}'
pear_cli publisher seed "$link" --no-tty --json > publisher-seed.jsonl 2>&1 &
publisher_seed=$!
wait_for_log publisher-seed.jsonl '"tag":"announced"'
printf '%s\n' '{"step":"publisher-announced"}'

pear_cli blocked --dht-bootstrap "$unavailable_bootstrap" versions --json > blocked-versions.jsonl
jq -esc '[.[] | select(.tag == "runtimes") | {step:"pear-runtime", versions:.data}] | .[0]' blocked-versions.jsonl
if pear_cli blocked install "$link" --dht-bootstrap "$bootstrap" \
  --to "$work/blocked-output" --timeout 2 --json > blocked-install.jsonl; then
  printf 'The bootstrap control unexpectedly succeeded\n' >&2
  exit 1
fi
[[ -z $(find blocked-output -mindepth 1 -print -quit) ]]
grep -F 'DHT bootstrap set' blocked/.config/pear/pear.log | grep -Fq 'port: 49740'
jq -esc --arg active "$unavailable_bootstrap" --arg requested "$bootstrap" '
  [.[] | select(.tag == "error" and .data.code == "ERR_NETWORK_TIMEOUT")
  | {step:"warm-sidecar-control", activeBootstrap:$active, requestedBootstrap:$requested, error:.data.code}] | .[0]
' blocked-install.jsonl

check_install replica "$work/installed-replica" "$work/install-replica.jsonl"
pear_cli publisher sidecar shutdown > publisher-shutdown.log
# The seed client may report IPC closure as the sidecar shuts down.
wait "$publisher_seed" || true
rm -r -- "$work/publisher" "$work/installed-replica"
printf '%s\n' '{"step":"publisher-retired","publisherStoreRemoved":true,"replicaInstalledFilesRemoved":true}'

pear_cli replica seed "$link" --no-tty --json > replica-seed.jsonl 2>&1 &
wait_for_log replica-seed.jsonl '"tag":"announced"'
printf '%s\n' '{"step":"retained-replica-announced"}'
check_install fresh "$work/installed-fresh" "$work/install-fresh.jsonl" true
jq -Rn '[inputs | split("  ") | {key:.[1], value:.[0]}] | from_entries | {step:"result", cleanInstalls:2, originalPublisherRemoved:true, modifiedCopyRejected:true, fileSha256:.}' \
  < "$work/expected.sha256"
