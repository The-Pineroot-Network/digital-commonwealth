# 11 — Infrastructure Portability, Simplicity and Deployment Architecture Research

**Status:** This comparative infrastructure study follows [07 — ADR 0001](../adr/0001-foundational-architecture-decision.md) (`Pear 3.8.0` and `Hypercore 11.41.2`, ratified 2026-12-07). [10 — ADR 0002](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) enacted the core recovery monorepo, `README.md` front page, `scripts/run-shard.sh` CI shards and `terraform/github.tf` repository rulesets. [12 — ADR 0003](../adr/0003-host-network-linux-operators-and-serverless-removal.md) removes the Cloudflare serverless tier of `10 — ADR 0002` and enacts host-network Linux operator packaging around NixOS as the primary operator platform plus a zero-Docker `systemd` escape hatch. Section 7 locks in the initial three-node WAN drill target for [Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1). That topology pairs `Operator A` (`OVHcloud US`), `Operator B` (`Hetzner Europe`) and `Operator C` (a home dedicated NixOS server behind Starlink CGNAT), while Section 6 provider evaluations stay comparative references. Long-term multi-operator hosting diversity across future community stewards, legal structure and permanent member applications remain open; no exclusive hosting provider, legal structure or permanent member application has been selected.

**Companion documents:** [README](../README.md) · [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md) · [04 — Threat Model and Architectural Invariants](../docs/digital-commonwealth-threat-model.md) · [07 — Foundational Architecture Decision Record](../adr/0001-foundational-architecture-decision.md) · [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) · [09 — Community Services Architecture and Implementation Roadmap](../docs/digital-commonwealth-services-roadmap.md) · [10 — Monorepo, Portable CI and Replaceable Bootstrap Infrastructure Decision Record](../adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md) · [12 — Host-Network Linux Operator Packaging and Serverless Tier Removal Decision Record](../adr/0003-host-network-linux-operators-and-serverless-removal.md) · [Operator Deployment Guide](../deploy/README.md) · [Next Steps and Development Roadmap](digital-commonwealth-next-steps.md)

---

## Part I: OS and stack management architecture

## 1. Purpose and the six evaluation criteria

This study resolves two engineering questions for Digital Commonwealth operator deployments on `Pear 3.8.0` and `Hypercore 11.41.2`. First, it determines which Linux OS and deployment stack runs persistent peer nodes with the highest reproducibility and lowest maintenance friction. Second, it evaluates US, North American and budget bare-metal hosts for NixOS operators serving an initial US member base.

Six concrete criteria govern both evaluations across volunteer and founder-operated nodes:

1. **Wire-level protocol need:** Un-SNATted raw bidirectional UDP sockets (`libudx` hole-punching), persistent ~`50 MB` daemon memory and local `Hypercore` log storage.
2. **Stack simplicity:** Fewest moving parts, protocols and runtimes for volunteer operators under [08 — Reference Deployment Specification](../docs/digital-commonwealth-reference-deployment.md) Test 01.
3. **Portability and `<5`-minute pivot speed:** Moving an operator node across unrelated hosts or home hardware with zero code changes and zero vendor API bindings.
4. **Doing it right the first time:** Preserving kernel UDP source ports and deterministic machine state from day one without shims built for HTTP web apps.
5. **Verified cost:** Primary-source `$0` to `$6/month` entry economics (or `$10` to `$25/month` dedicated servers) across home hardware and independent Autonomous System Number (ASN) hosts.
6. **Operational resilience:** Hard billing ceilings against denial-of-wallet floods, multi-account jurisdictional diversity, BGP and ASN independence and `<5`-second offline laptop parity.

## 2. Gate 0: Raw UDP and persistent process eligibility

Round 2 eliminated non-free software at a hard licensing gate before comparing technical scores. Deployment platforms face an equivalent eligibility gate called **Gate 0** before entering contention. *Can the platform run a persistent ~`50 MB` process binding un-SNATted raw inbound and outbound UDP sockets with predictable source-port preservation?*

Five popular cloud patterns fail Gate 0 and leave contention before scoring begins:

