# Veilid experimental record

**Status** · Round 3 component evidence recorded on 8 December 2026 UTC. No foundational technology has been selected.

**Companion documents** · [Lab procedure](../../lab/veilid/README.md) · [Common acceptance specification](../../tests/README.md) · [05 — Round 3 Experimental Research](../../research/digital-commonwealth-round-3-research.md) · [Component license inventory](../../research/component-licenses.md)

## 1. Environment and isolation

The trial ran via `bash lab/veilid/run.sh` on 8 December 2026 UTC on x86-64 Arch Linux (`Linux 7.3.5-arch1-1 x86_64 GNU/Linux`) using `rustc 1.90.0 (1159e78c4 2025-09-14)` and `cargo 1.90.0 (840b83a10 2025-07-30)`. Provisioning fetched Veilid `v0.5.8` at pinned commit `759da70be95497cfaa2e0bb8c122b16c8cac449e`, verified `HEAD` and built the `veilid-server` test binary with `Cargo.lock` locked. The run completed with exit status `0`. The [GitHub Actions workflow](../../.github/workflows/veilid.yml) also targets `ubuntu-22.04` and retains `veilid-bootstrap.log`. [Pinned upstream fixture](https://gitlab.com/veilid/veilid/-/blob/759da70be95497cfaa2e0bb8c122b16c8cac449e/veilid-server/src/tests/bootstrap_records.rs)

After compilation, `lab/veilid/run.sh` entered an isolated user, network and mount namespace (`unshare --user --map-root-user --net --mount`) containing only `lo` and no host or physical network interfaces. Inside the private mount namespace, it bind-mounted an empty file over `/etc/resolv.conf` and `hosts: files` over `/etc/nsswitch.conf`, then confirmed that `getent ahosts example.com` and `getent ahosts bootstrap.invalid` both returned exit status `2`.

The harness brought up `lo`, created one kernel `dummy` interface `lan0` with RFC 1918 address `192.168.100.2/24` and installed a synthetic IPv4 default route `default via 192.168.100.1 dev lan0`. Two implementation constraints in Veilid `759da70be95497cfaa2e0bb8c122b16c8cac449e` required this interface and route disclosure:

- `veilid-core` checks `NetworkState::make_address_config` before starting `PublicInternet` and rejects startup with `No PublicInternet routing domain support` when no global IPv6 address is present and netlink reports no IPv4 default gateway (`destination_prefix_length == 0` with a gateway IP).
- `LocalNetworkRoutingDomainDetail::set_interface_addresses` retains only addresses classified as local (including RFC 1918 space) and drops RFC 5737 documentation prefixes (`192.0.2.0/24`). Earlier harness trials using `192.0.2.2/24` failed for harness configuration reasons: without a default route `attachment_manager` exited with `No PublicInternet routing domain support`, and with `default via 192.0.2.1` the test failed with `no B01T answer over udp` because incoming flows lacked a matching routing domain.

Because `lan0` is a kernel `dummy` blackhole device in a fresh network namespace with no external link, no packet leaves the isolated kernel namespace.

## 2. Observations

| Trial | Observed result | Elapsed |
|---|---|---:|
| `tests::bootstrap_records::tests::serves_configured_records` | Minted a signed v1 bootstrap record naming `bootstrap.invalid`, configured `bootstrap: []` and `bootstrap_records`, attached the serving node and verified matching `B01T` replies over UDP and TCP (`ok`). | 4.29 s |
| `tests::bootstrap_records::tests::serves_configured_records_bypassing_bootstrap` | Executed the same mint, serve and UDP/TCP `B01T` verification with `bootstrap: ['bootstrap.invalid']` (`ok`). | 4.30 s |

## 3. Acceptance scope

| ID | Status | Boundary |
|---|---|---|
| 02 DNS independence | Partial | Component-level signed `B01T` bootstrap record exchange succeeded over UDP and TCP in a namespace with empty `/etc/resolv.conf`, `hosts: files` `/etc/nsswitch.conf`, failed `getent ahosts` lookups and `bootstrap.invalid` in the record and bootstrap list. A DNS-enabled baseline, full peer join and member operations were not exercised. |
| 03 Bootstrap independence | Partial | Component-level serving of locally signed `bootstrap_records` succeeded over direct UDP and TCP `B01T` requests without external bootstrap servers. Independent client enrollment, multi-node peering and post-bootstrap operations were not exercised. |

This record provides Partial component evidence for tests 02 and 03 only. Tests 01, 04, 05, 06, 07, 08, 09, 10, 11 and 12 remain Untested. Multi-node DHT storage, founder loss and application layers remain Untested. The [component license inventory](../../research/component-licenses.md) records the Mozilla Public License 2.0 inspection for Veilid `v0.5.8` separately from these functional trials.

**Signed bootstrap records were served without DNS or external network access.**
