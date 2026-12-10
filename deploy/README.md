# Operator deployment guide

**The Pineroot Network** (`pineroot.net`) runs `commonwealth-operator` nodes directly on Linux hosts using the raw-UDP `HyperDHT` and `Hyperswarm` daemon without containers or cloud vendor bindings.
Operators keep all `Ed25519` keys on local disk and bind a concrete numeric IPv4 interface on `49737/udp` and `49738/udp` so NAT hole-punching exchanges direct source ports.
Launch practically on two machines (`~$5/month`: one public `$5` VPS plus one `$0` home server with `--outbound-only`).
As Pineroot grows, add a second `$5` VPS in another region (`~$10/month`: `OVHcloud US` + `UpCloud Europe` + home server) for live failover and lower cross-region latency.

## Host networking requirements

1. Open `49737/udp` and `49738/udp` (`49737` `HyperDHT` bootstrap plus `49738` `Hyperswarm` blind-mirror socket) on both the host firewall and any external provider control-panel firewall (UpCloud, OVH or Hetzner Firewall tab); leave inbound UDP ports closed on `--outbound-only` home servers.
2. Pass a concrete numeric IPv4 address to `CW_BIND_HOST` or `services.commonwealth-operator.bindHost` on public VPS hosts instead of `0.0.0.0` or a DNS name.
3. Set `net.core.rmem_max` and `net.core.wmem_max` to `16777216` (`16 MiB`), `net.core.rmem_default` and `net.core.wmem_default` to `1048576` (`1 MiB`) and `net.core.netdev_max_backlog` to `5000` on Linux `6.2+` hosts. Those `1 MiB` defaults give `libudx` symmetrical `2 MiB` receive and transmit socket buffers without `SndbufErrors` during large `git bundle` syncs. Set `net.core.default_qdisc = fq` and `net.ipv4.tcp_congestion_control = bbr` (with `tcp_bbr` loaded via `modules-load.d` or `boot.kernelModules`) to raise high-RTT and satellite TCP throughput for `.cwbackup` SSH pulls and HTTPS mail webhooks. Leave `net.ipv4.ip_forward` at `0` because `commonwealth-operator` uses userspace UDP sockets rather than Layer-3 `tun` packet forwarding.

## Primary path: declarative NixOS

The root [flake.nix](../flake.nix) packages `commonwealth-operator` and `cw` via [package.nix](../nix/package.nix), exports the hardened [module.nix](../nix/module.nix) service and defines a hybrid BIOS and UEFI GPT layout in [disko.nix](../nix/disko.nix). The layout pairs an `EF02` BIOS boot partition with a `512M` `EF00` EFI system partition and removable GRUB so one image boots on legacy KVM VPS hosts and UEFI NVMe bare metal.

### Remote kexec install without local Nix

Convert any fresh `x86_64` Debian or Ubuntu VPS (`>= 2 GB` RAM, SSH root access) to declarative NixOS without installing `nix` locally:

```bash
bash scripts/kexec-install-operator.sh --host 203.0.113.10 --hostname pineroot-us1
```

The script auto-detects `/dev/vda` versus `/dev/sda`, boots the NixOS `kexec` RAM image, partitions with `disko` and runs `nixos-install` inside remote `tmux` (`/tmp/nixos-install.log`).

### Remote VPS or bare-metal install with nixos-anywhere

Any fresh Linux host with `>= 2 GB` RAM and SSH root access can switch to NixOS in one command without uploading a custom ISO. Set your host SSH key, disk device and `bindHost` in an override module, then run `nixos-anywhere` from your workstation:

```bash
nix run github:nix-community/nixos-anywhere -- --flake .#commonwealth-operator root@203.0.113.10
```

`nixos-anywhere` partitions the target disk with `disko`, installs NixOS and starts `commonwealth-operator.service` on first boot.

### Custom bootable NixOS ISO

Operators provisioning bare-metal machines via USB or VPS control panels on Hetzner, Vultr, Linode, BuyVM or Netcup can build a bootable installer ISO that bundles `commonwealth-operator` and `cw`:

```bash
nix build .#nixosConfigurations.commonwealth-operator-iso.config.system.build.isoImage
```

Write the resulting ISO from `./result/iso/` to a USB drive or attach it in your host control panel.

### Zero-remote-compile updates

Evaluate and build new system closures on your local workstation, then push only the binary store paths to the target node over SSH:

```bash
nixos-rebuild switch --target-host root@203.0.113.10 --flake .#commonwealth-operator
```

Remote VPS nodes never run `npm` or compile native addons. Steady-state operator memory stays near `~200 MB` RAM.

### Adding the module to an existing NixOS host

Import `nixosModules.commonwealth-operator` into an existing NixOS workstation or home server flake. Keep runtime overrides and shared secrets out of the world-readable `/nix/store` by using the `0700` auto-generated keypair in `/var/lib/commonwealth` or passing `environmentFile`:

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

