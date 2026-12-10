# Clearnet gatehouse and pineroot.net mail bridge

The Pineroot Network keeps its peer-to-peer digital commonwealth independent of DNS while operating a replaceable clearnet gatehouse at `pineroot.net` and an optional external email bridge.
Replacing or deleting the `pineroot.net` domain never interrupts member chat, internal mail or `git bundle` replication.

<!-- BEGIN: SIMPLE

Pineroot runs without needing a web domain while keeping `pineroot.net` as a welcoming front porch and an optional email bridge to the outside internet.

## A front porch, not a single point of failure

Daily life inside Pineroot does not depend on `pineroot.net` or any web domain. If the website vanished tomorrow, members would keep chatting, writing to each other and sharing projects without interruption. The public site is a quiet front porch where visitors and invited friends can read our principles and inspect the source code without tracking cookies or analytics.

## How your @pineroot.net email works

Pineroot separates private member letters from regular internet email so outside mail never weakens internal privacy:

- **Between Pineroot members:** Letters travel directly peer-to-peer with end-to-end privacy and never touch regular internet email providers or domain servers.
- **With the outside world:** Members can still send and receive everyday email at `you@pineroot.net` when talking to people outside the network. Incoming outside mail is locked to your personal key in memory on arrival so zero readable letters ever sit on a gateway disk. Every message from an outside inbox also carries a clear warning label in your mail client.

## Open source without platform lock-in

Pineroot mirrors its public code on GitHub so anyone can read the software, audit changes and run automated checks. Inside the network, live peer-to-peer copies stay synced across member computers.

END: SIMPLE -->

## Clearnet gatehouse versus the peer society

Active member rooms, internal mail and `git bundle` code hosting run inside the peer mesh via signed numeric `contact-bundle.json` sockets (`49737/udp`).
Nodes connect directly without domain names, cloud accounts or central servers ([specifications.md](specifications.md)).

The clearnet domain (`https://pineroot.net`) serves our live zero-tracker, zero-cookie static HTML gatehouse (with `Overview` and `Technical` reading modes and a pure CSS fallback when JavaScript is disabled), built from `docs/*.md` by [build_docs_html.py](../scripts/build_docs_html.py) and fronted by Cloudflare DNSSEC and TLS ([terraform/](../terraform/README.md)).
It carries the pine-tree-with-roots emblem, `LIBERTAS · COMMUNITAS · SCIENTIA`, **The Pineroot Network** (`Planted 2026 · A Digital Commonwealth`) and `Founding Membership · By Invitation`.
It points invited builders to the public code mirror, network principles and `cw-invite:v0:` onboarding instructions.
The gatehouse exposes zero member rosters and runs no public sign-up spam form.

## Two-lane member mail and external SMTP bridge

Internal Pineroot correspondence stays peer-to-peer without DNS, while the optional `pineroot.net` bridge handles outside SMTP mail with **zero plaintext mail stored on disk**:

- **Member-to-member (`[INTERNAL-E2EE]`):**
  Messages route directly peer-to-peer over `Hyperswarm` and `BlindMirrorStore` between Pineroot members.
  Internal member correspondence never touches SMTP or DNS.

- **Outside internet inbound (Resend MX + Svix webhook to `X25519` in RAM):**
  When an outsider emails `you@pineroot.net`, the inbound MX relay fires a Svix-signed `email.received` webhook over TLS to `commonwealth-mail-bridge` on an operator host.
  The bridge fetches the message over TLS into memory, resolves `<handle>@pineroot.net` against `CharterLedger`, seals the message to the member's `X25519` public key with `ChaCha20-Poly1305` in RAM, appends only ciphertext labeled `[EXTERNAL-UNENCRYPTED-GATEWAY]` to `Hypercore` and `BlindMirrorStore` and writes zero plaintext to disk.

- **Outside internet outbound (HTTPS API or `465`/`587` TLS via Resend):**
  Operators pair **Cloudflare DNS** on `pineroot.net` with **Resend** using verified `resend._domainkey` DKIM and `send` / `rsend` return-path SPF records ([terraform/dns.tf](../terraform/dns.tf)).
  Cloudflare DNS publishes those records alongside strict DMARC (`p=reject; adkim=s; aspf=r`) and wildcard DKIM revocation for unconfigured selectors.
  Resend delivers member mail to external SMTP inboxes without relying on direct operator port-25 reputation.

- **Billing-privacy fallback:**
  If registrar privacy outweighs external SMTP convenience, operators can transfer the domain to a privacy-focused registrar.
  They serve static authoritative zones directly on NixOS `services.nsd` across regional operator hosts with loopback-only `services.unbound` (`127.0.0.1` and `::1`).

- **No silent downgrade:**
  Internal mail never falls back to SMTP.
  External messages always carry `[EXTERNAL-UNENCRYPTED-GATEWAY]`.
  If a domain registry fails, internal Pineroot life continues untouched while operators move only the clearnet MX record.

## GitHub public code mirror and six-shard CI

GitHub hosts the public clearnet code mirror where independent builders inspect source files, audit changes and open pull requests for **The Pineroot Network** (**Pineroot**).
Hosted `ubuntu-latest` GitHub Actions runners run all six parallel CI shards via [run-shard.sh](../scripts/run-shard.sh):

- **Repo and operator checks:** `repo-integrity` and `infra-and-operator` validate links, schemas, NixOS packaging and operator scripts.
- **Core and service checks:** `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` exercise the JavaScript runtime and four survival drills.

Offloading CI to GitHub Actions reserves operator host RAM and CPU for live `HyperDHT` UDP traffic.
GitHub stores zero runtime secrets, private keys or member data.

### Fifteen-minute Forgejo exit

`GitExchangeService` continuously replicates signed `git bundle` feeds across operator and outbound-only mirror nodes.
If GitHub changes terms, operators can move `git push` and run the exact same six shards on self-hosted Forgejo in under 15 minutes:

```bash
./scripts/run-shard.sh repo-integrity
./scripts/run-shard.sh infra-and-operator
./scripts/run-shard.sh charter-and-cli
./scripts/run-shard.sh mesh-and-drills
./scripts/run-shard.sh sdk
./scripts/run-shard.sh services-and-bridges
```

<!-- BEGIN: SHARED -->

**Keep the pineroot.net gatehouse disposable and keep the peer network rooted in your keys.**

<!-- END: SHARED -->
