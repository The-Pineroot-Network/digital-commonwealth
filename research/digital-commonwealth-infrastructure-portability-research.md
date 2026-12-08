# 11 — Infrastructure Portability, Simplicity and Deployment Architecture Research

**Status:** Comparative infrastructure study following [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) (`Pear 3.8.0` and `Hypercore 11.41.2` primary substrate, ratified 2026-12-07). It also builds on [10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) (core recovery monorepo, `scripts/run-shard.sh` seven-shard CI and replaceable GitHub plus Cloudflare bootstrap layer). Recommendations in Section 8 are proposed refinements for founder review and do not alter enacted ADR decisions. Long-term multi-operator hosting diversity, legal structure and permanent member service commitments remain open; no exclusive hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [README](../README.md) · [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md) · [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) · [09 — Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md) · [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) · [Next Steps and Development Roadmap](digital-commonwealth-next-steps.md)

## 1. Purpose and the six evaluation criteria

[10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) adopted GitHub and Cloudflare (`Workers`, `D1` and `R2`) as a `$0` to `$5` bootstrap layer alongside the core JavaScript substrate in `commonwealth/`. That decision raised an immediate architectural question for founding operators. Does serverless edge infrastructure lock the Digital Commonwealth into proprietary provider bindings? Or does it pair well with portable commodity Linux hosts?

This study evaluates five deployment architectures against the actual wire requirements of `Pear 3.8.0` and `Hypercore 11.41.2`. It tests whether Kubernetes, managed container PaaS platforms or plain Linux hosts offer better long-term portability for a 3-to-6-operator federation. Six concrete criteria govern the comparison:

1. **Actual protocol need:** Matching real network socket requirements, including raw UDP hole-punching and stateless HTTP caching, without inventing enterprise scale problems.
2. **Stack simplicity:** Keeping line counts, daemon counts and operational work small enough for volunteer human administrators under [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) Test 01.
3. **Portability and pivot speed:** Measuring the time and code changes needed to leave a hostile, broken or repriced provider within a `<15`-minute target.
4. **Doing it right the first time:** Avoiding subtle protocol bugs such as SNAT UDP port remapping and eliminating throwaway prototypes that require emergency rewrites.
5. **Verified cost:** Comparing primary-source monthly pricing across `$0` bootstrap, `1,000`-member steady state and high-bandwidth spikes up to `10,000` members.
6. **Sovereignty, blast radius and operational resilience:** Evaluating denial-of-wallet exposure, single-account suspension blast radius, multi-ASN routing diversity, rootless host isolation and offline laptop developer parity.

## 2. Criterion 1: What the Digital Commonwealth actually needs on the wire

The ratified architecture separates peer-to-peer transport from optional public HTTP indexing. Treating both functions as one cloud deployment unit causes unnecessary complexity and vendor lock-in.

```mermaid
flowchart TD
    M["Member Devices (Pear 3.8.0 / Bare 1.40.0 / cw CLI)"]
    M -->|"Raw UDP + Noise TCP (libudx hole-punching)"| P1
    M -->|"Optional HTTPS cache (GET /v0/contacts, /v0/manifests)"| P2
    subgraph P1["Plane 1: Required Stateful P2P and Raw UDP Mesh (commonwealth/)"]
        DHT["hyperdht --bootstrap (UDP port-preserving)"]
        RL["Zero-knowledge Noise blind-relay (mobile CGNAT)"]
        HC["Hyperswarm + Hypercore append-only replicas (~50 MB RAM)"]
    end
    subgraph P2["Plane 2: Optional Stateless HTTP Discovery and Ciphertext Offload"]
        CF["Cloudflare Worker + D1 + R2 (edge/discovery-worker/src/worker.js)"]
        ST["Standalone Node 26 node:http + node:sqlite fallback (proposed standalone.js)"]
    end
    P1 -.->|"Publishes signed numeric ContactBundle and encrypted blobs"| P2
```

### Plane 1: Required stateful P2P and raw UDP mesh

Core networking lives in `@commonwealth/mesh` and `@commonwealth/charter` inside [commonwealth/](../commonwealth/README.md). Operator nodes run `hyperdht --bootstrap` (`hyperdht 6.37.0`), `Hyperswarm` Noise streams (`hyperswarm 4.17.2`), `libudx` bidirectional UDP hole-punching, zero-knowledge Noise `blind-relay` forwarders for symmetric mobile CGNAT and append-only `Hypercore` stores (`hypercore 11.41.2`). A complete node occupies roughly `50 MB` of resident RAM.

