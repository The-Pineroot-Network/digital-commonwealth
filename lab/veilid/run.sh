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

veilid_version=$(sed -n 's/^version = "\([^"]*\)"/\1/p' veilid-server/Cargo.toml | head -n 1)
rustc_version=$(rustc --version)
cargo_version=$(cargo --version)
outer_mnt=$(readlink /proc/self/ns/mnt)
outer_net=$(readlink /proc/self/ns/net)

export CARGO_PROFILE_TEST_DEBUG=0 CARGO_PROFILE_DEV_DEBUG=0
cargo test --locked -j 4 -p veilid-server --bin veilid-server --no-run --message-format=json > "$work/build.jsonl"
testbin=$(jq -ers '[.[] | select(.reason=="compiler-artifact" and .target.name=="veilid-server" and .profile.test and .executable) | .executable] | last' "$work/build.jsonl")

unshare --user --map-root-user --net --mount bash -euc '
  testbin=$1
  revision=$2
  veilid_version=$3
  rustc_version=$4
  cargo_version=$5
  outer_mnt=$6
  outer_net=$7

  test "$(readlink /proc/self/ns/mnt)" != "$outer_mnt"
  test "$(readlink /proc/self/ns/net)" != "$outer_net"
  test "$(ip -o link show | wc -l)" -eq 1
  test -d /sys/class/net/lo

  nstmp=$(mktemp -d)
  trap '\''rm -rf -- "$nstmp"'\'' EXIT
  : > "$nstmp/resolv.conf"
  printf "hosts: files\n" > "$nstmp/nsswitch.conf"
  mount --bind "$nstmp/resolv.conf" /etc/resolv.conf
  mount --bind "$nstmp/nsswitch.conf" /etc/nsswitch.conf

  if getent ahosts example.com >/dev/null 2>&1; then
    echo "Conventional DNS unexpectedly resolved example.com" >&2
    exit 1
  else
    dns_example_status=$?
  fi
  if getent ahosts bootstrap.invalid >/dev/null 2>&1; then
    echo "Conventional DNS unexpectedly resolved bootstrap.invalid" >&2
    exit 1
  else
    dns_invalid_status=$?
  fi

  # Veilid requires a non-loopback RFC 1918 address and IPv4 default gateway
  # to start both LocalNetwork and PublicInternet routing domains; dummy drops
  # all outbound frames inside the isolated network namespace.
  ip link set lo up
  ip link add lan0 type dummy
  ip address add 192.168.100.2/24 dev lan0
  ip link set lan0 up
  ip route add default via 192.168.100.1 dev lan0

  test "$(ip -o link show | wc -l)" -eq 2
  ip -d link show dev lan0 | grep -qw dummy

  printf "summary: veilid_revision=%s\n" "$revision"
  printf "summary: veilid_server_version=%s\n" "$veilid_version"
  printf "summary: host_kernel=%s\n" "$(uname -srmo)"
  printf "summary: rustc_version=%s\n" "$rustc_version"
  printf "summary: cargo_version=%s\n" "$cargo_version"
  printf "summary: isolation_namespaces=user,net,mnt\n"
  printf "summary: isolation_interfaces=lo,lan0(dummy)\n"
  printf "summary: isolation_lan0_cidr=192.168.100.2/24\n"
  printf "summary: isolation_default_route=192.168.100.1 dev lan0\n"
  printf "summary: isolation_dns_example_com_exit=%s\n" "$dns_example_status"
  printf "summary: isolation_dns_bootstrap_invalid_exit=%s\n" "$dns_invalid_status"

  ip -brief address
  ip route

  prefix=tests::bootstrap_records::tests
  for name in serves_configured_records serves_configured_records_bypassing_bootstrap; do
    trial="$prefix::$name"
    "$testbin" --list | grep -Fx "$trial: test" >/dev/null
    "$testbin" --exact "$trial"
    printf "summary: test_result %s=PASS\n" "$trial"
  done
' _ "$testbin" "$revision" "$veilid_version" "$rustc_version" "$cargo_version" "$outer_mnt" "$outer_net"
