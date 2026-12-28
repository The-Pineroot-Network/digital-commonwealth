# Operator deployment guide

Each `commonwealth-operator` node of The Pineroot Network is one raw-UDP HyperDHT and Hyperswarm daemon on a Linux host.
Operators keep Ed25519 keys on local disk.
They pair static-IP public bootstrap hosts on independent networks and jurisdictions with `--outbound-only` private mirrors behind NAT, CGNAT or inbound firewalls, for rendezvous failover and off-site replication.

## Host networking requirements

1. Open `49737/udp` (HyperDHT bootstrap) and `49738/udp` (Hyperswarm blind-mirror socket) on the host firewall and on any cloud provider network firewall. Leave inbound UDP ports closed on `--outbound-only` private mirrors.
2. On public VPS hosts, pass a concrete numeric IPv4 address to `CW_BIND_HOST` or `services.commonwealth-operator.bindHost` instead of `0.0.0.0` or a DNS name. NAT hole-punching then exchanges direct source ports.
3. On Linux 6.2 and later, set `net.core.rmem_max` and `net.core.wmem_max` to `16777216` (16 MiB). Set `net.core.rmem_default` and `net.core.wmem_default` to `1048576` (1 MiB) and `net.core.netdev_max_backlog` to `5000`. The 1 MiB defaults give `libudx` 2 MiB receive and transmit socket buffers, so large `git bundle` syncs run without `SndbufErrors`.
4. Set `net.core.default_qdisc = fq` and `net.ipv4.tcp_congestion_control = bbr`, with `tcp_bbr` loaded through `modules-load.d` or `boot.kernelModules`. BBR raises TCP throughput over high-RTT wide-area links for `.cwbackup` SSH pulls and HTTPS mail webhooks.
5. Operator-only nodes leave `net.ipv4.ip_forward` at `0` because `commonwealth-operator` uses userspace UDP sockets. Hosts enabling `services.commonwealth-vpn-gateway` open `51820/udp` for WireGuard and enable `net.ipv4.ip_forward = 1` automatically.

## Primary path: declarative NixOS

The root [flake.nix](../flake.nix) builds `commonwealth-operator`, `commonwealth-mail-bridge`, `commonwealth-vpn-gateway` and `cw` from [package.nix](../nix/package.nix). It exports the [module.nix](../nix/module.nix), [mail-bridge-module.nix](../nix/mail-bridge-module.nix) and [vpn-gateway-module.nix](../nix/vpn-gateway-module.nix) NixOS modules. [disko.nix](../nix/disko.nix) defines a hybrid BIOS and UEFI GPT layout. The layout pairs an `EF02` BIOS boot partition with a `512M` `EF00` EFI system partition and removable GRUB so one image boots on legacy KVM VPS hosts and UEFI NVMe bare metal.

### Remote kexec install without local Nix

Convert a fresh x86_64 Debian or Ubuntu VPS (2 GB RAM or more, SSH root access) to NixOS:

```bash
bash scripts/kexec-install-operator.sh --host 203.0.113.10 --hostname operator-a
```

The script auto-detects `/dev/vda` versus `/dev/sda`, boots the NixOS `kexec` RAM image, partitions with `disko` and runs `nixos-install` inside remote `tmux` (`/tmp/nixos-install.log`). The installed host caps the journal at `SystemMaxUse = "256M"`, enables `zramSwap` and runs a weekly `nix.gc` with `--delete-older-than 14d`.

### Remote VPS or bare-metal install with nixos-anywhere

A fresh Linux host with 2 GB RAM and SSH root access switches to NixOS in one command. Set your host SSH key, disk device and `bindHost` in an override module, then run `nixos-anywhere` from your workstation:

```bash
nix run github:nix-community/nixos-anywhere -- --flake .#commonwealth-operator root@203.0.113.10
```

`nixos-anywhere` partitions the target disk with `disko`, installs NixOS and starts `commonwealth-operator.service` on first boot.

### Custom bootable NixOS ISO

Operators who install from USB or a VPS control panel can build a bootable installer ISO that bundles `commonwealth-operator` and `cw`:

```bash
nix build .#nixosConfigurations.commonwealth-operator-iso.config.system.build.isoImage
```

Write the resulting ISO from `./result/iso/` to a USB drive or attach it in your host control panel.

### Build updates on your workstation

Evaluate and build new system closures on your local workstation, then push only the binary store paths to the target node over SSH:

```bash
nixos-rebuild switch --target-host root@203.0.113.10 --flake .#commonwealth-operator
```

