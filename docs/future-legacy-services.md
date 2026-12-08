# Clearnet gatehouse and pineroot.net mail bridge

The Pineroot Network keeps its peer-to-peer digital commonwealth independent of DNS while giving members a quiet clearnet front porch at `pineroot.net` and a `you@pineroot.net` email address.
Replacing or deleting the `pineroot.net` domain never interrupts member chat, internal mail or `git bundle` replication.

## Clearnet gatehouse versus the peer society

Active fellowship rooms, internal mail and `git bundle` code hosting run inside the peer mesh via signed numeric `contact-bundle.json` sockets (`49737/udp`).
Nodes connect directly without domain names, cloud accounts or central servers ([specifications.md](specifications.md)).

The clearnet domain (`https://pineroot.net`) hosts a single quiet, zero-tracker, zero-cookie static HTML gatehouse.
It carries the pine-tree-with-roots emblem, `LIBERTAS · COMMUNITAS · SCIENTIA`, **The Pineroot Network** (`Planted 2026 · A Digital Commonwealth`) and `Founding Membership · By Invitation`.
It points invited builders to the public code mirror and `cw-invite:v0:` onboarding instructions.
The gatehouse exposes zero member rosters, runs no public sign-up spam form and verifies static artifacts against `sha256-bundle-manifest-v0`.

## Member email as a badge of belonging (you@pineroot.net)

A `you@pineroot.net` address lives proudly on `git config user.email`, personal websites, PGP or SSH identities and business cards.
The mail bridge runs as a two-lane system with **zero plaintext mail stored on disk**:

- **Member-to-member (`[INTERNAL-E2EE]`):**
  Messages route directly peer-to-peer over `Hyperswarm` and `BlindMirrorStore` between Pineroot members.
  Internal member correspondence never touches SMTP or DNS.

- **Outside internet inbound (`25/tcp` to `X25519` in RAM):**
  When an outsider emails `you@pineroot.net`, a small SMTP receiver on the `$5` NixOS VPS looks up the member's `X25519` public key from `CharterLedger`.
  It seals the message with `ChaCha20-Poly1305` in memory, writes only ciphertext into `BlindMirrorStore` labeled `[EXTERNAL-UNENCRYPTED-GATEWAY]` and discards the plaintext immediately.

- **Outside internet outbound (`465` or `587` TLS via Amazon SES):**
  Operators pair **Cloudflare Registrar + Free DNS** (`~$10` to `$12/year` wholesale) on `pineroot.net` with **Amazon SES** (`$0.10` per `1,000` emails via three DKIM and MX records).
  Paid AWS Route 53 DNS is skipped because Cloudflare Free DNS handles those records.
  Amazon SES delivers member mail to Gmail and Outlook inboxes instead of hitting `$5` VPS port-25 blocks.

- **Billing-privacy fallback:**
  If registrar billing anonymity outweighs external SMTP deliverability, operators register through `Njalla` instead.
  They serve static authoritative zones on NixOS `services.nsd` across `OVHcloud US` and `Hetzner Europe` with loopback-only `services.unbound` (`127.0.0.1` and `::1`).

- **No silent downgrade:**
  Internal mail never falls back to SMTP.
  External messages always carry `[EXTERNAL-UNENCRYPTED-GATEWAY]`.
  If a domain registry fails, internal Pineroot life continues untouched while operators move only the clearnet MX record.

## GitHub public code mirror and six-shard CI

GitHub hosts the public clearnet code mirror where hackers discover, audit and contribute to **The Pineroot Network** (**Pineroot**).
Free `ubuntu-latest` GitHub Actions VMs run all six parallel CI shards via [run-shard.sh](../scripts/run-shard.sh):

- **Repo and operator checks:** `repo-integrity` and `infra-and-operator` validate links, schemas, NixOS packaging and operator scripts.
- **Core and service checks:** `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` exercise the JavaScript runtime and four survival drills.

Offloading CI to GitHub Actions saves `$5` operator VPS RAM and CPU for live `HyperDHT` UDP traffic.
GitHub stores zero runtime secrets, private keys or member data.

### Fifteen-minute Forgejo exit

`GitExchangeService` continuously replicates signed `git bundle` feeds onto the `$0` home NixOS vault.
If GitHub changes terms, operators can move `git push` and run the exact same six shards on self-hosted Forgejo in under 15 minutes:

```bash
./scripts/run-shard.sh repo-integrity
./scripts/run-shard.sh infra-and-operator
./scripts/run-shard.sh charter-and-cli
./scripts/run-shard.sh mesh-and-drills
./scripts/run-shard.sh sdk
./scripts/run-shard.sh services-and-bridges
```

**Keep the pineroot.net gatehouse disposable and keep the peer network rooted in your keys.**
