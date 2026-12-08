# Veilid signed bootstrap records

**Status** · Disposable Round 3 component experiment. No foundation or production deployment has been selected.

**Companion documents** · [Common acceptance specification](../../tests/README.md) · [Experimental record](../../results/veilid/README.md) · [GitHub Actions workflow](../../.github/workflows/veilid.yml)

## Reproduce

Use x86-64 Linux with the Rust compiler, Cargo, a native build toolchain (`clang`, D-Bus and OpenSSL development headers), Git, `jq`, `iproute2`, `getent` and unprivileged user, network and mount namespaces enabled. Provisioning needs internet access to fetch the pinned Veilid v0.5.8 source at commit `759da70be95497cfaa2e0bb8c122b16c8cac449e` and build from its `Cargo.lock`. [Pinned upstream fixture](https://gitlab.com/veilid/veilid/-/blob/759da70be95497cfaa2e0bb8c122b16c8cac449e/veilid-server/src/tests/bootstrap_records.rs)

```bash
bash lab/veilid/run.sh
```

The runner emits `summary:` lines covering the pinned revision, crate version, host kernel, toolchain versions, isolation controls and per-test results.

## Isolation and routing configuration

After building the `veilid-server` test binary, `lab/veilid/run.sh` enters a new user, network and mount namespace via `unshare --user --map-root-user --net --mount`. It checks that the new network namespace starts with only the loopback interface `lo` and no physical or host interfaces. Inside the private mount namespace it bind-mounts an empty file over `/etc/resolv.conf` and `hosts: files` over `/etc/nsswitch.conf`, then verifies that `getent ahosts example.com` and `getent ahosts bootstrap.invalid` both fail with non-zero exit status.

The script then brings up `lo` and adds a synthetic kernel `dummy` interface `lan0` with address `192.168.100.2/24` and default route `default via 192.168.100.1 dev lan0`. This disclosure reflects two requirements in the pinned Veilid `759da70be95497cfaa2e0bb8c122b16c8cac449e` implementation:

- `veilid-core` requires at least one globally enabled address family to start the `PublicInternet` routing domain (`No PublicInternet routing domain support` otherwise). Without a global IPv6 address, `NetworkState::make_address_config` sets `ipv4_global` only when a non-loopback IPv4 interface is present and netlink reports an IPv4 default gateway (`destination_prefix_length == 0` with a gateway address).
- `LocalNetworkRoutingDomainDetail::set_interface_addresses` retains only interface prefixes classified as local (such as RFC 1918 private space). RFC 5737 documentation addresses (`192.0.2.0/24`) are excluded from both `PublicInternet` and `LocalNetwork`, which causes incoming `B01T` packets to be dropped for lacking a routing domain.

Because `lan0` is a kernel `dummy` blackhole device in a fresh network namespace with no `veth`, tunnel or physical link, no packet can leave the isolated kernel namespace.

## Scope of the trial

The script executes two local native tests from `veilid-server`:

- `tests::bootstrap_records::tests::serves_configured_records` mints a signed v1 bootstrap record with an unresolvable host (`bootstrap.invalid`), configures `bootstrap: []` and `bootstrap_records`, attaches the serving node and verifies identical `B01T` record replies over UDP and TCP.
- `tests::bootstrap_records::tests::serves_configured_records_bypassing_bootstrap` runs the same exchange with `bootstrap: ['bootstrap.invalid']` to verify that configured records are served without consulting DNS or external bootstrap nodes.

This is a component-level trial for signed bootstrap record exchange. Multi-node DHT storage, founder loss and application layers are outside this fixture and remain untested here.

**A bootstrap response is one step in joining a network.**
