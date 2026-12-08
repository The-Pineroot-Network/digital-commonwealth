# Veilid Round 3 local validation

**Status** · Disposable Round 3 component experiment. No foundation or production deployment has been selected.

**Companion documents** · [Common acceptance specification](../../tests/README.md) · [Experimental record](../../results/veilid/README.md) · [GitHub Actions workflow](../../.github/workflows/veilid.yml)

## Reproduce

Use x86-64 Linux with the Rust compiler, Cargo, a native build toolchain (`clang`, D-Bus and OpenSSL development headers), Git, `jq`, `iproute2`, `getent` and unprivileged user, network and mount namespaces enabled. Provisioning needs internet access to fetch the pinned Veilid v0.5.8 source at commit `759da70be95497cfaa2e0bb8c122b16c8cac449e` and build from its `Cargo.lock` with [the multi-node trial source](./trial.rs) copied into the disposable workspace's `veilid-server` test module. [Pinned upstream bootstrap fixture](https://gitlab.com/veilid/veilid/-/blob/759da70be95497cfaa2e0bb8c122b16c8cac449e/veilid-server/src/tests/bootstrap_records.rs)

```bash
bash lab/veilid/run.sh
```

The runner emits `summary:` lines covering the pinned revision, crate version, host kernel, toolchain versions, isolation controls, node readiness milestones and per-test results.

## Isolation and routing configuration

After building the `veilid-server` test binary with `Cargo.lock` locked, [the runner script](./run.sh) enters a new user, network and mount namespace via `unshare --user --map-root-user --net --mount`. It checks that the new network namespace starts with only the loopback interface `lo` and no physical or host interfaces. Inside the private mount namespace it bind-mounts an empty file over `/etc/resolv.conf`, `hosts: files` over `/etc/nsswitch.conf` and a local `/etc/hosts` containing only `localhost` and the six `*-dual.local` dual-stack socket-bind aliases, then verifies that `getent ahosts example.com` and `getent ahosts bootstrap.invalid` both fail with non-zero exit status. The Rust trial also checks that `ToSocketAddrs` for `example.com:80` fails inside the test process.

The script brings up `lo`, adds a synthetic kernel `dummy` interface `lan0` and configures addresses and default routes required by the pinned Veilid `759da70be95497cfaa2e0bb8c122b16c8cac449e` implementation:

- `192.168.100.2/24` with `default via 192.168.100.1 dev lan0`, because `NetworkState::make_address_config` sets `ipv4_global` only when a non-loopback IPv4 interface and default gateway exist and `LocalNetworkRoutingDomainDetail` retains only local prefixes (such as RFC 1918 space) while dropping RFC 5737 documentation space (`192.0.2.0/24`).
- Distinct global-classified IPv4 `/24` prefixes (`172.32.{9..16}.2/24`) on `lan0`, because `storage_manager` operates exclusively on `RoutingDomain::PublicInternet`, `PublicInternetRoutingDomainDetail::can_contain_address` accepts only `Address::is_global()` and Linux netlink sets `IFA_F_SECONDARY` (`0x01`) on secondary addresses in a shared `/24`, which `veilid-tools` treats as `IFA_F_TEMPORARY` and omits from `interface_addresses`. Separate `/24` prefixes also give every node a distinct IP block for `is_on_same_ipblock` and `AddressFilter`.
- Six distinct IPv6 `/64` prefixes (`2600:100:{10,11,12,14,15,16}::2/64 nodad`) with `default via 2600:100:10::1 dev lan0`, because `RelayRequirements::new` checks ordering coverage across all `AddressTypeSet::all()` (`IPV4` and `IPV6`) and `route_allocate.rs` rejects 2-hop safety routes whose hops share a relay. Giving the six initial nodes UDP, TCP and WS listeners on distinct dual-stack addresses lets them reach `ReadyToPublish` without relays, while pure-IPv4 clean client `fresh-d` (`172.32.13.2`, no `/etc/hosts` alias) attaches cleanly through one survivor.

Because `lan0` is a kernel `dummy` blackhole device in a fresh network namespace with no `veth`, tunnel or physical link, no packet can leave the isolated kernel namespace.

## Scope of the trial

The runner executes three tests in the isolated namespace:

- `tests::bootstrap_records::tests::serves_configured_records`: mints a signed v1 bootstrap record with an unresolvable host (`bootstrap.invalid`), configures `bootstrap: []` and `bootstrap_records`, attaches the serving node and verifies identical `B01T` replies over UDP and TCP.
- `tests::bootstrap_records::tests::serves_configured_records_bypassing_bootstrap`: runs the same exchange with `bootstrap: ['bootstrap.invalid']` to verify that configured records are served without consulting DNS or external bootstrap nodes.
- `tests::multi_node_dht::tests::multi_node_dht_and_crypto`: runs a six-node initial Veilid network (`founder-a`, `survivor-b`, `survivor-c`, `peer-e`, `peer-f` and `peer-g`) using numeric v1 `bootstrap_records` and private `network_key_password`, restarts `survivor-b` with preserved stores, writes and replicates a signed `Commonwealth Hello` DHT record from `founder-a`, tests VLD0 key export and signature verification across nodes, sends a VLD0 `cached_dh` + `encrypt_aead` + `sign` private correspondence record and inspects `survivor-c`'s `remote_record_store` plus an unrelated operator decryption failure, shuts down `founder-a` and deletes its stores, writes a post-founder update via `survivor-b` and launches clean IPv4-only client `fresh-d` from empty storage bootstrapping solely off `survivor-b` and `survivor-c` to verify both pre- and post-founder DHT subkeys with `force_refresh = true`.

Veilid `v0.5.8` requires at least four live connectivity peers (`MIN_BOOTSTRAP_CONNECTIVITY_PEERS = 4`) before `PublicInternet` becomes outbound-ready and `dht_is_online()` becomes true, and defaults to `set_value_count = 5`. Six initial nodes allow five survivors to remain above `MIN_BOOTSTRAP_CONNECTIVITY_PEERS` after `founder-a` stops and before `fresh-d` joins without modifying Veilid defaults. Multi-host operator boundaries, invitation-based membership, revocation and member usability remain outside this single-host component fixture.

**Local isolation holds the wire shut while six nodes prove DHT continuity.**