Plane 1 requires raw inbound and outbound UDP sockets with strict source-port preservation across at least three independent operators on distinct Autonomous System Numbers (ASNs). Hole-punching fails when an intermediary firewall or proxy rewrites ephemeral UDP source ports. HTTP-only and TCP-only serverless runtimes cannot execute Plane 1 at all:

- **Cloudflare Workers (`cloudflare:sockets`):** The `connect()` API opens outbound TCP sockets only inside an active request handler. Workers forbid persistent global-scope sockets across requests and restrict arbitrary raw UDP ingress to Enterprise `Cloudflare Spectrum` contracts.
- **Google Cloud Run and AWS Lambda:** Both platforms terminate TLS and HTTP at a managed ingress proxy (`PORT=8080` HTTP/1.1, HTTP/2 or gRPC on Cloud Run). Neither runtime exposes raw inbound UDP sockets to application containers.

### Plane 2: Optional stateless HTTP discovery and ciphertext offload

Optional edge discovery lives in [edge/discovery-worker/](../edge/discovery-worker/README.md). The worker exposes `/health`, `/v0/contacts`, `/v0/manifests`, `/v0/blind-mirrors` and `/v0/blind-mirrors/:envelopeId` to cache signed DNS-free `ContactBundle` JSON records, SHA-256 plus Ed25519 release manifests and opaque `x25519-chacha20-poly1305` blind-mirror blobs. It enforces `X-Robots-Tag: noindex, noai, noimageai`, `Cache-Control: no-store` and a regex guard that rejects private key material with HTTP `400`.

Plane 2 holds zero plaintext secrets. If Cloudflare Workers, D1 and R2 disappear together, existing members with a cached numeric `ContactBundle` continue peering directly over Plane 1 (`HyperDHT` and `Hyperswarm`).

## 3. Five candidate deployment architectures

### Model A: Pure Cloudflare serverless (`Workers`, `D1` and `R2` alone)

Model A runs only [edge/discovery-worker/src/worker.js](../edge/discovery-worker/src/worker.js) on Cloudflare's edge network. It handles Plane 2 HTTP discovery and ciphertext offload well, yet it cannot host Plane 1 `HyperDHT` bootstrap or `blind-relay` UDP daemons.

Cloudflare open-sourced its `workerd` runtime under `Apache-2.0`. R2 also speaks the standard S3 object API with `$0` egress fees. D1 exports standard SQLite data directly via `STRICT` tables in [0001_public_index.sql](../edge/discovery-worker/migrations/0001_public_index.sql). However, `worker.js` calls proprietary binding methods (`env.DB.prepare().bind()` for D1 and `env.BUNDLES.put()` or `env.BLIND_MIRRORS.put()` for R2), so running the code off Cloudflare requires a thin adapter.

### Model B: Kubernetes (`AWS EKS`, `GCP GKE`, `DigitalOcean DOKS` or self-hosted `k3s`)

Kubernetes provides portable YAML manifests across large cloud providers for stateless HTTP microservice fleets. For a 3-to-6-operator peer-to-peer federation, Kubernetes introduces severe protocol friction, fixed cost overhead and human operational drag:

- **UDP SNAT breakage:** Default `kube-proxy` iptables or IPVS rules and CNI overlay networks apply node-level Source NAT to pod traffic. That translation remaps outbound UDP source ports and silently breaks `libudx` and STUN hole-punching unless pods set `hostNetwork: true` and `externalTrafficPolicy: Local`, bypassing Kubernetes service networking altogether.
- **Control-plane cost and RAM tax:** Managed `EKS` and `GKE` charge `$0.10/hour` (`~$73/month`) per cluster before provisioning worker VMs. `GKE` credits one zonal cluster per billing account, yet three independent operators need three separate accounts and clusters. Self-hosted `k3s` carries zero software fee. However, its server control plane consumes `500 MB` to `800 MB` of idle RAM (`1.4 GB` to `1.6 GB` with default agents and Traefik) before starting a `50 MB` P2P process.
- **Volunteer SRE centralization (`Test 01`):** Maintaining cluster upgrades, CNI plugins, ingress controllers and storage CSI drivers drives away ordinary volunteer operators. Administration centralizes around the one contributor who debugs Kubernetes control planes.

### Model C: Managed MicroVM and container PaaS (`Fly.io` or `Google Cloud Run`)

Managed container PaaS tools reduce OS patching compared to Kubernetes, yet each imposes sharp transport limits on Plane 1. Google Cloud Run accepts HTTP and gRPC traffic only and drops raw inbound UDP packets.

`Fly.io` supports raw UDP on Firecracker MicroVMs, but its edge routing model imposes four platform-specific constraints:

1. **Dedicated IPv4 surcharge:** UDP is unsupported on shared IPv4 or public IPv6 addresses, forcing each app to pay `$2/month` for a dedicated IPv4 address.
2. **Non-portable bind address:** Application sockets must bind strictly to Fly's internal `fly-global-services` address instead of `0.0.0.0`, because standard wildcard binds break return packet source IP matching.
3. **Anycast middlebox traversal:** Outbound UDP packets traverse Fly's Anycast edge proxies, complicating symmetric P2P hole-punching paths.
4. **Metered bandwidth:** Outbound data transfer is billed per gigabyte (`$0.02/GB` in North America and Europe, rising to `$0.12/GB` in Asia-Pacific and Africa).

### Model D: Pure commodity Linux VPS plus OCI containers or `systemd`

In Model D, independent operators rent `$4` to `$6/month` Linux VMs across unrelated providers or run `$0/month` home Raspberry Pi or mini-PC nodes. Each host runs Plane 1 (`hyperdht`, `blind-relay`, `Hyperswarm` replicas) alongside a local Plane 2 HTTP server backed by SQLite and local disk.

Native host networking (`--network host` or `Network=host`) gives the Linux kernel direct control of UDP source ports with zero NAT middleboxes. Model D achieves maximum provider independence, though running Plane 2 directly on operator VMs brings two operational trade-offs. Operators must terminate public HTTPS and absorb HTTP flood traffic directly on their VPS IPs. Large `pear://` or `git bundle` downloads also consume VPS monthly transfer quotas.

### Model E: Dual-plane hybrid (native Linux P2P nodes plus dual-target Fetch edge)

Model E keeps Plane 1 on three or more independent Linux VPS or home hosts running a single OCI container or `systemd` unit with `Network=host`. Plane 2 remains one standard Web `fetch(request, env)` worker (`edge/discovery-worker/src/worker.js`) paired with a ~`75`-line zero-dependency Node 26 `standalone.js` adapter (`node:http`, `node:sqlite` and local filesystem storage).

During normal operation, Cloudflare Free or `$5` absorbs public HTTPS discovery traffic, DDoS floods and `$0`-egress R2 bundle downloads at `$0/month`. Meanwhile, every operator container bundles and CI-tests `standalone.js` against the exact same `worker.js` routes and `0001_public_index.sql` schema. Dropping Cloudflare requires updating one `ContactBundle` URL and zero code edits.

## 4. Criteria 2, 3 and 4: Simplicity, portability and doing it right the first time

### Why untested portability is fake portability

Shipping SQLite DDL in `migrations/0001_public_index.sql` makes D1 data exportable, yet `worker.js` still calls Cloudflare-specific `env.DB` and `env.BUNDLES` bindings. Claiming portability without an executable fallback forces an emergency rewrite during an actual provider suspension. Testing `worker.js` against both mocked Cloudflare bindings and a live `node:http` plus `node:sqlite` standalone adapter in CI turns provider exit into a configuration change.

### Why host networking is doing P2P right the first time

Default container bridge networks (`docker0` or rootless `slirp4netns`) rewrite outbound UDP source ports under load or port collision. When `hyperdht` binds behind bridge NAT or Kubernetes `kube-proxy` SNAT, remote peers observe stale or mismatched ports and fail hole-punching on home Wi-Fi or mobile hotspots. Binding Plane 1 with `--network host` (or Quadlet `Network=host`) preserves kernel socket mappings on day one and prevents silent NAT degradation.

### Docker Compose versus rootless Podman Quadlet and `systemd`

Every Linux deployment option can share one small OCI `Dockerfile`, while letting each operator pick their preferred supervisor:

| Host supervisor | Daemon and root footprint | Networking mode for Plane 1 | Operational fit for volunteer operators |
|---|---|---|---|
| `docker compose` | Root `dockerd` daemon; `/var/run/docker.sock` grants root | `network_mode: host` | Familiar one-file workflow; fastest start on rented VPS |
| Podman Quadlet (`systemd`) | Daemonless fork-exec under unprivileged UID | `Network=host` in `~/.config/containers/systemd/*.container` | Strongest host isolation; native `systemctl` and `journalctl` logs |
| Native `systemd` unit | Zero container runtime (`node` or `bare` binary only) | Native host sockets | Lowest RAM overhead (`~50 MB` total); suited to `1 GB` VPS or Pi |

Shipping one OCI image supports `docker compose`, Podman Quadlet and even `k3s` if an institutional operator insists on Kubernetes later. Keeping the core substrate inside one single-process `Node` or `Bare` entry point keeps stack complexity low across all three supervisors.