| Eliminated cloud pattern | Raw UDP ingress and egress behavior | Control-plane overhead and cost | Gate 0 verdict |
|---|---|---|---|
| Cloudflare `Workers`, `D1` and `R2` (`cloudflare:sockets`) | Outbound TCP inside requests only; forbids global DHT sockets; raw UDP requires Enterprise `Spectrum` | `$0` to `$5/mo` for HTTP only; Enterprise UDP contract out of reach | Eliminated |
| Google Cloud Run and AWS Lambda | Managed proxies terminate HTTP, HTTPS and gRPC (`PORT=8080` on Cloud Run); raw inbound UDP drops | Per-request billing with zero persistent UDP socket support | Eliminated |
| Managed Kubernetes (`AWS EKS`, `GCP GKE`, `DOKS`) | Default `kube-proxy` and CNI overlays apply Source NAT to UDP ports unless bypassed with `hostNetwork: true` | `$0.10/hr` (`~$73/mo` per cluster or `~$219/mo` for 3 operators) before worker VMs | Eliminated |
| Self-hosted Kubernetes (`k3s`) | Default CNI and `kube-proxy` remap UDP source ports unless bypassed with `hostNetwork: true` | `500 MB` to `1.6 GB` idle control-plane RAM to supervise one `50 MB` daemon | Eliminated |
| Anycast MicroVM PaaS (`Fly.io`) | Requires paid dedicated IPv4 (`$2/mo`), binds to `fly-global-services` instead of `0.0.0.0` and traverses Anycast proxies | `$2/mo` IPv4 surcharge plus `$0.02` to `$0.12/GB` metered bandwidth | Eliminated |

HTTP serverless runtimes fail Gate 0 on transport mechanics alone. Cloudflare `Workers` restricts `connect()` to outbound TCP inside active requests and excludes raw UDP outside Enterprise `Cloudflare Spectrum` agreements. Google Cloud Run and AWS Lambda terminate HTTP or gRPC at managed edge proxies and drop raw inbound UDP datagrams.

Kubernetes (`EKS`, `GKE`, `DOKS` and `k3s`) fails Gate 0 through UDP Source NAT and fixed overhead. Default `kube-proxy` iptables or IPVS rules rewrite outbound UDP source ports and break `libudx` hole-punching unless pods set `hostNetwork: true`. Bypassing Kubernetes networking removes its core abstraction while keeping a `~$73/month` `EKS` or `GKE` cluster fee (`~$219/month` across three operators) or `500 MB` to `1.6 GB` of `k3s` RAM.

Anycast MicroVM PaaS (`Fly.io`) fails Gate 0 because its UDP proxy breaks portable Linux sockets and flat-rate economics. Operators must pay `$2/month` for a dedicated IPv4 address, bind sockets to `fly-global-services` and pass traffic through Anycast middleboxes. Metered egress (`$0.02` to `$0.12/GB`) also exposes noncommercial operators to uncapped bandwidth invoices.

## 3. Why serverless "Plane 2" was retired

An earlier architecture paired Linux P2P hosts ("Plane 1") with a Cloudflare `Workers`, `D1` and `R2` HTTP tier ("Plane 2") plus a `standalone.js` shim. That dual-plane layout failed Criteria 1 and 2 once Gate 0 proved every operator already runs a persistent Linux host for raw UDP. Once three Linux UDP nodes exist, every capability assigned to "Plane 2" already works inside `commonwealth/`:

1. **Database and package manifests:** `GitExchangeService` in [git_exchange.js](../commonwealth/services/git_exchange.js) replicates SHA-256 and Ed25519 signed `git bundle` and `pear://` manifests inside `Hypercore` feeds. Adding `D1` SQLite introduces a centralized database that cannot speak `Hyperswarm`.
2. **Offline encrypted store-and-forward:** `BlindMirrorStore` in [mesh_node.js](../commonwealth/packages/mesh/mesh_node.js) stores opaque `X25519` and `ChaCha20-Poly1305` ciphertext over `Hyperswarm` across surviving operators. Adding `R2` and an HTTP `PUT` worker forces member clients to maintain two separate network stacks.
3. **Bootstrap discovery:** Single-use `cw-invite:v0:` tokens embed numeric `ip:port` bootstrap sockets and public keys directly. A signed `ContactBundle` (`~400 bytes` of JSON) fits straight inside the Git repository without running serverless compute.
4. **Transfer bandwidth:** Entry Linux VPS plans on OVHcloud (`500 Mbps` unmetered) and Hetzner absorb hundreds of thousands of peer syncs monthly over `Hyperswarm`. Members fetch updates straight from peer operators with zero per-request cloud egress fees.

```mermaid
flowchart TD
    M["Members and Builders (Pear 3.8.0 / Bare / cw CLI)"]
    M <-->|"Raw UDP libudx hole-punching and Hyperswarm Noise"| O1
    M <-->|"Raw UDP libudx hole-punching and Hyperswarm Noise"| O2
    M <-->|"Raw UDP libudx hole-punching and Hyperswarm Noise"| O3
    subgraph O1["Operator 1 (Independent ASN VPS or Home Workstation)"]
        P1["BootstrapNode + OperatorMeshNode + BlindMirrorStore (NixOS systemd)"]
    end
    subgraph O2["Operator 2 (Independent ASN VPS or Home Workstation)"]
        P2["BootstrapNode + OperatorMeshNode + BlindMirrorStore (NixOS systemd)"]
    end
    subgraph O3["Operator 3 (Independent ASN VPS or Home Workstation)"]
        P3["BootstrapNode + OperatorMeshNode + BlindMirrorStore (NixOS systemd)"]
    end
    O1 <-->|"Hypercore Replication and Blind Mirrors"| O2
    O2 <-->|"Hypercore Replication and Blind Mirrors"| O3
    O1 <-->|"Hypercore Replication and Blind Mirrors"| O3
```

