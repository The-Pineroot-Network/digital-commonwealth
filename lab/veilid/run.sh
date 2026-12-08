#!/usr/bin/env bash
# Run the pinned Veilid v0.5.8 bootstrap-record and isolated multi-node DHT/crypto trials.
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
revision=759da70be95497cfaa2e0bb8c122b16c8cac449e

if [ -z "${TMPDIR:-}" ] && [ "$(df -Pk /tmp | awk 'NR==2 {print $4}')" -lt 8388608 ] && [ -d /var/tmp ]; then
  export TMPDIR=/var/tmp
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

cd "$work"
git init -q source
git -C source fetch --quiet --depth 1 https://gitlab.com/veilid/veilid.git "$revision"
git -C source checkout --quiet --detach FETCH_HEAD
cd source
test "$(git rev-parse HEAD)" = "$revision"

cp "$script_dir/trial.rs" veilid-server/src/tests/multi_node_dht.rs
printf 'mod multi_node_dht;\n' >> veilid-server/src/tests/mod.rs

veilid_version=$(sed -n 's/^version = "\([^"]*\)"/\1/p' veilid-server/Cargo.toml | head -n 1)
rustc_version=$(rustc --version)
cargo_version=$(cargo --version)
outer_mnt=$(readlink /proc/self/ns/mnt)
outer_net=$(readlink /proc/self/ns/net)

export CARGO_PROFILE_TEST_DEBUG=0 CARGO_PROFILE_DEV_DEBUG=0
cargo test --locked -j 4 -p veilid-server --bin veilid-server --no-run --message-format=json > "$work/build.jsonl"
testbin=$(jq -ers '[.[] | select(.reason=="compiler-artifact" and .target.name=="veilid-server" and .profile.test and .executable) | .executable] | last' "$work/build.jsonl")

mkdir -p "$work/rt"
export TMPDIR="$work/rt"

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
  cat > "$nstmp/hosts" <<EOF
127.0.0.1 localhost
::1 localhost
172.32.10.2 founder-a-dual.local
2600:100:10::2 founder-a-dual.local
172.32.11.2 survivor-b-dual.local
2600:100:11::2 survivor-b-dual.local
172.32.12.2 survivor-c-dual.local
2600:100:12::2 survivor-c-dual.local
172.32.14.2 peer-e-dual.local
2600:100:14::2 peer-e-dual.local
172.32.15.2 peer-f-dual.local
2600:100:15::2 peer-f-dual.local
172.32.16.2 peer-g-dual.local
2600:100:16::2 peer-g-dual.local
EOF
  mount --bind "$nstmp/resolv.conf" /etc/resolv.conf
  mount --bind "$nstmp/nsswitch.conf" /etc/nsswitch.conf
  mount --bind "$nstmp/hosts" /etc/hosts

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

  # Veilid requires a non-loopback interface and default gateway per address family
  # to start PublicInternet, and PublicInternetRoutingDomainDetail retains only
  # globally classified addresses on distinct primary prefixes; dummy drops all
  # outbound frames inside the isolated network namespace.
  ip link set lo up
  ip link add lan0 type dummy
  ip address add 192.168.100.2/24 dev lan0
  for i in 9 10 11 12 13 14 15 16; do
    ip address add "172.32.$i.2/24" dev lan0
  done
  for i in 10 11 12 14 15 16; do
    ip -6 address add "2600:100:$i::2/64" dev lan0 nodad
  done
  ip link set lan0 up
  ip route add default via 192.168.100.1 dev lan0
  ip -6 route add default via 2600:100:10::1 dev lan0

  test "$(ip -o link show | wc -l)" -eq 2
  ip -d link show dev lan0 | grep -qw dummy

  printf "summary: veilid_revision=%s\n" "$revision"
  printf "summary: veilid_server_version=%s\n" "$veilid_version"
  printf "summary: host_kernel=%s\n" "$(uname -srmo)"
  printf "summary: rustc_version=%s\n" "$rustc_version"
  printf "summary: cargo_version=%s\n" "$cargo_version"
  printf "summary: isolation_namespaces=user,net,mnt\n"
  printf "summary: isolation_interfaces=lo,lan0(dummy)\n"
  printf "summary: isolation_lan0_v4_cidrs=192.168.100.2/24,172.32.{9..16}.2/24\n"
  printf "summary: isolation_lan0_v6_cidrs=2600:100:{10,11,12,14,15,16}::2/64\n"
  printf "summary: isolation_default_route=192.168.100.1 dev lan0\n"
  printf "summary: isolation_default_route_v6=2600:100:10::1 dev lan0\n"
  printf "summary: isolation_dns_example_com_exit=%s\n" "$dns_example_status"
  printf "summary: isolation_dns_bootstrap_invalid_exit=%s\n" "$dns_invalid_status"

  ip -brief address
  ip route
  ip -6 route

  for trial in \
    tests::bootstrap_records::tests::serves_configured_records \
    tests::bootstrap_records::tests::serves_configured_records_bypassing_bootstrap \
    tests::multi_node_dht::tests::multi_node_dht_and_crypto
  do
    "$testbin" --list | grep -Fx "$trial: test" >/dev/null
    "$testbin" --exact --nocapture "$trial"
    printf "summary: test_result %s=PASS\n" "$trial"
  done
' _ "$testbin" "$revision" "$veilid_version" "$rustc_version" "$cargo_version" "$outer_mnt" "$outer_net"