## 5. Criterion 5: Verified cost comparison from `$0` bootstrap to `10,000` members

### Cloudflare Plane 2 exact tier limits and overage profile

| Service and plan | Included monthly or daily quota | Overage behavior and rate | Bootstrap suitability (`0` to `10,000` members) |
|---|---|---|---|
| Workers Free (`$0/mo`) | `100,000` requests/day, `10 ms` CPU/invocation | Hard daily cutoff (`$0` overage risk) | Covers `$0` bootstrap and early cohorts safely |
| Workers Paid (`$5/mo`) | `10M` requests/mo, `30M` CPU ms/mo | `$0.30/M` requests, `$0.02/M` CPU ms | Covers `1,000` to `10,000` active members |
| D1 Free (`$0/mo`) | `5M` rows read/day, `100K` rows written/day, `5 GB` total (`500 MB`/DB) | Hard daily cap (`$0` overage risk) | Holds ~`100,000+` contact and manifest rows |
| D1 Paid (bundled in `$5/mo`) | `25B` rows read/mo, `50M` rows written/mo, `10 GB`/DB | `$0.001/M` rows read, `$1.00/M` rows written | Far above `10,000`-member discovery load |
| R2 Permanent Free (`$0/mo`) | `10 GB-month` storage, `1M` Class A writes/mo, `10M` Class B reads/mo | **`$0/GB` egress**; `$0.015/GB-month` over `10 GB` | Zero egress cost for `pear://` and `git bundle` mirrors |

### Independent ASN VPS providers for Plane 1 and Plane 2 fallback

| Provider and plan | Compute, RAM and disk | Included transfer | Approximate monthly price |
|---|---|---|---|
| Hetzner Cloud (`CX23` x86 / `CAX11` ARM) | `2 vCPU`, `4 GB` RAM, `40 GB` NVMe | `20 TB` EU (`1` to `2 TB` US) | `~€5.49` to `€5.99/mo` (`~$6.00` to `$6.50/mo`) |
| OVHcloud (`VPS-1`) | `2 vCores`, `4 GB` RAM, `40 GB` NVMe | Unmetered `500 Mbps` port | `~$4.50` to `$5.35/mo` |
| Vultr / DigitalOcean basic tiers | `1 vCPU`, `1 GB` RAM, `25 GB` SSD | `1,000 GiB` transfer | `$3.50` to `$6.00/mo` (`4 GB` tier: `$20` to `$24/mo`) |
| Home fiber (Raspberry Pi / mini-PC) | `4` to `8 GB` RAM, local SSD | Residential ISP quota | `$0/mo` marginal hosting on residential ASN |

A three-operator independent federation running Model E costs roughly `$9` to `$18/month` in total (`$0` to `$6/month` per human operator, plus `$0` on Cloudflare Free). By comparison, three independent operators running separate managed `EKS` or `GKE` clusters pay `~$219/month` (`3 x $73/month`) in control-plane fees alone before buying worker VMs or load balancers.

## 6. Criterion 6: Five additional considerations that often get missed

### 1. Denial-of-wallet (billing-amplification attacks)

Metered cloud egress (`~$0.09/GB` on major hyperscalers) and uncapped pay-per-invocation functions let a small request flood drain a noncommercial treasury overnight. Cloudflare Workers Free fails closed at `100,000` requests/day with a `$0` ceiling, while R2 charges `$0/GB` egress even under heavy bundle downloads. Flat-rate VPS plans (`OVH` unmetered `500 Mbps` or `Hetzner` `20 TB` cap) bound worst-case monthly bills to a single predictable invoice.

### 2. Single-account suspension blast radius and jurisdictional spread

Hosting all nodes under one cloud billing account creates a single administrative kill switch even when every repository is open-source. Model E separates Plane 1 across three unrelated human billing accounts and jurisdictions (for example Germany or Finland, Canada or France and United States residential fiber). Cloudflare and GitHub hold only public signatures and client-encrypted ciphertext, so losing either account disables neither the charter nor peer mesh routing.

### 3. BGP and ASN independence against correlated cloud outages

Three VMs inside one cloud vendor or behind one Anycast edge share one routing control plane and one support queue. Publishing direct numeric IPv4 and IPv6 sockets across distinct ASNs in `ContactBundle` ensures members keep connecting when an entire cloud provider suffers a BGP outage or TLS certificate lapse.

### 4. Offline laptop developer parity