Collapsing the architecture into one UDP-native plane removes the `wrangler` toolchain, D1 SQL migrations, R2 bucket bindings and the `standalone.js` shim. Operators configure one Node runtime and one UDP port (`49737/udp`) instead of maintaining dual HTTP and P2P code paths.

## 4. Post-Gate-0 Linux stack contenders: detailed pros and cons tables

Four Linux provisioning and runtime stacks pass Gate 0 because each runs on a real Linux kernel with untouched UDP ports. Each contender receives an objective Pros and Cons evaluation below so outside engineers can inspect every engineering trade-off directly.

### Contender 1: Declarative NixOS (`flake.nix`, `disko`, `nixos-anywhere` and custom ISOs)

Declarative NixOS models the entire operator machine in [flake.nix](../flake.nix), [module.nix](../nix/module.nix), [package.nix](../nix/package.nix) and [disko.nix](../nix/disko.nix). One pinned flake builds both bootable custom ISOs and remote SSH deployments over `nixos-anywhere`.

| Pros of NixOS | Cons and operational gotchas of NixOS |
|---|---|
| **Whole-machine functional closure:** Bootloader, GPT partitions ([disko.nix](../nix/disko.nix)), `nftables` `49737/udp` rules and `net.core.rmem_max = 7500000` live in one pure expression. That closure also pins SSH keys, the `systemd` unit ([module.nix](../nix/module.nix)) and the Node package ([package.nix](../nix/package.nix)). | **ELF C++ linking on Holepunch native addons:** `readelf -d` inspection of our six locked prebuilds (`udx-native 1.22.3`, `sodium-native 5.2.2`, `rocksdb-native 3.21.0`, `quickbit-native 2.4.9`, `simdle-native 1.3.10` and `fs-native-extensions 1.6.0`) confirms zero install-time download scripts. Yet running them on NixOS requires `libstdc++.so.6` and `libgcc_s.so.1` plus pruning bundled Android and musl `prebuilds/*` directories before `autoPatchelfHook` runs (solved in [package.nix](../nix/package.nix)). |
| **Atomic boot generations and instant rollback:** Every `nixos-rebuild switch` creates an immutable system generation in the bootloader. Operators roll back a broken firewall or kernel change in seconds with zero half-upgraded packages. | **Memory overhead during `kexec` and on-box builds:** `nixos-anywhere` loads an in-memory installer requiring `>= 2 GB` RAM, so `512 MB` and `1 GB` micro-VMs hit OOM without a custom ISO. On-box `nixpkgs` evaluation needs `2` to `4 GB` RAM, so evaluating locally via `nixos-rebuild switch --target-host` keeps the running VPS at `~200` to `250 MB` resident RAM. |
| **Zero Docker daemon or bridge NAT:** The `systemd` service binds raw `49737/udp` sockets straight to the kernel interface with zero container daemon, zero bridge NAT and zero `iptables` chain clobbering. | **World-readable `/nix/store`:** Files in `/nix/store` are readable by all local users, so private keys (`operator-identity.json`) must never enter Nix expressions. Generating keys at runtime inside mode `0700` `/var/lib/commonwealth` or loading `/run/agenix/...` via `environmentFile` keeps secrets out of the store. |
| **Two independent deployment paths:** Operators boot a custom ISO (`nixosConfigurations.commonwealth-operator-iso`) on bare metal or ISO-capable VPS panels. Alternatively, `nixos-anywhere` (`kexec` plus `disko`) converts a stock Linux VPS over SSH into NixOS in ~3 minutes. | **Static IP gateway setup on non-DHCP hosts:** Providers using static network routing (OVH bare metal and BuyVM) lose connectivity after `kexec` reboot unless `networking.interfaces` and gateway routes are declared upfront. Operators capture static IPv4, prefix length and gateway values before launching `nixos-anywhere`. |
| **Zero-hash npm lockfile reuse:** `importNpmLock` reads SRI SHA-512 hashes straight from [package-lock.json](../commonwealth/package-lock.json), removing manual `npmDepsHash` edits whenever JS dependencies update. | **Nix learning curve for unrelated co-stewards (`Test 01`):** A volunteer steward unfamiliar with Nix expressions faces friction during emergency fixes. Keeping an ~80-line plain `systemd` escape hatch ([bootstrap-operator.sh](../scripts/bootstrap-operator.sh)) prevents Nix from blocking non-Nix operators. |

