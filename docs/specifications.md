# Protocol and capability specifications

This specification defines the wire formats, cryptographic primitives and eight-capability app boundary powering **The Pineroot Network** (`pineroot.net`) in [commonwealth/](../commonwealth/README.md) and [capabilities-v0.json](../specs/capabilities-v0.json). Members never edit these fields by hand because the client and `cw` CLI enforce every rule automatically.

<!-- BEGIN: SIMPLE

Behind the local Pineroot app sit clear rules that protect your identity, keep separate community apps from tracking you and require your approval before any tool touches your data.

## Automatic protections, zero manual setup

Members never have to manage encryption keys by hand or edit technical configuration files. The Pineroot app enforces every identity, privacy and permission rule automatically in the background as you use the network. You get strong personal safeguards simply by signing in and messaging friends.

## What these rules guarantee for you

- **Safe device changes and friend recovery:** You can retire a lost phone or old laptop without losing your main identity or message history. If you lose access completely, any two of three trusted friends you chose ahead of time can help restore your account.
- **Separate masks across community apps:** Each app you install inside Pineroot uses a distinct public persona. Separate community apps cannot quietly match your identity or track your activity from one room to another.
- **Ask-first app permissions:** Community apps start with zero access to your mail, files or contacts until you approve a specific request. You can revoke any app permission at any time without breaking the rest of your account.
- **Private rooms by default:** Every room on the network starts private, encrypted end to end and hidden from search engines and artificial intelligence scrapers. Turning a discussion space into a public knowledge archive requires an explicit choice when the room is created.

Software builders looking for JSON contracts, proof schemes and error codes can switch to Technical view.

END: SIMPLE -->

## Keys, recovery and invites (`@commonwealth/charter`)

Member identity, social recovery and network admission use separate keys. Losing a device or leaving Pineroot never erases your cryptographic identity or breaks your past signatures.

### Master keys, device subkeys and app personas

- **Root identity:** Each member generates a root Ed25519 signing keypair and an X25519 encryption keypair stored locally on their own hardware.
- **Rotatable device subkeys:** Day-to-day apps sign with bounded device subkeys rather than the root key so you can retire a lost laptop or phone without replacing your identity.
- **Unlinkable app personas:** Each installed app receives a persona derived via HKDF-SHA256 from the member secret and app identifier. Two separate apps cannot correlate your public persona keys across rooms or feeds.

### 2-of-3 friend key recovery

- **Shamir share split:** Onboarding encrypts your master secret and splits it into three GF(256) Shamir shares (`shamir-share-1.json` through `shamir-share-3.json`).
- **Threshold restoration:** Hand one share each to three trusted friends or offline vaults. Any two shares plus your passphrase restore your full identity via `cw recover`, while a single share reveals zero secret bits.

### Zero-PII invites, steward progression and right to fork

- **Single-use invitations:** A steward creates a `cw-invite:v0:` token carrying an Ed25519 steward signature and an expiration TTL. Invite tokens store zero legal names, email addresses or phone numbers.
- **Progressive steward ledger:** `cw init-stewards` defaults to `1-of-1` founder-steward governance (`threshold: 1`) on `CharterLedger` to avoid day-one committee deadlock. As trust matures, `ROTATE_STEWARD` or `cw init-stewards --stewards 3 --threshold 2` upgrades quorum (`charter-threshold-v0`) to `2-of-3` co-stewards.
- **Ten-minute community fork:** Running `cw init-stewards --fork-from charter-ledger.json` initializes a fresh steward ledger on any Linux host with a new `1 KB` `contact-bundle.json` while preserving the active roster and past signatures.
- **Due-process safeguards:** `DueProcessLedger` requires written conduct violations before any removal vote, preserves minority steward dissent and forbids political or ideological kickouts.

## Mesh addressing, private envelopes and cold backups (`@commonwealth/mesh`)

Peer routing and offline storage use numeric addresses and authenticated encryption. No operator or directory server holds plaintext member secrets.

### DNS-free contact bundles

Signed `contact-bundle.json` files list steward verifying keys, operator public keys and numeric `ip:port` endpoints (`49737/udp`). The verifier (`cw contact-verify`) rejects any DNS hostname or URI with `DNS_HOSTNAME_FORBIDDEN` so domain seizures cause zero downtime.

### Private envelopes and blind offline storage

Direct messages and offline `BlindMirrorStore` records use ephemeral X25519 key agreement, HKDF-SHA256 key derivation and ChaCha20-Poly1305 AEAD (`aead-x25519-chacha20poly1305-v0`). Every envelope carries inner and outer Ed25519 signatures so relay operators verify delivery without decrypting payloads.

### Encrypted operator cold backups

Operator `.cwbackup` archives (`cw backup` and `cw restore`) derive encryption keys with `scrypt` (`N=16384`, `r=8`, `p=1`) and seal node state with ChaCha20-Poly1305. Restores verify SHA-256 digests and authentication tags before writing any byte to disk.