Contributors on flights or restricted networks must boot Plane 1 and Plane 2 locally in under `5` seconds using `node` alone (`node:sqlite` plus loopback UDP). Requiring cloud login tokens, Terraform remote state or a `2 GB` local Kubernetes VM slows iteration and excludes contributors with modest hardware.

### 5. Append-only storage growth and cold-backup verification

`Hypercore` logs and blind-mirror caches grow monotonically unless operators prune expired records. Plane 2 must enforce `expires_at` sweeps on `blind_mirror_pointers` and expired ciphertext files, while operators periodically verify `scrypt` plus `ChaCha20-Poly1305` `ColdBackup` restores under [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) Drill 4.

## 7. Head-to-head comparison matrix across all five models

| Evaluation criterion | Model A: Pure Cloudflare | Model B: Kubernetes (`EKS`/`GKE`/`k3s`) | Model C: `Fly.io` / Cloud Run | Model D: Pure Linux VPS / Pi | Model E: Dual-plane hybrid (proposed) |
|---|---|---|---|---|---|
| Plane 1 raw UDP support | No (`Spectrum` Enterprise only) | Caveat (needs `hostNetwork: true`) | No (Cloud Run) / Caveat (`Fly.io` IPv4 + `fly-global-services`) | Yes (native kernel UDP) | Yes (native kernel UDP) |
| Stack simplicity (`Test 01`) | High (HTTP only; incomplete) | Low (`500 MB`–`1.6 GB` control plane; high SRE burden) | Medium (platform glue) | High (one OCI or `systemd` unit) | High (one host unit + one `worker.js`) |
| Pivot speed and zero lock-in | Medium (proprietary bindings) | Medium (cloud LB/CSI drift) | Low (`fly-global-services` + Anycast) | High (`<15` min VPS move) | High (CI-tested `standalone.js` fallback) |
| Right-first-time protocol fidelity | No (missing Plane 1) | Caveat (`kube-proxy` SNAT hazard) | Caveat (Anycast UDP middlebox) | Yes (`Network=host` default) | Yes (`Network=host` + standard `fetch`) |
| Monthly cost (3 operators) | `$0`–`$5/mo` (Plane 2 only) | `~$219/mo` (`EKS`/`GKE` control planes) + VMs | `$6`–`$30/mo` + `$0.02`–`$0.12/GB` | `$0`–`$18/mo` (`$0`–`$6` per human) | `$0`–`$18/mo` (`$0`–`$6` per human + `$0` CF Free) |
| Denial-of-wallet and ASN resilience | Low (1 account, 1 ASN) | Medium (costly multi-account) | Low (metered egress, 1 Anycast edge) | Medium (VPS faces raw HTTPS floods) | High (CF Free absorbs floods + 3 ASNs) |
| Overall verdict | Incomplete (Plane 2 only) | Reject (wrong fit for 3–6 P2P nodes) | Reject (UDP friction and metered egress) | Strong baseline; harder HTTP DDoS defense | **Recommended target topology** |

## 8. Recommendations and proposed next engineering steps

[07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) and [10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) remain unchanged as enacted decisions. The four items below are proposed engineering refinements for founder approval, kept separate from ratified policy:

1. **Retain `ADR 0002` Plane 2 on Cloudflare Free (`$0/month`) initially:** Keep Cloudflare Workers, D1 and R2 on the `$0` Free tier during founding drills. Daily quota cutoffs enforce a hard zero-dollar billing ceiling, while R2 absorbs binary downloads at `$0/GB` egress.
2. **Reject Kubernetes and Anycast container PaaS for founding nodes:** Do not adopt `EKS`, `GKE`, `DOKS`, `k3s`, `Fly.io` or `Cloud Run` for founding Commonwealth operators. Keep Plane 1 directly on commodity Linux kernels with raw UDP socket preservation.
3. **Ship and CI-test a ~`75`-line `standalone.js` adapter for `edge/discovery-worker/`:** Add a zero-dependency Node 26 adapter (`node:http`, `node:sqlite` and local filesystem storage) alongside `src/worker.js` and verify both targets in the `infra-and-edge` CI shard. Every pull request then proves Cloudflare exit works with zero code changes.
4. **Package one OCI `Dockerfile`, `compose.yaml` (`network_mode: host`) and rootless Podman Quadlet template:** Bundle Plane 1 (`hyperdht --bootstrap`, `blind-relay` and mesh replica) plus Plane 2 (`standalone.js`) into one reproducible host package. Onboarding the two temporary VPS hosts in [Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1) and future permanent operators across Hetzner, OVH, Vultr or home hardware then takes one reproducible setup command.

**Keep peer transport on plain Linux sockets, test the edge fallback on every commit and never let a cloud vendor hold the keys.**
