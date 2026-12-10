# Clearnet gatehouse and pineroot.net mail bridge

The Pineroot Network keeps its peer-to-peer digital commonwealth independent of DNS while operating a replaceable clearnet gatehouse at `pineroot.net` and an optional external email bridge.
Replacing or deleting the `pineroot.net` domain never interrupts member chat, internal mail or `git bundle` replication.

## Clearnet gatehouse versus the peer society

Active fellowship rooms, internal mail and `git bundle` code hosting run inside the peer mesh via signed numeric `contact-bundle.json` sockets (`49737/udp`).
Nodes connect directly without domain names, cloud accounts or central servers ([specifications.md](specifications.md)).

The clearnet domain (`https://pineroot.net`) serves our live zero-JavaScript, zero-tracker, zero-cookie static HTML gatehouse, built from `docs/*.md` by [build_docs_html.py](../scripts/build_docs_html.py) and fronted by Cloudflare DNSSEC and TLS ([terraform/](../terraform/README.md)).
It carries the pine-tree-with-roots emblem, `LIBERTAS · COMMUNITAS · SCIENTIA`, **The Pineroot Network** (`Planted 2026 · A Digital Commonwealth`) and `Founding Membership · By Invitation`.
It points invited builders to the public code mirror, charter and `cw-invite:v0:` onboarding instructions.
The gatehouse exposes zero member rosters and runs no public sign-up spam form.

## Two-lane member mail and external SMTP bridge

Internal Pineroot correspondence stays peer-to-peer without DNS, while the optional `pineroot.net` bridge handles outside SMTP mail with **zero plaintext mail stored on disk**:

- **Member-to-member (`[INTERNAL-E2EE]`):**
  Messages route directly peer-to-peer over `Hyperswarm` and `BlindMirrorStore` between Pineroot members.
  Internal member correspondence never touches SMTP or DNS.

- **Outside internet inbound (Resend MX + Svix webhook to `X25519` in RAM):**
  When an outsider emails `you@pineroot.net`, Resend's receiving MX (`receive.forge.rmta.net`) fires a Svix-signed `email.received` webhook to `https://inbound.pineroot.net/webhooks/resend` on the NixOS operator (`commonwealth-mail-bridge`).
  The bridge fetches the message over TLS into memory, resolves `<handle>@pineroot.net` against `CharterLedger`, seals the message to the member's `X25519` public key with `ChaCha20-Poly1305` in RAM, appends only ciphertext labeled `[EXTERNAL-UNENCRYPTED-GATEWAY]` to `Hypercore` and `BlindMirrorStore` and writes zero plaintext to disk.

- **Outside internet outbound (HTTPS API or `465`/`587` TLS via Resend):**
  Operators pair **Cloudflare Registrar + Free DNS** (`~$10` to `$12/year` wholesale) on `pineroot.net` with **Resend** using verified `resend._domainkey` DKIM and `send` / `rsend` return-path SPF records ([terraform/dns.tf](../terraform/dns.tf)).
  Cloudflare Free DNS publishes those records alongside strict DMARC (`p=reject; adkim=s; aspf=r`) and wildcard DKIM revocation for unconfigured selectors.
  Resend delivers member mail to Gmail and Outlook inboxes without hitting `$5` VPS port-25 blocks.

- **Billing-privacy fallback:**
  If registrar billing anonymity outweighs external SMTP deliverability, operators register through `Njalla` instead.
  They serve static authoritative zones on NixOS `services.nsd` across `OVHcloud US` and `UpCloud Europe` with loopback-only `services.unbound` (`127.0.0.1` and `::1`).

- **No silent downgrade:**
  Internal mail never falls back to SMTP.
  External messages always carry `[EXTERNAL-UNENCRYPTED-GATEWAY]`.
  If a domain registry fails, internal Pineroot life continues untouched while operators move only the clearnet MX record.

## GitHub public code mirror and six-shard CI

GitHub hosts the public clearnet code mirror where independent builders inspect source files, audit changes and open pull requests for **The Pineroot Network** (**Pineroot**).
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