The node runs no `npm` and compiles no native addons. An operator node uses about 200 MB of RAM at steady state.

### Adding the module to an existing NixOS host

Import `nixosModules.commonwealth-operator` into an existing NixOS host or private mirror flake. Keep runtime overrides and shared secrets out of the world-readable `/nix/store` by using the `0700` auto-generated keypair in `/var/lib/commonwealth` or passing `environmentFile`:

```nix
{
  imports = [ commonwealth.nixosModules.commonwealth-operator ];

  services.commonwealth-operator = {
    enable = true;
    operatorId = "operator-b";
    bindHost = "203.0.113.10";
    udpPort = 49737;
    swarmPort = 49738;
    peerBootstraps = [ "198.51.100.12:49737" ];
    environmentFile = "/run/agenix/commonwealth-env";
  };
}
```

### Outbound-only firewalled and CGNAT mirrors

`--outbound-only` (`outboundOnly = true`) mirrors dial out to public bootstrap peers, so a mirror behind NAT, CGNAT or a strict inbound firewall needs no port forwarding or static IP address.
Import `nixosModules.commonwealth-operator` with `outboundOnly = true` (or deploy `nixosConfigurations.commonwealth-operator-outbound` from [flake.nix](../flake.nix)) to keep inbound UDP ports closed and omit the mirror IP from `contact-bundle.json`.
List multiple independent public bootstrap endpoints in `peerBootstraps` and `backupPull.targets`:

```nix
{
  imports = [ commonwealth.nixosModules.commonwealth-operator ];

  services.commonwealth-operator = {
    enable = true;
    operatorId = "operator-c";
    outboundOnly = true;
    openFirewall = false;
    peerBootstraps = [ "198.51.100.10:49737" "203.0.113.20:49737" ];
    backupPull = {
      enable = true;
      persistent = true;
      passphraseFile = "/run/agenix/cw-backup-pw";
      targets = [
        { name = "operator-a"; host = "root@198.51.100.10"; }
        { name = "operator-b"; host = "root@203.0.113.20"; }
      ];
    };
  };
}
```

On bare-metal mirrors, set the firmware's "Restore on AC Power Loss" option to "Power On" and use NVMe or SSD storage so the host restarts unattended.
When a mirror comes back online, Hyperswarm fast-forwards the mirror's missed Hypercore blocks and `git bundle` feeds. The `Persistent = true` `systemd.timer` then pulls the missed encrypted `.cwbackup` snapshots over SSH.

### Mail bridge and authenticated outbound relay

Import `nixosModules.commonwealth-mail-bridge` ([mail-bridge-module.nix](../nix/mail-bridge-module.nix)) to run `commonwealth-mail-bridge`. Setting `services.commonwealth-mail-bridge.enableOutboundRelay = true` exposes `POST /v1/outbound` (`outboundPath` and `outboundRateLimitPerHour`, default 20 per hour) behind Caddy ACME TLS when `tlsHostname` is set, verifying Ed25519 member signatures against `CharterLedger` in RAM.

```nix
{
  imports = [ commonwealth.nixosModules.commonwealth-mail-bridge ];

  services.commonwealth-mail-bridge = {
    enable = true;
    bootstrapEndpoints = [ "198.51.100.10:49737" ];
    charterFeedKeyHex = "0000000000000000000000000000000000000000000000000000000000000000";
    enableOutboundRelay = true;
    tlsHostname = "mail.example.net";
    environmentFile = "/run/agenix/commonwealth-mail-bridge.env";
  };
}
```

### WireGuard VPN exit gateway

Import `nixosModules.commonwealth-vpn-gateway` ([vpn-gateway-module.nix](../nix/vpn-gateway-module.nix)) or deploy `nixosConfigurations.commonwealth-vpn-gateway` from [flake.nix](../flake.nix). The module configures kernel WireGuard (`interfaceName`, default `wg0`, on `listenPort`, default `51820`), NAT masquerading, a local Unbound recursive resolver bound strictly to the gateway tunnel IP (`enableLocalDns`, default `true`), outbound SMTP port drops (`blockOutboundSmtp`, default `true`, dropping forwarded TCP `25`, `465` and `587`), host-service isolation (`isolateHostServices`, default `true`, blocking tunnel clients from SSH, metrics and loopback services), per-member device limits (`maxDevicesPerMember`, default 5) and optional Caddy ACME TLS for `/v1/*` and `/healthz` (`tlsHostname`).

