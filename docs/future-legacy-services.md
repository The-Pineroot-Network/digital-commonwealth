# Clearnet gatehouse, mail bridge and VPN exit

Pineroot does not depend on DNS. The network runs a replaceable clearnet gatehouse at `pineroot.net`, an optional external email bridge and optional WireGuard VPN exit gateways.
Replacing or deleting the `pineroot.net` domain never interrupts member chat, internal mail or `git bundle` replication.

<!-- BEGIN: SIMPLE

## Pineroot without pineroot.net

Daily life inside Pineroot does not depend on `pineroot.net` or any web domain. If the website vanished tomorrow, members would keep chatting, writing to each other and sharing projects. The public site is a front porch where visitors and invited friends read our principles and inspect the source code, with no tracking cookies or analytics.

## How your @pineroot.net email works

Pineroot separates private member letters from regular internet email.

### Private member mail

Letters between Pineroot members travel directly peer-to-peer with end-to-end privacy and never touch regular internet email providers or domain servers.

### Everyday email with the outside world

Members can send and receive everyday email at `you@pineroot.net` when talking to people outside the network. Incoming outside mail is locked to your personal key in memory on arrival so zero readable letters sit on a gateway disk, and each outside message carries a warning label in your mail client. Members can also send outside email from `cw mail` or the browser app through an operator mail relay after confirming the message leaves the private network.

## Exit VPN for member devices

Volunteer operators can run WireGuard exit gateways tied directly to the active member directory. Members enroll a laptop or phone in seconds using a configuration file or QR code, browse through an operator exit with zero traffic logging and lose tunnel access automatically when their membership ends or a device lease expires.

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

Internal Pineroot mail stays peer-to-peer without DNS. The optional `pineroot.net` bridge (`commonwealth-mail-bridge`) handles outside SMTP mail.

### Member-to-member (`[INTERNAL-E2EE]`)

Messages route directly peer-to-peer over Hyperswarm and `BlindMirrorStore` between Pineroot members.
Internal member correspondence never touches SMTP or DNS.

### Outside internet inbound

When an outsider emails `you@pineroot.net`, the inbound MX relay fires a Svix-signed `email.received` webhook over TLS to `commonwealth-mail-bridge` on an operator host.
The bridge fetches the message over TLS into memory and resolves `<handle>@pineroot.net` against `CharterLedger`.
It seals the message to the member's X25519 public key with ChaCha20-Poly1305 in RAM and appends only ciphertext labeled `[EXTERNAL-UNENCRYPTED-GATEWAY]` to Hypercore and `BlindMirrorStore`.
The bridge writes zero plaintext to disk.

### Outside internet outbound

Cloudflare DNS on `pineroot.net` publishes Resend's verified `resend._domainkey` DKIM and `send` / `rsend` return-path SPF records, strict DMARC (`p=reject; adkim=s; aspf=r`) and wildcard DKIM revocation ([terraform/dns.tf](../terraform/dns.tf)).
Resend delivers outbound mail over its HTTPS API or TLS on ports `465` and `587` without relying on direct operator port `25` reputation.

When started with `--enable-outbound-relay` (or `enableOutboundRelay = true` in NixOS), `mail_bridge_daemon.js` exposes `POST /v1/outbound` over local HTTP or Caddy ACME TLS.
The relay verifies each request's Ed25519 signature against `CharterLedger`, requires the `From` handle to match the member's `<handle>@pineroot.net` identity, checks explicit external gateway consent, enforces a per-member hourly rate limit (`--outbound-rate-limit`, default 20) and writes zero plaintext to disk.
Members pass `--mail-relay-url` in `cw mail send` or configure the relay URL in `cw app`.

### No silent downgrade

Internal mail never falls back to SMTP, and external messages always carry `[EXTERNAL-UNENCRYPTED-GATEWAY]`.
If a domain registry fails, operators move only the clearnet MX record.
If registrar privacy outweighs outside SMTP convenience, operators can transfer the domain and serve static authoritative zones from NixOS `services.nsd` with loopback-only `services.unbound` (`127.0.0.1` and `::1`).

## WireGuard VPN exit gateway

Operators can run Charter-backed WireGuard exit gateways via `commonwealth-vpn-gateway` ([vpn-gateway-module.nix](../nix/vpn-gateway-module.nix)) and [vpn_gateway_daemon.js](../commonwealth/cli/vpn_gateway_daemon.js).

### Kernel data plane and zero traffic logging

The Linux kernel handles WireGuard packet forwarding on `wg0` (`51820/udp` by default) with NAT masquerade and zero traffic logging.
A local Unbound recursive resolver binds strictly to the tunnel gateway IP (`10.66.0.1` by default) and refuses queries outside the tunnel subnet.

### Unprivileged control daemon

`commonwealth-vpn-gateway` runs as unprivileged user `commonwealth-vpn` with only `CAP_NET_ADMIN` and never reads `/etc/wireguard/wg0.key`.
It watches `CharterLedger` over Hypercore, accepts Ed25519-signed `vpn:exit` device delegations (`delegateDeviceSubkey`, separate from master mail X25519 keys) over HyperDHT or optional Caddy TLS (`/v1/*`), enforces a per-member device cap (5 by default) and removes revoked or expired peers automatically.

### Member discovery and setup

Gateways publish signed `vpn-gateway-announce` Hypercore feeds.
Members run `cw vpn` (`gateway-add`, `gateways`, `enroll`, `list`, `config` and `revoke`) for standard `.conf` output and terminal QR codes, or use the VPN tab in `cw app` for an inline SVG QR code and one-click `.conf` download.

## GitHub public code mirror and six-shard CI

GitHub hosts the public clearnet code mirror, where independent builders read the source and open pull requests.
Hosted `ubuntu-latest` GitHub Actions runners run all six parallel CI shards via [run-shard.sh](../scripts/run-shard.sh): `repo-integrity`, `infra-and-operator`, `charter-and-cli`, `mesh-and-drills`, `sdk` and `services-and-bridges`.
Offloading CI to GitHub Actions reserves operator host RAM and CPU for live HyperDHT UDP traffic, and GitHub stores zero runtime secrets, private keys or member data.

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