```bash
cd commonwealth
node cli/cw.js contact-verify --bundle ./stewards/contact-bundle.json
node cli/cw.js backup --source ./stewards --out ./stewards.cwbackup --passphrase "..."
node cli/cw.js restore --in ./stewards.cwbackup --target ./stewards-restored --passphrase "..."
```

## Eight app capabilities (`@commonwealth/sdk`)

App builders integrate through [capabilities-v0.json](../specs/capabilities-v0.json) over plain JSON request and response envelopes canonicalized under `RFC 8785`. Every request carries `protocol_version` (`0.1.0`), `request_id`, `capability`, `operation`, `actor_id`, `scope`, `nonce`, `timestamp_utc` (`300s` replay window), `payload` and a `proof` object.

Four cryptographic proof schemes cover every operation across the SDK:

- **`ed25519-detached-v0`:** Authenticates actor requests and responder attestations over canonical envelope bytes.
- **`charter-threshold-v0`:** Proves `1-of-1` founder-steward or `m-of-n` co-steward threshold signatures bound to a monotonic `charter_epoch` and nonce.
- **`aead-x25519-chacha20poly1305-v0`:** Seals private payloads with ephemeral X25519, HKDF-SHA256 and ChaCha20-Poly1305.
- **`sha256-bundle-manifest-v0`:** Verifies `pear://` app bundles independently of the original distributor.

Builders can write apps in JavaScript, Rust, C, Go, Zig, Python or Hoon over local IPC or Bare bindings without coupling to Hypercore internals. Scopes follow `<capability>:<action>[:<resource>]`, start deny-by-default and require explicit member approval. Revoking one scope leaves unrelated grants active.

| Capability | Scopes | What it provides |
|---|---|---|
| `identity` | `identity:read`, `identity:verify`, `identity:rotate`, `identity:export` | Verify member keys, rotate device subkeys and export portable identities |
| `authorization` | `authorization:grant`, `authorization:check`, `authorization:revoke` | Issue, evaluate and revoke scoped app grants and member admissions |
| `storage` | `storage:read`, `storage:write`, `storage:export` | Read, write and export client-encrypted Hypercore app compartments |
| `communications` | `communications:send`, `communications:receive` | Send and receive private messages with explicit confidentiality labels |
| `publishing` | `publishing:publish`, `publishing:subscribe` | Publish signed public feeds, knowledge archives and static site bundles |
| `federation` | `federation:peer`, `federation:sync` | Verify numeric `contact-bundle.json` peers and replicate multi-core logs |
| `event` | `event:emit`, `event:subscribe` | Emit and subscribe to authorized local state and governance events |
| `application_discovery` | `discovery:list`, `discovery:verify`, `discovery:install` | List, SHA-256 and Ed25519 verify and install `pear://` community apps |

| Error code | Status | When the runtime returns it |
|---|---|---|
| `ERR_INVALID_PROOF` | `401` | Signature, threshold quorum or bundle SHA-256 verification failed |
| `ERR_REPLAY_DETECTED` | `401` | Request nonce was already consumed or timestamp fell outside `300s` |
| `ERR_SCOPE_DENIED` | `403` | Credential lacks the requested `<capability>:<action>` scope |
| `ERR_MEMBERSHIP_REVOKED` | `403` | Steward due process revoked membership; standalone identity signatures remain valid |
| `ERR_DOWNGRADE_BLOCKED` | `426` | Operation attempted plaintext fallback where AEAD encryption is required |

## Service safety rules

Tier 1 member services and Tier 2 companion bridges enforce four safety invariants to block accidental data leaks and tampering:

1. **Private-by-default rooms:** Chat channels default to private, end-to-end encrypted, `non_indexable` and `prohibit_ai_training`. Creating a searchable public knowledge archive requires explicit opt-in at channel creation.
2. **Zero-plaintext mail and anti-downgrade:** Internal member-to-member mail runs peer-to-peer (`[INTERNAL-E2EE]`) with AEAD encryption. External SMTP mail to a member's `you@pineroot.net` Pineroot address ([future-legacy-services.md](future-legacy-services.md)) encrypts on arrival in RAM to the member's `X25519` public key. Sealed messages enter `BlindMirrorStore` tagged `[EXTERNAL-UNENCRYPTED-GATEWAY]` with zero plaintext stored on disk and zero silent downgrade (`ERR_DOWNGRADE_BLOCKED`).
3. **Signed code and app bundles:** `GitExchangeService` replicates signed `git bundle` feeds. Community `pear://` apps verify against `sha256-bundle-manifest-v0` before execution.
4. **Public-only bridge exports:** Optional Nostr export (`BIP-340` Schnorr `NIP-01`) and Urbit `%commonwealth` fact export accept only explicitly public posts. Both bridges refuse member rosters, private room messages and `non_indexable` entries.

<!-- BEGIN: SHARED -->

**Keep protocol primitives small, explicit and verifiable across any language.**

<!-- END: SHARED -->