`commonwealth-vpn-gateway.service` runs as unprivileged user `commonwealth-vpn` with `AmbientCapabilities = [ "CAP_NET_ADMIN" ]` and `CapabilityBoundingSet = [ "CAP_NET_ADMIN" ]`. `/etc/wireguard/<iface>.key` stays `0700` root-only and unreadable by the Node.js daemon.

```nix
{
  imports = [ commonwealth.nixosModules.commonwealth-vpn-gateway ];

  services.commonwealth-vpn-gateway = {
    enable = true;
    bootstrapEndpoints = [ "198.51.100.10:49737" ];
    charterFeedKeyHex = "0000000000000000000000000000000000000000000000000000000000000000";
    interfaceName = "wg0";
    listenPort = 51820;
    externalInterface = "ens3";
    externalInterface6 = "ens4"; # optional when IPv6 uses a second uplink NIC
    publicEndpointHost = "198.51.100.10";
    subnetCidr = "10.66.0.0/24";
    ipv6SubnetCidr = "fd70:696e:6572:66::/64";
    ipv6GatewayAddress = "fd70:696e:6572:66::1/64";
    enableLocalDns = true;
    blockOutboundSmtp = true;
    isolateHostServices = true;
    maxDevicesPerMember = 5;
    tlsHostname = "vpn.example.net";
  };
}
```

## Encrypted off-site backup pull

A `systemd.timer` on an off-site vault or workstation runs `cw backup` on each operator node over SSH and copies back the scrypt and ChaCha20-Poly1305 encrypted `.cwbackup` archive:

```bash
ssh root@203.0.113.10 "cw backup --source /var/lib/commonwealth --out /tmp/operator-b.cwbackup --operator operator-b --passphrase \"\$CW_BACKUP_PW\""
scp root@203.0.113.10:/tmp/operator-b.cwbackup ~/backups/operator-b.cwbackup
ssh root@203.0.113.10 "rm -f /tmp/operator-b.cwbackup"
```

Verify each pulled archive with `cw restore` into a scratch directory before rotating old snapshots.

## Non-NixOS systemd fallback

Operators and stewards on Arch Linux, Debian, Fedora, Ubuntu or Raspberry Pi OS install the daemon with [bootstrap-operator.sh](../scripts/bootstrap-operator.sh) or [operator-cloud-init.yaml](cloud-init/operator-cloud-init.yaml).

```bash
sudo CW_OPERATOR_ID=operator-b CW_BIND_HOST=203.0.113.10 CW_UDP_PORT=49737 CW_SWARM_PORT=49738 bash scripts/bootstrap-operator.sh
```

`bootstrap-operator.sh` runs these steps:

1. Creates the system user `commonwealth`.
2. Installs locked production npm dependencies under `/opt/digital-commonwealth`.
3. Writes `/etc/commonwealth/operator.env` (`0600`).
4. Installs [90-commonwealth-modules.conf](sysctl/90-commonwealth-modules.conf) to `/etc/modules-load.d/90-commonwealth-modules.conf`, which loads `tcp_bbr` ahead of `systemd-sysctl`.
5. Installs [90-commonwealth-udp.conf](sysctl/90-commonwealth-udp.conf) to `/etc/sysctl.d/90-commonwealth-udp.conf` and applies its UDP and TCP BBR sysctls.
6. Enables [commonwealth-operator.service](systemd/commonwealth-operator.service).

On multi-interface Arch Linux or Debian hosts where secondary NICs remain unconfigured, `systemd-networkd-wait-online` blocks boot for 120 seconds by default. Add `/etc/systemd/system/systemd-networkd-wait-online.service.d/any.conf` with `ExecStart=` followed by `ExecStart=/usr/lib/systemd/systemd-networkd-wait-online --any` so `After=network-online.target` starts `commonwealth-operator` in seconds.

`systemd-journald` caps logs at 10 percent of disk space, 4 GB at most. Compact virtual machines can set `SystemMaxUse=256M` in `/etc/systemd/journald.conf`. On memory-constrained Arch or Debian hosts, enable compressed in-RAM swap with `zram-generator` so builds and scrypt backups have memory headroom without disk wear.

## Inspecting the signed contact bundle

On first start, the daemon generates an Ed25519 keypair in `/var/lib/commonwealth/operator-identity.json` (`0600`) and writes a signed bundle to `/var/lib/commonwealth/contact-bundle.json` (`0644`).
Stewards initialize governance with `cw init-stewards` (1-of-1 by default) or fork Pineroot with `--fork-from`, then verify the bundle before sharing endpoints with members:

```bash
cw contact-verify --bundle /var/lib/commonwealth/contact-bundle.json
```

**Deep roots. Your keys.**