### Contender 2: Docker Compose and Podman OCI containers (`--network host`)

Container packaging bundles Node and locked Holepunch binaries in an OCI image run with `--network host` under Docker Compose or Podman Quadlet. On the surface it looks portable, yet in host-level P2P operations it introduces failure modes that NixOS eliminates.

| Pros of Docker and OCI containers | Cons and production failure modes (why rejected) |
|---|---|
| **Familiar web-app CLI syntax:** Developers who already ship HTTP microservices know `docker compose` commands and image tags. | **Stops at the container boundary:** Host kernel UDP buffer sysctls, `ufw` or `nftables` firewalls, SSH keys, disk partitions and base `apt` packages still drift imperatively outside the image. |
| **Userland library bundling:** An OCI image tarball ships identical Node and native C++ shared libraries inside the container filesystem. | **`dockerd` clobbers host firewalls:** Docker injects raw `iptables` `DOCKER` chains that routinely bypass `ufw` and `nftables` host policies and expose unintended sockets. |
| | **Silent UDP hole-punching breakage:** Default container bridge networking (`docker0` and `slirp4netns`) silently Source-NATs outbound UDP packets and breaks `libudx` traversal unless `--network host` is enforced everywhere. |
| | **Privileged daemon socket and UID drift:** `dockerd` listens on root socket `/var/run/docker.sock`, while rootless Docker and Podman `subuid` mapping routinely break `/var/lib/commonwealth` file ownership across image upgrades. |

### Contender 3: Plain Debian or Ubuntu with hardened `systemd` and `cloud-init`

Running [operator_daemon.js](../commonwealth/cli/operator_daemon.js) straight under host `systemd` via [bootstrap-operator.sh](../scripts/bootstrap-operator.sh) removes every container runtime and every Nix abstraction. It targets low-RAM micro-VMs, existing non-Nix Raspberry Pis and co-stewards who only know standard Linux shell administration.

| Pros of plain Linux and `systemd` | Cons of plain Linux and `systemd` |
|---|---|
| **Lowest possible RAM floor:** Eliminates container engines and Nix evaluation, running at `~120 MB` OS plus `~50 MB` daemon on `512 MB` to `1 GB` VMs or an existing Raspberry Pi without wiping its disk. | **Imperative host configuration drift:** Mutable `/etc` files, manual `ufw` edits and `apt upgrade` cycles diverge across nodes and across months of maintenance. |
| **Native host inspection tools:** Standard `systemctl` and `journalctl` commands work identically across Debian, Ubuntu and Raspberry Pi OS. | **Distribution runtime variance:** Node `26.x` package sources and `libstdc++` versions differ across Debian, Ubuntu and ARM Linux releases. |
| **Lowest barrier for `Test 01` co-stewards:** One ~80-line shell script ([bootstrap-operator.sh](../scripts/bootstrap-operator.sh)) or `cloud-init` user-data file lets any Linux administrator recover a node in under five minutes. | **No atomic OS generation rollback:** A mistyped firewall rule, broken sysctl or failed kernel update can cut off SSH with zero automatic previous boot generation. |

### Contender 4: Multi-provider VM Terraform versus NixOS machine management

Repository governance in [github.tf](../terraform/github.tf) uses Terraform appropriately because GitHub exposes one repository control plane. Using Terraform to provision operator virtual machines across unrelated VPS clouds creates vendor lock-in without solving OS management.

| Pros of VM-level Terraform | Cons of VM-level Terraform |
|---|---|
| **Single-control-plane governance:** Enforces `main` branch protection rulesets, secret scanning and push protection cleanly inside [github.tf](../terraform/github.tf). | **Zero HCL portability across VPS vendors:** Provider resource blocks (`hcloud_server`, `vultr_instance` and `digitalocean_droplet`) share no common schema and cannot migrate across providers. |
| **Automatable cloud API allocation:** Useful only when an operator wants scripted cloud DNS or floating IP creation on one specific vendor API. | **Excludes physical bare metal and home hardware:** Residential mini-PCs, extra workstations and low-cost dedicated servers without cloud APIs have zero Terraform VM providers. |
| | **Secret `.tfstate` operational hazard:** State files accumulate host secrets that demand encrypted remote state storage, while NixOS owns 100% of machine state directly. |

## 5. Stack comparison matrix and enacted recommendation (`12 — ADR 0003`)

The matrix below scores all four Gate 0 survivors across the six evaluation criteria from Section 1:

| Criterion | Contender 1: Declarative NixOS (`flake.nix` and `nixos-anywhere`) | Contender 2: Docker and Podman OCI (`--network host`) | Contender 3: Plain Debian/Ubuntu `systemd` + `cloud-init` | Contender 4: Multi-provider VM Terraform |
|---|---|---|---|---|
| 1. Wire-level UDP fidelity | Yes (direct kernel sockets and declarative `net.core.rmem_max`) | Caveat (breaks silently unless `--network host` is enforced) | Yes (direct kernel sockets) | Yes (underlying Linux VM only) |
| 2. Stack simplicity (`Test 01`) | High for Nix operators (one flake); mitigated by escape hatch | Medium (container daemon plus separate host firewall and sysctl config) | Highest (zero container engine; `node` and `systemd`) | Low (per-vendor HCL plus separate OS config) |
| 3. Portability and `<5`-min pivot | Highest (custom ISO or `nixos-anywhere` across any x86/ARM Linux) | High for app userland; low for host firewall and disk setup | High (`cloud-init` and POSIX script across Debian/Ubuntu) | Low (vendor-locked schemas; excludes home hardware) |
| 4. Right-first-time fidelity | Highest (atomic generations, `nftables`, `disko` and `importNpmLock`) | Low (`dockerd` `iptables` clobbering and UID ownership drift) | Medium (mutable `/etc` and manual `apt` drift) | Low (duplicates config per cloud API) |
| 5. Monthly cost (`3` operators) | `$0` to `$18/mo` (`>= 2 GB` RAM for `kexec` or custom ISO on smaller nodes) | `$0` to `$18/mo` | `$0` to `$18/mo` (boots even on `512 MB` VMs) | `$0` to `$18/mo` (excludes home hardware) |
| 6. Resilience and offline parity | Highest (local `nix build` VM tests plus offline `operator_daemon.js`) | Medium (daemon runtime overhead locally) | High (direct local `operator_daemon.js`) | Medium (central `.tfstate` hazard) |
| **Verdict** | **Enacted primary operator platform** | **Rejected** | **Enacted zero-Docker escape hatch** | **Rejected for VMs (`github.tf` only)** |

Under [12 — ADR 0003](../adr/0003-host-network-linux-operators-and-serverless-removal.md), **NixOS is the primary operator platform**, packaged in [flake.nix](../flake.nix), [module.nix](../nix/module.nix), [package.nix](../nix/package.nix) and [disko.nix](../nix/disko.nix). Docker and Podman OCI containers are excluded completely because host-firewall clobbering, bridge SNAT hazards, root daemon sockets and UID mapping bugs add failure modes with zero protocol benefit.

Plain `systemd` stays as an explicit zero-Docker escape hatch via [bootstrap-operator.sh](../scripts/bootstrap-operator.sh) and [Operator Deployment Guide](../deploy/README.md). Non-Nix co-stewards under `Test 01`, `512 MB` to `1 GB` micro-VMs and existing Raspberry Pis can run the exact same [operator_daemon.js](../commonwealth/cli/operator_daemon.js) process without rewriting their host OS.

---

## Part II: US, North American and budget bare-metal hosting provider evaluation for NixOS

## 6. US, North American and budget bare-metal provider evaluation for NixOS

Evaluating hosting providers for an initial community concentrated in the United States shifts focus toward North American latency, NixOS installation friction, RAM headroom and bandwidth overage billing traps. Prices below reflect verified public list pricing at evaluation time and remain comparative proposals for founder review.

### The US bandwidth overage divide and NixOS RAM floor

Running `nixos-anywhere` (`kexec` plus `disko`) comfortably requires `>= 2 GB` RAM (`4 GB` preferred for headroom), while running the live NixOS node uses `~200` to `250 MB` resident RAM. Mainstream US developer clouds (`DigitalOcean`, `Linode / Akamai` and `Vultr`) charge `$20` to `$24/month` for `4 GB` RAM VMs and bill **`$10.00/TB` (`$0.01/GB`)** for bandwidth overages past `4 TB`.

Alternative US and Canadian VPS providers break both the `$20/month` price floor and the `$10/TB` overage penalty:

1. **Hetzner Cloud US (`Ashburn, VA` and `Hillsboro, OR`):** Prices `4 GB` RAM (`CPX21`/`CPX22` x86) around `~$6.00` to `$10.50/month` (`~€5.49` in EU) with **`€1.00/TB` (`~$1.10/TB`)** overages, which is `10x` cheaper than mainstream US clouds. Hetzner Cloud also mounts a built-in official NixOS ISO inside the web console, though US plans include `1 TB` to `2 TB` outbound transfer instead of the `20 TB` EU quota.
2. **OVHcloud US (`Vint Hill, VA` and `Hillsboro, OR`):** Offers `VPS-1` (`4 GB` RAM, `40 GB` NVMe) at `~$4.54` to `$5.35/month` with **unmetered `500 Mbps` traffic**, capping monthly exposure against denial-of-wallet sync floods. Operators convert the stock Debian or Ubuntu image over SSH using `nixos-anywhere` with zero extra vendor fees.
3. **BuyVM (`Las Vegas, NV`, `New York, NY` and `Miami, FL`):** Provides AMD Ryzen KVM slices (`$7/month` `2 GB`, `$15/month` `4 GB`) with **unmetered `1 Gbps` US bandwidth** and custom ISO uploads (`commonwealth-operator-iso`). Static IPv4 routing requires explicit `networking.interfaces` and gateway rules before rebooting.
4. **Netcup US (`Manassas, VA`):** Offers `8 GB` RAM and `256 GB` NVMe on `VPS 1000` (`~$13` to `$17/month`) or dedicated-core AMD EPYC `RS 1000` (`~$18` to `$23/month`, contract-dependent) with custom DVD ISO upload support.

