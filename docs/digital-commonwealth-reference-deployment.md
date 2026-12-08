# 08 — Reference Deployment Specification

**Status:** Active multi-operator validation and reference deployment specification for the ratified **Pear `3.8.0` / Hypercore `11.41.2`** primary foundation (`Profile B1`, with optional `Profile C` Urbit companion bridge) under [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md). Hosting providers, legal structure and permanent member service commitments remain open; no hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [01 — Philosophical and Technical Foundation](digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](digital-commonwealth-platform-requirements.md) · [03 — Round 2 Foundational Technology Assessment](../research/digital-commonwealth-round-2-research.md) · [04 — Threat Model and Architectural Invariants](digital-commonwealth-threat-model.md) · [05 — Round 3 Experimental Research](../research/digital-commonwealth-round-3-research.md) · [06 — Finalist Architecture Comparison](../research/digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) · [09 — Community Services Architecture and Implementation Roadmap](digital-commonwealth-services-roadmap.md) · [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) · [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal](../adr/0003-host-network-linux-operators-and-serverless-removal.md) · [Common acceptance specification](../tests/README.md)

## 1. Purpose and scope

Single-host Linux namespace experiments in `lab/` verify protocol mechanics, cryptographic verification and local process survival when conventional DNS, external routes and the founding node disappear. They cannot by themselves establish independent human administration (Test 01) or nontechnical member usability (Test 12).

This specification defines the multi-operator deployment topology, credential boundaries, runtime profiles and operational drills for cross-network validation and initial reference deployment. Hosting providers, hardware form factors and orchestration tools are replaceable resources outside the architectural commitment. All member-facing applications remain deferred.

## 2. Multi-operator topology and administrative separation

Full validation requires at least three autonomous network operators across distinct administrative domains plus fresh client endpoints. No two operator roles may share an operating system account, SSH key, cloud project, API token, billing owner or private signing key.

| Role | Administrator and boundary | Required network placement | Minimum retained artifacts |
|---|---|---|---|
| Founder A | Initial bootstrap and genesis steward, scheduled for permanent removal during the survival drill | Independent host and autonomous system 1 | Genesis charter public key, pinned release digests and sanitized startup log |
| Surviving operator B | Unrelated administrator 2 with sole custody of B's host and keys | Independent host and autonomous system 2 | Independent bootstrap/gateway endpoint, replicated public state and encrypted backup snapshot |
| Surviving operator C | Unrelated administrator 3 with sole custody of C's host and keys | Independent host and autonomous system 3 | Independent replica store, co-steward or validation keys and post-founder audit log |
| Fresh client D1 / D2 | Unprivileged test member profile (device 1 and replacement device 2) with zero operator credentials | Ordinary residential or mobile network without custom firewall rules | Contact bundle, invitation credential and member identity recovery material |
| Fresh client E (post-founder) | Fresh member onboarded only after Founder A is permanently destroyed | Separate fresh client environment | Contact bundle naming only surviving operators B and C |

Each administrator provisions their host independently from public repository instructions. Operators exchange only public keys, numeric socket addresses, signed contact bundles and public state digests.

At least two operators must expose un-NATted public IPv4 or IPv6 `HyperDHT` bootstrap sockets across distinct ASNs, such as a US VPS and a European VPS. A third co-steward and replica node may operate behind residential or satellite CGNAT (such as Starlink) using `operator_daemon.js --outbound-only` (`services.commonwealth-operator.outboundOnly = true`). That outbound-only node dials the public bootstraps directly and automatically fast-forwards missed `Hypercore` blocks and `Persistent = true` cold-backup pulls after intermittent power outages.

## 3. Provisioning, verification and DNS-free bootstrap

1. **Out-of-band artifact verification:** Obtain runtime binaries, bootstrap pills or locked source archives during provisioning and verify exact SHA-256 digests and upstream license records against [component-licenses.md](../research/component-licenses.md) before starting any network service.
2. **Contact bundle handoff:** Publish a signed plain-text contact bundle containing the charter verifying key(s), surviving operator transport public keys, numeric IPv4 or IPv6 socket endpoints and the application or contract identifier.
3. **DNS-denial verification:** Run steady-state peering, fresh member enrollment and state synchronization under ordinary internet resolution and in a resolver-disabled environment (`hosts: files` and empty `resolv.conf`) to confirm zero calls to vendor domains.
4. **Secret hygiene:** Store private identity keys, steward signing keys and keystore passphrases exclusively in mode `0700` local directories excluded from version control and CI artifacts. Verify all published evidence with `tests/tools/check_evidence_records.py`.
5. **Host-network Linux operator packaging (`ADR 0003`):** Under [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal](../adr/0003-host-network-linux-operators-and-serverless-removal.md), operators run `commonwealth/cli/operator_daemon.js` directly on host network sockets. Declarative NixOS ([flake.nix](../flake.nix), `nixos-anywhere` with `nix/disko.nix` or the custom NixOS ISO) is the primary operator packaging. For existing non-NixOS co-steward hosts, [scripts/bootstrap-operator.sh](../scripts/bootstrap-operator.sh) and [deploy/](../deploy/README.md) provide a zero-Docker `systemd` fallback so kernel UDP source ports remain un-SNATted. Steady-state survival drills verify direct numeric `HyperDHT` operation without DNS or third-party cloud APIs.

## 4. Candidate and ratified deployment profiles

Under [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) (ratified 2026-12-07), **Profile B1 (Pear / Hypercore and zero-knowledge Noise `blind-relay`)** is the primary Tier 0 founding deployment profile ([09](digital-commonwealth-services-roadmap.md)). **Profile C (Urbit)** is the optional companion bridge profile. Profiles `A1`, `A2` and `B2` remain available for comparative replication and transport interoperability.