### Outbound-only home internet and CGNAT servers

Home internet and CGNAT connections (cable, fiber, cellular or satellite) need zero router port forwarding or static IP because `--outbound-only` (`outboundOnly = true`) dials outbound to the VPS like Tailscale.
Import `nixosModules.commonwealth-operator` with `outboundOnly = true` (or deploy `nixosConfigurations.commonwealth-operator-starlink` from [flake.nix](../flake.nix) for outbound-only home servers) to leave inbound UDP ports closed and omit the home IP from `contact-bundle.json`.
Start with one public VPS in `peerBootstraps` and `backupPull.targets` on day one, then append a second region (`OVHcloud US` plus `UpCloud Europe`) as Pineroot grows:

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

Enable `Restore on AC Power Loss: Power On` in the home server BIOS and use NVMe or SSD storage for unattended recovery after occasional 1-day power outages.
Because `--outbound-only` leaves the home server out of `contact-bundle.json`, home ISP IP shifts or power outages never break member connections.
Once power returns, `Hyperswarm` fast-forwards missed `Hypercore` blocks and `git bundle` feeds. The `Persistent = true` `systemd.timer` immediately pulls missed encrypted `.cwbackup` snapshots over SSH.
That gives full data survival for a 5-minute rebuild onto any fresh `$5` VPS, while a second regional VPS adds zero-downtime live rendezvous failover and lower cross-region latency.

## Encrypted home-workstation backup pull

Run `cw backup` from a home NixOS workstation over SSH on a `systemd.timer` to pull `scrypt` and `ChaCha20-Poly1305` snapshots from remote operator nodes:

```bash
ssh root@203.0.113.10 "cw backup --source /var/lib/commonwealth --out /tmp/operator-b.cwbackup --operator operator-b --passphrase \"\$CW_BACKUP_PW\""
scp root@203.0.113.10:/tmp/operator-b.cwbackup ~/backups/operator-b.cwbackup
ssh root@203.0.113.10 "rm -f /tmp/operator-b.cwbackup"
```

Verify each pulled archive with `cw restore` into a scratch directory before rotating old snapshots.

## Non-NixOS systemd fallback

Operators and stewards running Arch Linux, Debian, Ubuntu or Raspberry Pi OS can install the daemon directly without containers using [bootstrap-operator.sh](../scripts/bootstrap-operator.sh) or [operator-cloud-init.yaml](cloud-init/operator-cloud-init.yaml).

```bash
sudo CW_OPERATOR_ID=operator-b CW_BIND_HOST=203.0.113.10 bash scripts/bootstrap-operator.sh
```

The script creates system user `commonwealth`, installs locked production npm dependencies under `/opt/digital-commonwealth` and writes `/etc/commonwealth/operator.env` (`0600`). It installs [90-commonwealth-modules.conf](sysctl/90-commonwealth-modules.conf) to `/etc/modules-load.d/90-commonwealth-modules.conf` (loading `tcp_bbr` ahead of `systemd-sysctl`), installs [90-commonwealth-udp.conf](sysctl/90-commonwealth-udp.conf) to `/etc/sysctl.d/90-commonwealth-udp.conf` and applies those UDP and TCP BBR sysctls before enabling [commonwealth-operator.service](systemd/commonwealth-operator.service).

On bare-metal Arch Linux or Debian hosts that have an unplugged Ethernet port alongside active Wi-Fi or WAN, `systemd-networkd-wait-online` blocks boot for 120 seconds by default. Add `/etc/systemd/system/systemd-networkd-wait-online.service.d/any.conf` with `ExecStart=` followed by `ExecStart=/usr/lib/systemd/systemd-networkd-wait-online --any` so `After=network-online.target` starts `commonwealth-operator` in seconds.

`systemd-journald` caps logs automatically at `10%` of disk space (`4 GB` max). Small `20-40 GB` hosts can set `SystemMaxUse=256M` in `/etc/systemd/journald.conf`, while NixOS hosts created with [kexec-install-operator.sh](../scripts/kexec-install-operator.sh) enable that `256M` cap and weekly `nix.gc` (`--delete-older-than 14d`). On `2-4 GB` hosts, enable compressed in-RAM swap (`zram-generator` on Arch or Debian, enabled automatically via `zramSwap` on NixOS) so builds and `scrypt` backups have memory headroom without disk wear.

## Inspecting the signed contact bundle

On first start, the daemon generates an `Ed25519` keypair in `/var/lib/commonwealth/operator-identity.json` (`0600`) and writes a signed bundle to `/var/lib/commonwealth/contact-bundle.json` (`0644`).
Stewards initialize governance with `cw init-stewards` (`1-of-1` default) or fork Pineroot with `--fork-from`, then verify the bundle before sharing endpoints with members:

```bash
cw contact-verify --bundle /var/lib/commonwealth/contact-bundle.json
```

**Declarative raw-UDP operator nodes built from one Nix flake with zero container overhead.**
