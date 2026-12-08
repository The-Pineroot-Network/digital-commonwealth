# Phase 2 — Membership Infrastructure

**Status:** Working Phase 2 reference prototype for the ratified **Pear / Hypercore** + portable Ed25519 2-of-3 co-steward charter foundation (ADR 0001 Accepted, preserving state serializers across **Pear / Hypercore**, **Urbit** and **Freenet**). No hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [02 — Platform and Launch Requirements](../../docs/digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](../../docs/digital-commonwealth-threat-model.md) · [06 — Finalist Architecture Comparison](../../research/digital-commonwealth-finalist-comparison.md) · [07 — Foundational Architecture Decision Record](../../adr/0001-foundational-architecture-decision.md) · [Next Steps and Development Roadmap](../../research/digital-commonwealth-next-steps.md)

## 1. Purpose and scope

Phase 2 implements the portable cryptographic membership, threshold steward governance, multi-device delegation, compromised-device rotation, custodian-free recovery and scoped authorization primitives required by [02 §III](../../docs/digital-commonwealth-platform-requirements.md#identity-and-membership) and [04](../../docs/digital-commonwealth-threat-model.md). All modules rely exclusively on the Python 3 standard library and the OpenSSL CLI with zero third-party packages.

The prototype lives in [membership.py](membership.py) and its automated verification suite lives in [test_phase2.py](test_phase2.py).

## 2. Implemented capabilities

| Capability | Primitive | Enforced architectural invariant |
|---|---|---|
| **M-of-N threshold charter governance** | `CharterLedger` | Genesis establishes `N` co-stewards with `M`-of-`N` (`2`-of-`3`) Ed25519 co-signatures; unilateral founder actions fail and `rotate_steward` retires Founder Steward A while admitting Steward D. |
| **Invitation-only pseudonymous enrollment** | `InvitationToken` and `InvitationRedemption` | Single-use, time-bounded, `M`-of-`N` co-signed credentials bind to a self-generated Ed25519 root key; legal names, phone numbers, email addresses and corporate accounts are rejected, and replay fails. |
| **Multi-device delegation and rotation** | `MemberIdentity`, `DeviceDelegationCert`, `DeviceRevocationCert` and `KeyRotationCert` | Root identity delegates bounded subkeys (`device-laptop`, `device-phone`), revokes compromised devices and rotates root or device keys while preserving historical signature attribution. |
| **Custodian-free social key recovery** | `split_recovery_secret` and `recover_secret` | Pure-Python `GF(256)` Shamir `K`-of-`N` splitting over `0x11b` with SHA-256 per-share and commitment tags reconstructs a 32-byte Ed25519 seed from `K` peers while rejecting `K - 1` or tampered shares. |
| **Scoped authorization and identity survival** | `grant_scope`, `revoke_scope`, `revoke_member` and `verify_independent_identity_survival` | Narrow grants (`scope:mail:send`, `scope:publish:feed`) revoke independently; revoking charter membership denies all charter-gated scopes while keeping root identity verification, historical records and portable identity export intact. |

## 3. Three-finalist state hosting comparison

`export_finalist_adapter` and `import_finalist_adapter` serialize and round-trip verify identical `CharterLedger` snapshots across all three approved Round 4 finalists without selecting a winner.

| Dimension | Freenet (Track A) | Pear / Hypercore (Track B) | Urbit (Track C explicit exception) |
|---|---|---|---|
| **Membership state hosting model** | Deterministic Rust WASM contract (`LedgerState` and `DeltaPayload`) replicating signed governance ops and active/revoked member maps across peers | Append-only co-steward Hypercore feeds (`steward_batch`) linking hash-chained governance blocks with Merkle leaf verification and snapshot checkpoints | Persistent personal Arvo/Gall state updated via `%commonwealth` `%phase2-delta` noun pokes serialized with `jam` and decoded with `cue` |
| **Adapter format identifier** | `freenet.wasm.ledger_state.v1` | `pear.hypercore.steward_batch.v1` | `urbit.hoon.commonwealth_poke_jam.v1` |
| **Measured wire payload (`membership.py demo`)** | `6522` bytes over `4962` canonical bytes (`+1560` bytes, `1.3144x`) | `7378` bytes over `4962` canonical bytes (`+2416` bytes, `1.4869x`) | `4994` bytes jammed noun over `4962` canonical bytes (`+32` bytes, `1.0064x`) |
| **Tamper and continuity check** | SHA-256 `state_digest` plus contract-level `M`-of-`N` Ed25519 verification | Hash-linked `prev_block_hash`, `block_hash`, `head_hash` chain and `state_digest` verification | `cue_noun` structural tag check (`%commonwealth`, `%phase2-delta`) and `state_digest` verification |
| **Open foundation status** | Finalist under evaluation; not selected | Finalist under evaluation; not selected | Finalist under evaluation; not selected |

## 4. Running tests and CLI commands

Run the unit and end-to-end lifecycle test suite:

```bash
python3 -B -m unittest discover -s phases/phase2-membership -p 'test_*.py'
```

Run the interactive lifecycle demonstration and finalist adapter byte-overhead benchmark:

```bash
python3 -B phases/phase2-membership/membership.py demo
```

Split and recover a 32-byte hex recovery seed from the command line:

```bash
python3 -B phases/phase2-membership/membership.py shamir-split --secret-hex <64-hex-chars> --threshold 2 --total 3
python3 -B phases/phase2-membership/membership.py shamir-recover shares.json
```

**No single steward holds the charter, and no revoked charter erases an identity.**
