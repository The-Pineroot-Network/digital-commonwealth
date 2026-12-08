# Deferred legacy internet services and vanity DNS notes

**Status:** Deferred post-launch backlog notes for optional Tier 3 legacy internet bridges. Core Digital Commonwealth networking, member onboarding, channels, internal `[INTERNAL-E2EE]` mail and package distribution require zero domain names and zero DNS servers. No domain registrar, external email service, exclusive hosting provider, legal structure or permanent member application has been selected; all items below remain open and deferred until after core three-operator network stabilization.

**Companion documents:** [01 — Philosophical and Technical Foundation](digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](digital-commonwealth-threat-model.md) · [08 — Reference Deployment Specification](digital-commonwealth-reference-deployment.md) · [09 — Community Services Architecture and Implementation Roadmap](digital-commonwealth-services-roadmap.md)

## 1. Strict separation from core peer-to-peer operation

The Digital Commonwealth substrate (`HyperDHT`, `Hyperswarm`, `Hypercore`, `cw-invite:v0:` and `ContactBundle`) operates strictly on numeric IPv4 and IPv6 socket endpoints and Ed25519 keys. `ContactBundle` verification rejects DNS hostnames by design (`DNS_HOSTNAME_FORBIDDEN`) so domain seizure, registrar suspension or TLD registry disputes can never disconnect active members or invalidate identities.

Conventional DNS and legacy internet protocols belong only to two optional future conveniences:

1. **Human vanity links:** Memorable web URLs pointing newcomers to public repository mirrors or initial `contact-bundle.json` files.
2. **Legacy external bridges (Tier 3):** Optional outbound or inbound bridges to traditional internet services such as external SMTP email (`MX`, `SPF`, `DKIM` and `DMARC`), which require public DNS records to interoperate with legacy mail providers.

## 2. Deferred vanity DNS progression (`Njalla` to self-hosted `NSD` and `Unbound`)

If the community later adopts a human vanity domain or enables an opt-in Tier 3 SMTP bridge, DNS administration can progress in two stages without introducing cloud-account coupling:

| Stage | Mechanism | Operational notes and boundaries |
|---|---|---|
| Stage 1 (Initial registration) | Privacy-shielded domain lease (such as `njal.la`) | Keeps personal operator names and home addresses out of public WHOIS databases and supports custom glue records, external `NS` delegation and `DS` (DNSSEC) records. Because the registrar and upstream TLD registry remain revocable third parties, the domain must never replace numeric `ContactBundle` bootstrapping. |
| Stage 2 (Self-hosted authoritative and recursive DNS on NixOS) | NLnet Labs `NSD` (`services.nsd`) and `Unbound` (`services.unbound`) across two independent operator VPS ASNs | Two public operator nodes on separate continents and ASNs (such as a US VPS as `ns1` and a European VPS as `ns2`) satisfy RFC 2182 secondary nameserver diversity at zero extra server cost. Both nodes can compile identical declarative zone files directly from `flake.nix` without mutable `AXFR` zone-transfer plumbing, leaving only glue and `DS` records at the registrar. |

When enabling `NSD` and `Unbound` on NixOS hosts in the future, operators must enforce two port rules:

1. **Loopback-only recursive resolution (`Unbound`):** Bind `Unbound` strictly to `127.0.0.1` and `::1` talking directly to DNS root hints with QNAME minimization and DNSSEC validation. Never expose a recursive resolver on `0.0.0.0:53`, which invites UDP DNS amplification abuse and host suspension.
2. **Public authoritative-only serving (`NSD`):** Bind only `NSD` (authoritative-only, recursion disabled, Response Rate Limiting enabled) to public `53/udp` and `53/tcp`.

## 3. Deferred opt-in external SMTP gateway boundaries

Internal Commonwealth correspondence already runs end-to-end encrypted over `Hyperswarm` and `BlindMirrorStore` (`MailService` `[INTERNAL-E2EE]`). If community builders later ship a Tier 3 external SMTP gateway ([09 §3](digital-commonwealth-services-roadmap.md)) for exchanging mail with legacy providers such as Gmail or ProtonMail:

- External mail stays strictly opt-in per member and carries mandatory `[EXTERNAL-UNENCRYPTED-GATEWAY]` warnings before transmission.
- Internal member-to-member correspondence never routes over SMTP or DNS `MX` lookups and never downgrades silently when DNS fails.

**Build and prove the DNS-free peer network first; add vanity domains and legacy internet bridges only when external interop demands them.**
