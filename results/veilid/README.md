# Veilid experimental record

**Status** · Round 3 component evidence recorded on 8 December 2026 UTC. No foundational technology has been selected.

**Companion documents** · [Lab procedure](../../lab/veilid/README.md) · [Multi-node trial source](../../lab/veilid/trial.rs) · [Common acceptance specification](../../tests/README.md) · [05 — Round 3 Experimental Research](../../research/digital-commonwealth-round-3-research.md) · [Component license inventory](../../research/component-licenses.md)

## 1. Environment and isolation

The trial ran via `bash lab/veilid/run.sh` on 8 December 2026 UTC on x86-64 Arch Linux (`Linux 7.3.5-arch1-1 x86_64 GNU/Linux`). It used `rustc 1.90.0 (1159e78c4 2025-09-14)` and `cargo 1.90.0 (840b83a10 2025-07-30)`. Provisioning fetched Veilid `v0.5.8` at pinned commit `759da70be95497cfaa2e0bb8c122b16c8cac449e` and verified `HEAD`. It copied [the local multi-node trial](../../lab/veilid/trial.rs) into `veilid-server/src/tests/` and built the `veilid-server` test binary with `Cargo.lock` locked in `59.82 s`. All three trials completed with exit status `0` in `1m 37.26 s` total wall-clock time. The [GitHub Actions workflow](../../.github/workflows/veilid.yml) also targets `ubuntu-22.04` and retains `veilid-round3.log`. [Pinned upstream bootstrap fixture](https://gitlab.com/veilid/veilid/-/blob/759da70be95497cfaa2e0bb8c122b16c8cac449e/veilid-server/src/tests/bootstrap_records.rs)

After compilation, [the runner script](../../lab/veilid/run.sh) entered an isolated user, network and mount namespace (`unshare --user --map-root-user --net --mount`) containing only `lo` and no host or physical network interfaces. Inside the private mount namespace, it bind-mounted an empty file over `/etc/resolv.conf`, `hosts: files` over `/etc/nsswitch.conf` and a local `/etc/hosts` containing only `localhost` plus six `*-dual.local` socket-bind entries. It then confirmed `getent ahosts example.com` and `getent ahosts bootstrap.invalid` both returned exit status `2`. Inside the test process, `ToSocketAddrs` for `example.com:80` also failed.

The harness brought up `lo`, created one kernel `dummy` interface `lan0` and configured:

- `192.168.100.2/24` with `default via 192.168.100.1 dev lan0` for `LocalNetwork` and `NetworkState::make_address_config` IPv4 default-gateway detection. Earlier `192.0.2.0/24` trials failed because `PublicInternet` and `LocalNetwork` both drop RFC 5737 documentation prefixes.
- Distinct global-classified IPv4 `/24` prefixes (`172.32.{9..16}.2/24`) on `lan0`. `storage_manager` requires `RoutingDomain::PublicInternet`. `PublicInternetRoutingDomainDetail::can_contain_address` accepts only `Address::is_global()`. Linux netlink flags secondary addresses in a shared `/24` with `IFA_F_SECONDARY` (`0x01`), which `veilid-tools` filters as `IFA_F_TEMPORARY`.
- Six distinct IPv6 `/64` prefixes (`2600:100:{10,11,12,14,15,16}::2/64 nodad`) with `default via 2600:100:10::1 dev lan0`. `RelayRequirements::new` requires ordering coverage for both `IPV4` and `IPV6` (`AddressTypeSet::all()`). `route_allocate.rs` rejects 2-hop safety routes whose hops share a relay ID. Giving the six initial nodes UDP, TCP and WS listeners on distinct dual-stack addresses allowed relay-free attachment. Pure-IPv4 empty client `fresh-d` (`172.32.13.2`, no `/etc/hosts` entry) attached via one relay-free survivor.

Because `lan0` is a kernel `dummy` blackhole device in a fresh network namespace with no external link, no packet leaves the isolated kernel namespace.

## 2. Observations

| Trial | Observed result | Elapsed |
|---|---|---:|
| `tests::bootstrap_records::tests::serves_configured_records` | Minted a signed v1 bootstrap record naming `bootstrap.invalid` and set `bootstrap: []` plus `bootstrap_records`. Attached the serving node and verified matching `B01T` replies over UDP and TCP (`ok`). | 4.30 s |
| `tests::bootstrap_records::tests::serves_configured_records_bypassing_bootstrap` | Executed the same mint, serve and UDP/TCP `B01T` verification with `bootstrap: ['bootstrap.invalid']` (`ok`). | 4.30 s |
| `tests::multi_node_dht::tests::multi_node_dht_and_crypto` | Formed a six-node isolated `PublicInternet` network (`founder-a`, `survivor-b`, `survivor-c`, `peer-e`, `peer-f`, `peer-g`) via numeric signed `bootstrap_records`. Restarted `survivor-b` with preserved state and created and replicated a signed `Commonwealth Hello` DHT record. Exported Alice's VLD0 keypair to `survivor-c` and verified a fresh challenge signature at `survivor-b`. Stored a VLD0 `cached_dh` + `encrypt_aead` + `sign` payload and confirmed `survivor-c` `remote_record_store` held only `EncryptedValueData` (`Local Subkey Info: Subkey not available`). An unrelated operator failed `decrypt_aead`. Bob verified and decrypted the message. Shut down `founder-a`, deleted its stores and wrote a post-founder update via `survivor-b`. Started empty-store IPv4 client `fresh-d` bootstrapping only off `survivor-b` and `survivor-c`, then verified pre- and post-founder subkeys with `force_refresh = true` (`ok`). | 27.08 s |

In Veilid `v0.5.8`, `PublicInternetRoutingDomainController::nodes_needed` hardcodes `MIN_BOOTSTRAP_CONNECTIVITY_PEERS = 4` and default `VeilidConfigInternalDHT` uses `set_value_count = 5` and `get_value_count = 3`. With fewer than five concurrent nodes, `public_internet_ready` and `storage_manager::dht_is_online()` never become true. Six initial nodes enabled five survivors to remain above `MIN_BOOTSTRAP_CONNECTIVITY_PEERS` during `founder-a` shutdown and fresh-client join without altering upstream defaults.

## 3. Acceptance scope

| ID | Status | Boundary |
|---|---|---|
| 01 Independent deployment | Partial | Six initial nodes and empty client `fresh-d` ran with separate namespaces, directories, node VLD0 keypairs, ports and IP prefixes on one host. `survivor-b` restarted without error with preserved state. Multi-operator administration across distinct hosts was not exercised. |
| 02 DNS independence | Partial | `B01T` exchange, six-node peering, DHT operations and fresh-client bootstrap succeeded with empty `/etc/resolv.conf` and `hosts: files` `/etc/nsswitch.conf`. Lookups via `getent ahosts` and `ToSocketAddrs` failed for `example.com` and `bootstrap.invalid`. A DNS-enabled baseline was not run. The six initial nodes used local `/etc/hosts` entries only for multi-address dual-stack socket binding while `fresh-d` used numeric IPv4 only. |
| 03 Bootstrap independence | Partial | Locally signed v1 `bootstrap_records` and direct UDP `B01T` bootstrapping from `survivor-b` and `survivor-c` into empty-store `fresh-d` succeeded without external bootstrap servers. Full member enrollment and authorization layers were not exercised. |
| 04 Founding node failure | Partial | `founder-a` shut down (`api.shutdown().await`), its storage directories were deleted and its closed TCP port was confirmed. `survivor-b` wrote a post-founder subkey update. `fresh-d` joined via `survivor-b` and `survivor-c` and read both pre- and post-founder values. All processes shared one host kernel instead of separate operator infrastructure. |
| 05 Portable identity | Partial | Alice generated a VLD0 keypair and signed `Commonwealth Hello` written via `founder-a`. She exported the keypair to `survivor-c`, signed a fresh challenge and verified it at `survivor-b` alongside a tampered-payload negative check. Device compromise exposure, key rotation and membership linkage were not exercised. |
| 06 Encrypted correspondence | Partial | Alice encrypted and signed a unique payload for Bob using VLD0 `cached_dh`, `encrypt_aead` and `sign` stored in DHT. `survivor-c` `remote_record_store` (`record info`) exposed only `EncryptedValueData` without plaintext. An unrelated operator failed `decrypt_aead`. Bob verified and decrypted the message. Long-term key custody and traffic metadata across distinct hosts were not exercised. |
| 08 Application development | Partial | Custom Rust fixture [trial.rs](../../lab/veilid/trial.rs) compiled against the pinned `veilid-core` / `veilid-server` workspace (`Cargo.lock` locked) and exercised node, DHT and VLD0 APIs. Independent authoring and deployment by an unrelated developer were not exercised. |
| 11 Data continuity | Partial | Pre-founder and post-founder signed DHT subkeys replicated across survivors. Fresh client `fresh-d` retrieved them with `force_refresh = true` after `founder-a` stopped and its stores were deleted. Long-term retention and cross-host durability were not exercised. |

This record provides Partial component evidence for tests 01, 02, 03, 04, 05, 06, 08 and 11. Tests 07 (Membership authorization), 09 (Scoped permissions), 10 (Independent distribution) and 12 (Member usability) remain Untested because Veilid `v0.5.8` provides transport, routing, DHT and cryptographic primitives without application-level membership, authorization or user-facing flows. The [component license inventory](../../research/component-licenses.md) records the Mozilla Public License 2.0 inspection for Veilid `v0.5.8` separately from these functional trials.

**Six isolated nodes sustained signed and encrypted DHT state past founder shutdown.**
