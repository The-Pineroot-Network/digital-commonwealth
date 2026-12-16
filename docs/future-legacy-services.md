# Clearnet gatehouse and pineroot.net mail bridge

Pineroot does not depend on DNS. The network runs a replaceable clearnet gatehouse at `pineroot.net` and an optional external email bridge.
Replacing or deleting the `pineroot.net` domain never interrupts member chat, internal mail or `git bundle` replication.

<!-- BEGIN: SIMPLE

## Pineroot without pineroot.net

Daily life inside Pineroot does not depend on `pineroot.net` or any web domain. If the website vanished tomorrow, members would keep chatting, writing to each other and sharing projects. The public site is a front porch where visitors and invited friends read our principles and inspect the source code, with no tracking cookies or analytics.

## How your @pineroot.net email works

Pineroot separates private member letters from regular internet email:

- **Between Pineroot members:** Letters travel directly peer-to-peer with end-to-end privacy and never touch regular internet email providers or domain servers.
- **With the outside world:** Members can still send and receive everyday email at `you@pineroot.net` when talking to people outside the network. Incoming outside mail is locked to your personal key in memory on arrival so zero readable letters ever sit on a gateway disk. Every message from an outside inbox also carries a clear warning label in your mail client.

## Public code on GitHub

Pineroot mirrors its public code on GitHub so anyone can read the software and its changes. Inside the network, peer-to-peer copies stay synced across operator and mirror nodes.

END: SIMPLE -->

## Clearnet gatehouse and the peer mesh

Active member rooms, internal mail and `git bundle` code hosting run inside the peer mesh via signed numeric `contact-bundle.json` sockets (`49737/udp`).

`https://pineroot.net` serves a static HTML gatehouse built from `docs/*.md` by [build_docs_html.py](../scripts/build_docs_html.py).
The site sets no cookies and runs no trackers.
Visitors switch between Overview and Technical reading modes, and a pure CSS fallback keeps the switch working when JavaScript is disabled.
Cloudflare fronts the site with DNSSEC and TLS, managed in [terraform/](../terraform/README.md).
The gatehouse points invited builders to the public code mirror, network principles and `cw-invite:v0:` onboarding instructions.
It lists no members and has no sign-up form.

## Two-lane member mail and external SMTP bridge

Internal Pineroot mail stays peer-to-peer without DNS. The optional `pineroot.net` bridge handles outside SMTP mail:

- **Member-to-member (`[INTERNAL-E2EE]`):**
  Messages route directly peer-to-peer over Hyperswarm and `BlindMirrorStore` between Pineroot members.
  Internal member correspondence never touches SMTP or DNS.

- **Outside internet inbound:**
  When an outsider emails `you@pineroot.net`, the inbound MX relay fires a Svix-signed `email.received` webhook over TLS to `commonwealth-mail-bridge` on an operator host.
  The bridge fetches the message over TLS into memory and resolves `<handle>@pineroot.net` against `CharterLedger`.
  It seals the message to the member's X25519 public key with ChaCha20-Poly1305 in RAM and appends only ciphertext labeled `[EXTERNAL-UNENCRYPTED-GATEWAY]` to Hypercore and `BlindMirrorStore`.
  The bridge writes zero plaintext to disk.

- **Outside internet outbound:**
  Cloudflare DNS on `pineroot.net` publishes Resend's verified `resend._domainkey` DKIM and `send` / `rsend` return-path SPF records ([terraform/dns.tf](../terraform/dns.tf)).
  The same zone publishes strict DMARC (`p=reject; adkim=s; aspf=r`) and wildcard DKIM revocation for unconfigured selectors.
  Resend delivers member mail to external SMTP inboxes over its HTTPS API or TLS on ports `465` and `587`, without relying on direct operator port-25 reputation.

- **No silent downgrade:**
  Internal mail never falls back to SMTP.
  External messages always carry `[EXTERNAL-UNENCRYPTED-GATEWAY]`.
  If a domain registry fails, operators move only the clearnet MX record.

If registrar privacy outweighs outside SMTP convenience, operators can transfer the domain to a privacy-focused registrar.
They can then serve static authoritative zones from NixOS `services.nsd` on operator hosts, with loopback-only `services.unbound` (`127.0.0.1` and `::1`).

## GitHub public code mirror and six-shard CI

GitHub hosts the public clearnet code mirror, where independent builders read the source and open pull requests.
Hosted `ubuntu-latest` GitHub Actions runners run all six parallel CI shards via [run-shard.sh](../scripts/run-shard.sh):

- **Repo and operator checks:** `repo-integrity` and `infra-and-operator` validate links, schemas, NixOS packaging and operator scripts.
- **Core and service checks:** `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges` exercise the JavaScript runtime and four survival drills.

Offloading CI to GitHub Actions reserves operator host RAM and CPU for live HyperDHT UDP traffic.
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