| Candidate profile | Operator B and C services | Bootstrap and addressing | Application and governance surface | Lab baseline |
|---|---|---|---|---|
| Profile A1 (Freenet `0.2.172`, runner-up / static mirror) | `freenet network --is-gateway --skip-load-from-network --disable-auto-update` with distinct X25519 transport keys and public numeric ports | Numeric `--gateway <ip:port>,<x25519_hex>` descriptors; local client WebSocket API bound to `127.0.0.1` | Signed static web archive plus `commonwealth_hello.wasm` (`freenet-stdlib`) enforcing charter-signed membership and write scopes | [lab/freenet](../lab/freenet/README.md) |
| Profile A2 (Holochain `0.7.2`, reserve) | Independent `holochain` conductors with isolated Lair keystores plus at least two operator-run `kitsune2-bootstrap-srv-iroh-relay` endpoints | Numeric bootstrap and QUIC iroh relay URLs passed at sandbox/conductor generation | Locked `commonwealth_hello` integrity and coordinator WASM zomes enforcing `membrane_proof` admission, `CapGrant` scopes and signed `.happ` mirrors | [lab/holochain](../lab/holochain/README.md) |
| **Profile B1 (Pear `3.8.0` and Hypercore `11.41.2`, ratified primary)** | Independent `hyperdht --bootstrap` nodes, zero-knowledge Noise `blind-relay` instances for mobile CGNAT, retained `pear seed` application stores and federated co-steward authority feed replicas | Numeric `--dht-bootstrap <ip:port>` and `--relay` descriptors supplied before sidecar boot (sidecar restart required on bootstrap change) | Staged Bare payload (`pear install`) plus 2-of-3 co-steward Hypercore authority, public state and AEAD correspondence feeds | [lab/pear](../lab/pear/README.md) |
| Profile B2 (Veilid `0.5.8` and Nostr `nak 0.22.3` + SQLite NIP-42) | Locally signed `B01T` Veilid routing nodes and SQLite-backed NIP-42 authorizing Nostr relays (`auth_relay.py` reference semantics) | Pre-distributed signed `bootstrap_records` (`veilid-server`) and numeric `ws://` or `wss://` relay endpoints | Veilid VLD0 signed/encrypted DHT records or NIP-42 authenticated governance kinds (`4201`–`4204`) with NIP-59 private envelopes | [lab/veilid](../lab/veilid/README.md) · [lab/nostr](../lab/nostr/README.md) |
| Profile C (Urbit `Vere 4.6`, explicit exception) | Independently hosted star/galaxy piers booted with pre-verified pill (`-B`), local Azimuth JSON-RPC (`-e`) and explicit galaxy root overrides (`-H`) | Direct UDP Ames endpoints and self-hosted comet/star bootstrap lists replacing `bootstrap.urbit.org` and `roller.urbit.org` | Layer 1/Layer 2 star sponsorship adoption without prior galaxy consent, Ames encrypted peer transport and portable pier snapshots | [lab/urbit](../lab/urbit/README.md) |

## 5. Mandatory operational drills

Every finalist candidate must complete four multi-host drills with timestamps, exit codes and sanitized transcripts recorded under `results/`:

1. **Founder decommissioning drill (Tests 03, 04 and 11):** Verify active replication across A, B and C. Shut down Founder A, revoke its network routes and destroy its storage volume. On fresh client E from an unrelated network, bootstrap exclusively via B and C and verify pre-existing signed state. Redeem a post-founder invitation and publish a fresh signed entry verified across both survivors.
2. **Device loss and portable identity drill (Test 05):** Enroll Alice on fresh client D1, export only her portable identity or delegation material to fresh client D2 on a separate host and wipe D1. Sign a fresh challenge on D2 and verify identity continuity at B and C. Document the revocation or rotation steps required when D1 is compromised instead of retired voluntarily.
3. **Intermediary inspection and revocation drill (Tests 06, 07 and 09):** Transmit a unique end-to-end encrypted payload from Alice to Bob through Operator B. Have Operator B inspect its on-disk databases, logs and memory-mapped state to inventory visible metadata and confirm decryption failure. Revoke a scoped permission and then revoke full membership. Record propagation latency to Operator C and confirm that Alice's standalone cryptographic identity remains verifiable.
4. **Cold backup and independent software distribution drill (Tests 10 and 11):** Disable the original software repository and founder mirror. Have fresh client E obtain the runtime bundle or contract package from Operator B and confirm that a one-byte modified copy fails verification before execution. Terminate Operator B, restore B's state onto a new host from an encrypted backup and verify resumed service with Operator C.

## 6. Consenting member usability protocol (Test 12)

Automated scripts cannot satisfy Test 12. Before architecture selection, observe at least three consenting nontechnical participants onboarding to the finalist candidates under the following rules:

- **Informed consent and privacy:** Obtain explicit consent before observation. Use disposable pseudonymous identities and synthetic test messages. Never commit participant names, IP addresses, raw user home directories or unredacted screen recordings to the public repository.
- **Zero-assistance baseline:** Provide only the one-page member onboarding sheet and a signed invitation bundle. Observers may intervene only after a five-minute block and must record the exact prompt or concept that caused it.
- **Required measurements:** Record total elapsed time from fresh profile to verified public greeting and encrypted reply, number of terminal or configuration steps required, error recovery behavior and qualitative participant feedback comparing the finalist options.

**An architecture is ready for selection only when unrelated operators and ordinary members can run it without the founder.**