### Budget bare-metal dedicated servers (`$11` to `$40/month`)

Physical dedicated servers remove noisy-neighbor CPU steal and hypervisor inspection while offering `8 GB` to `64 GB` ECC RAM for Nix evaluation:

1. **OVH Eco / Kimsufi (`Beauharnois, Quebec`, `~15 ms` to US East and Midwest):** Costs `$11` to `$20/month` (plus a 1-month setup fee unless waived on annual billing). Each server provides `8` to `32 GB` physical ECC RAM, SSD or HDD storage and **unmetered `100 Mbps` to `1 Gbps`** traffic. Operators install via OVH Rescue Mode plus `nixos-anywhere` with explicit static IPv4 gateway declarations.
2. **Nocix / Wholesale Internet (`Kansas City, MO`, central US):** Costs `$20` to `$25/month` for physical Xeon or Core i5 bare metal (`16 GB` RAM and generous or unmetered `1 Gbps` transfer) with central US routing. Older single-disk hardware raises drive failure risk and requires automated off-site encrypted backups.
3. **Hetzner Server Auction (`Hetzner Europe` only):** Offers `~€30` to `€40/month` for `64 GB` RAM, dual-NVMe RAID1 and `20 TB`+ included traffic (`€1/TB` overage). Hetzner runs no US auction bare metal (`~85` to `110 ms` RTT to US East), so auction machines suit a European co-steward node.

### NixOS VPS and bare-metal provider decision table

