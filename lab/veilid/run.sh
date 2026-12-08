#!/usr/bin/env bash
# Run only the upstream local signed-bootstrap record trials.
set -euo pipefail
revision=759da70be95497cfaa2e0bb8c122b16c8cac449e
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
git init -q source
git -C source fetch --quiet --depth 1 https://gitlab.com/veilid/veilid.git "$revision"
git -C source checkout --quiet --detach FETCH_HEAD
cd source
test "$(git rev-parse HEAD)" = "$revision"
export CARGO_PROFILE_TEST_DEBUG=0 CARGO_PROFILE_DEV_DEBUG=0
cargo test --locked -j 4 -p veilid-server --bin veilid-server --no-run --message-format=json > "$work/build.jsonl"
testbin=$(jq -ers '[.[] | select(.reason=="compiler-artifact" and .target.name=="veilid-server" and .profile.test and .executable) | .executable] | last' "$work/build.jsonl")
unshare --user --map-root-user --net bash -euc '
  ip link set lo up
  ip link add lan0 type dummy
  ip address add 192.0.2.2/24 dev lan0
  ip link set lan0 up
  ip -brief address
  test -z "$(ip route show default)"
  if ip route get 1.1.1.1 >/dev/null 2>&1; then exit 1; fi
  prefix=tests::bootstrap_records::tests
  for name in serves_configured_records serves_configured_records_bypassing_bootstrap; do
    trial="$prefix::$name"
    "$1" --list | grep -Fx "$trial: test" >/dev/null
    "$1" --exact "$trial"
  done
' _ "$testbin"