| Provider and tier | Regions | RAM and CPU | Disk | Data plan and overage | Monthly cost | NixOS install method | Primary pros and cons |
|---|---|---|---|---|---|---|---|
| **Hetzner Cloud US** (`CPX21` / `CPX22`) | Ashburn, VA; Hillsboro, OR | `4 GB` RAM, `2` to `3` shared vCPU | `40` to `80 GB` NVMe | `1` to `2 TB` outbound; **`€1.00/TB`** (`~$1.10/TB`) overage | `~$6.00` to `$10.50/mo` | Built-in official NixOS ISO or `nixos-anywhere` | **Pro:** Official NixOS ISO, `10x` cheaper overages, East + West US. **Con:** Lower US transfer cap (`1`–`2 TB`) than EU (`20 TB`). |
| **Hetzner Cloud Europe** (`CX23` x86 / `CAX11` ARM) | European regions | `4 GB` RAM, `2` vCPU | `40 GB` NVMe | **`20 TB` outbound; `€1.00/TB` overage** | `~€5.49` to `€5.99/mo` (`~$6.00` to `$6.50/mo`) | Built-in official NixOS ISO or `nixos-anywhere` | **Pro:** `20 TB` EU transfer (`10x`–`20x` US cap), built-in NixOS ISO, independent European jurisdiction. **Con:** `~95` to `115 ms` RTT to US East (affects initial lookup only, not direct US-to-US `libudx` streams). |
| **OVHcloud US** (`VPS-1`) | Vint Hill, VA; Hillsboro, OR | `4 GB` RAM, `2` to `4` vCores | `40 GB` NVMe | **Unmetered `500 Mbps`** | `~$4.54` to `$5.35/mo` | `nixos-anywhere` (`kexec` + `disko`) over SSH | **Pro:** Lowest price for `4 GB` RAM + unmetered traffic. **Con:** No custom ISO upload; verify static/DHCP route during `kexec`. |
| **BuyVM** (`KVM Slice`) | Las Vegas, NV; New York, NY; Miami, FL | `2 GB` (`$7`) or `4 GB` (`$15`) Ryzen | `40` to `80 GB` NVMe | **Unmetered `1 Gbps`** | `$7.00` to `$15.00/mo` | Custom ISO upload (`commonwealth-operator-iso`) | **Pro:** Custom ISO upload, unmetered `1 Gbps`, fast Ryzen cores, privacy-friendly billing. **Con:** Static IPv4 gateway config required; frequent stock sellouts. |
| **Netcup US** (`VPS 1000` / `RS 1000`) | Manassas, VA | `8 GB` RAM (`VPS 1000` or EPYC `RS 1000`) | `256 GB` NVMe | `80 TB` / generous `1`–`2.5 Gbps` cap | `~$13.00` to `$23.00/mo` | Custom DVD ISO upload or `nixos-anywhere` | **Pro:** `8 GB` RAM + `256 GB` NVMe headroom, custom ISO support. **Con:** Contract cancellation windows and strict billing verification. |
| **Vultr US** (`Regular` / `High Freq`) | `10+` US cities | `2 GB` (`$10`–`$12`) or `4 GB` (`$20`–`$24`) | `55` to `80 GB` NVMe | `2` to `3 TB`; **`$10.00/TB`** overage | `$10.00` to `$24.00/mo` | Custom ISO upload or `nixos-anywhere` | **Pro:** Wide US city coverage and easy custom ISO upload. **Con:** `$20`–`$24/mo` at `4 GB` RAM plus `$10/TB` overage penalty. |
| **Linode / Akamai US** | Newark, Atlanta, Dallas, Chicago, Fremont | `4 GB` RAM, `2` shared vCPU | `80 GB` SSD | `4 TB`; **`$10.00/TB`** overage | `$24.00/mo` | `nixos-anywhere` or custom Finnix disk image | **Pro:** Mature US network and wide region spread. **Con:** `4x` costlier than OVH/Hetzner for `4 GB` RAM plus `$10/TB` overages. |
| **DigitalOcean US** (`Basic Droplet`) | New York, San Francisco, Atlanta | `4 GB` RAM, `2` shared vCPU | `80 GB` SSD | `4 TB`; **`$10.00/TB`** overage | `$24.00/mo` | `nixos-anywhere` (`kexec` + `disko`) | **Pro:** Familiar UI and predictable panel. **Con:** No custom ISO upload; `$24/mo` price and `$10/TB` overage fee. |
| **OVH Eco / Kimsufi** (Dedicated Metal) | Beauharnois, Quebec (`~15 ms` to US East) | `8` to `32 GB` physical ECC RAM | `1`–`2` SSD/HDD (`240 GB`–`2 TB`) | **Unmetered `100 Mbps`–`1 Gbps`** | `$11.00` to `$20.00/mo` (+ setup fee) | OVH Rescue Mode + `nixos-anywhere` | **Pro:** True dedicated hardware + unmetered bandwidth near US East. **Con:** Setup fee unless waived; static IPv4 gateway setup mandatory. |
| **Nocix / Wholesale Internet** (Dedicated Metal) | Kansas City, MO (central US) | `16 GB` physical RAM (Xeon / Core i5) | `240 GB`–`1 TB` single SSD/HDD | Generous / unmetered `1 Gbps` | `$20.00` to `$25.00/mo` | IPMI/KVM ISO or rescue `nixos-anywhere` | **Pro:** True central-US dedicated hardware at VPS pricing. **Con:** Older single-disk hardware requires automated off-site encrypted backups. |
| **Home Dedicated NixOS Server (Starlink CGNAT)** | Satellite residential CGNAT (`100.64.0.0/10`) | Dedicated local x86/ARM RAM | Local NVMe or SSD storage | Starlink residential data plan | `$0.00/mo` marginal | Custom USB `commonwealth-operator-iso` (`commonwealth-operator-starlink`) | **Pro:** `$0` marginal cost, uncorrelated ASN, physical key custody and outbound-only CGNAT (`outboundOnly = true`, zero port forwarding). **Con:** Occasional 1-day power outages (mitigated by BIOS `Restore on AC Power Loss: Power On` and `Persistent = true` backup timers). |

## 7. Starlink CGNAT home server, power-outage resilience and initial 3-operator topology

Every operator running [operator_daemon.js](../commonwealth/cli/operator_daemon.js) can emit an encrypted cold archive via `cw backup`, encrypted with `scrypt` key derivation and `ChaCha20-Poly1305` authenticated encryption (`0600` `.cwbackup` files). Pairing two public VPS bootstraps in North America and Europe with a dedicated home NixOS server on Starlink CGNAT provides geographic separation, physical key custody and an off-cloud backup vault at `$0/month` marginal cost.

### Why US plus Europe beats two US VPS boxes

Putting **Operator A** on **OVHcloud US** (`VPS-1`, `4 GB` RAM, unmetered `500 Mbps`, `~$4.54` to `$5.35/mo`) and **Operator B** on **Hetzner Europe** (`CX23` or `CAX11`, `4 GB` RAM, `20 TB` transfer) achieves two-continent separation. Both nodes cost **`~$10.50` to `$11.50/month` combined**, with `€1.00/TB` overage on Hetzner Europe. Running two public bootstraps on different continents avoids single-jurisdiction outages and pairs unmetered US bandwidth with Hetzner Europe's `20 TB` EU transfer cap (`10x` to `20x` the US allowance).

The `~95` to `115 ms` transatlantic ping between North America and Hetzner Europe does not slow US members down during normal traffic. `HyperDHT` only introduces peers during initial discovery. Once two US members learn each other's endpoints, `libudx` punches a direct US-to-US UDP stream between them without hairpinning traffic through Europe, while `Hypercore` replication streams asynchronously in the background.

### Starlink CGNAT outbound-only peering and 1-day power-outage recovery

Starlink Residential places IPv4 traffic behind `100.64.0.0/10` carrier-grade NAT (CGNAT), which blocks unsolicited inbound IPv4 `49737/udp` packets. Setting `services.commonwealth-operator.outboundOnly = true` (which runs `operator_daemon.js --outbound-only`) skips binding a public `BootstrapNode`, lists only Operators A and B in `ContactBundle` `bootstrapEndpoints` and dials outbound over `Hyperswarm` (`libudx`) and SSH.

1. **Zero-cloud-credential SSH pull (`backupPull`):** A `systemd.timer` on the home NixOS server connects outbound over SSH to Operators A and B. It invokes `cw backup` on `/var/lib/commonwealth` and pulls encrypted `.cwbackup` snapshots onto local NVMe or SSD storage. Public VPS hosts hold zero backup bucket keys or S3 credentials.
2. **2-of-3 survival during 1-day power cuts:** During an occasional 1-day home power outage, Operators A and B maintain `2-of-3` availability in independent US and European datacenters. Configure the home server BIOS with `Restore on AC Power Loss: Power On` so solid-state NVMe or SSD storage boots unattended when power returns.
3. **Automatic fast-forward and `Persistent = true` catch-up:** As soon as the home server boots, `Hyperswarm` fast-forwards every missed `Hypercore` block from Operators A and B. The `services.commonwealth-operator.backupPull` timer (`Persistent = true`) immediately detects the missed schedule and pulls any missed `.cwbackup` snapshots outbound over SSH.
4. **Second off-site custodian later:** Once an unrelated volunteer co-steward joins under `Test 01`, replicating encrypted `.cwbackup` archives onto that steward's off-site storage removes single-home fire or hardware loss risk.

### Initial 3-operator WAN drill topology (locked in for Issue #1)

The initial three-node WAN drill target (`Operator A` on `OVHcloud US`, `Operator B` on `Hetzner Europe` and `Operator C` on a home dedicated NixOS server behind Starlink CGNAT) is locked in for [Issue #1](https://github.com/a-schaefers/digital-commonwealth/issues/1) execution. It spans three unrelated ASNs, two continents and one physical home server for **`~$10.50` to `$11.50/month` total**. Long-term multi-operator hosting diversity across future community stewards, legal structure and permanent member applications remain open; no exclusive hosting provider, legal structure or permanent member application has been selected:

| Initial drill node | Locked-in host for Issue #1 | Region and ASN class | Role in 3-node test topology | Estimated monthly cost |
|---|---|---|---|---|
| **Operator A** | `OVHcloud US` (`VPS-1`, `4 GB` RAM, `40 GB` NVMe, unmetered `500 Mbps`) | `Vint Hill, VA` or `Hillsboro, OR` (OVH US ASN) | Public IPv4 `HyperDHT` bootstrap #1 and mesh replica (`nixos-anywhere`) | `~$4.54` to `$5.35/mo` |
| **Operator B** | `Hetzner Europe` (`CX23` or `CAX11`, `4 GB` RAM, `40 GB` NVMe, `20 TB` transfer) | European Union (Hetzner ASN) | Public IPv4 `HyperDHT` bootstrap #2 and mesh replica (built-in NixOS ISO or `nixos-anywhere`) | `~€5.49` (`~$6.00/mo`) |
| **Operator C** | `Home Dedicated NixOS Server (Starlink CGNAT)` | Satellite / residential ASN (`outboundOnly = true`) | Outbound `Hyperswarm` replica, physical `2-of-3` steward key custody and `Persistent = true` encrypted `.cwbackup` SSH pull vault (`nixosConfigurations.commonwealth-operator-starlink`) | `$0.00/mo` marginal |

If any VPS provider suspends an account or raises pricing, an operator copies the latest `.cwbackup` snapshot to a fresh `$5` to `$7/month` Linux host. Running `nixos-anywhere` (or [bootstrap-operator.sh](../scripts/bootstrap-operator.sh) in an emergency) restores the node and publishes an updated signed `contact-bundle.json` in under five minutes.

**Declare the whole Linux operator machine once in NixOS, keep plain `systemd` as an escape hatch and anchor encrypted backups on sovereign bare metal.**
