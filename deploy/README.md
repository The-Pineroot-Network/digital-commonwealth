# Operator deployment guide

Digital Commonwealth operator nodes run the raw-UDP `HyperDHT` and `Hyperswarm` daemon on Linux hosts without containers or cloud vendor bindings. Operators keep all `Ed25519` keys on local disk and bind a concrete numeric IPv4 interface on `49737/udp` so NAT hole-punching exchanges direct source ports.

## Gate 0 host networking rules

1. Open `49737/udp` in your host firewall and router port-forwarding rules.
2. Pass a concrete numeric IPv4 address to `CW_BIND_HOST` or `services.commonwealth-operator.bindHost` instead of `0.0.0.0` or a DNS name.
3. Raise `net.core.rmem_max` and `net.core.wmem_max` to `7500000` bytes on Linux hosts that forward peer UDP traffic.

## Primary path: declarative NixOS

The root [flake.nix](../flake.nix) packages `commonwealth-operator` and `cw` via [package.nix](../nix/package.nix), exports the hardened [module.nix](../nix/module.nix) service and defines a hybrid BIOS and UEFI GPT layout in [disko.nix](../nix/disko.nix). The layout uses an `EF02` BIOS boot partition alongside a `512M` `EF00` EFI system partition with removable GRUB installation so one configuration boots on legacy KVM VPS hosts and UEFI NVMe bare metal.

### Remote VPS or bare-metal install with nixos-anywhere

Any fresh Linux host with `>= 2 GB` RAM and SSH root access can switch to NixOS in one command without uploading a custom ISO. Set your host SSH key, disk device and `bindHost` in an override module, then run `nixos-anywhere` from your workstation:

```bash
nix run github:nix-community/nixos-anywhere -- \
  --flake .#commonwealth-operator \
  root@203.0.113.10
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
nixos-rebuild switch \
  --target-host root@203.0.113.10 \
  --flake .#commonwealth-operator
```

Remote VPS nodes never run `npm` or compile native addons, keeping steady-state operator memory near `~200 MB` RAM.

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
    peerBootstraps = [ "198.51.100.12:49737" ];
    environmentFile = "/run/agenix/commonwealth-env";
  };
}
```

### Outbound-only CGNAT and Starlink home servers

A dedicated home server behind Starlink `100.64.0.0/10` CGNAT or residential NAT cannot accept unsolicited inbound `49737/udp` packets. Import `nixosModules.commonwealth-operator` with `outboundOnly = true` (or deploy `nixosConfigurations.commonwealth-operator-starlink` from [flake.nix](../flake.nix)) to skip binding a public `BootstrapNode`, keep inbound UDP ports closed and dial outbound over `Hyperswarm` and SSH:

```nix
{
  imports = [ commonwealth.nixosModules.commonwealth-operator ];

  services.commonwealth-operator = {
    enable = true;
    operatorId = "operator-c";
    outboundOnly = true;
    openFirewall = false;
    peerBootstraps = [
      "198.51.100.10:49737"
      "203.0.113.20:49737"
    ];
    backupPull = {
      enable = true;
      persistent = true;
      passphraseFile = "/run/agenix/cw-backup-pw";
      targets = [
        {
          name = "operator-a";
          host = "root@198.51.100.10";
        }
        {
          name = "operator-b";
          host = "root@203.0.113.20";
        }
      ];
    };
  };
}
```

Enable `Restore on AC Power Loss: Power On` in the home server BIOS and use NVMe or SSD storage for unattended recovery after occasional 1-day power outages. Once power returns, `Hyperswarm` fast-forwards missed `Hypercore` blocks from public bootstraps and the `Persistent = true` `systemd.timer` immediately pulls missed encrypted `.cwbackup` snapshots over SSH.

## Encrypted home-workstation backup pull

Run `cw backup` from a home NixOS workstation over SSH on a `systemd.timer` to pull `scrypt` and `ChaCha20-Poly1305` snapshots from remote operator nodes:

```bash
ssh root@203.0.113.10 \
  "cw backup --source /var/lib/commonwealth --out /tmp/operator-b.cwbackup --operator operator-b --passphrase \"\$CW_BACKUP_PW\""
scp root@203.0.113.10:/tmp/operator-b.cwbackup ~/backups/operator-b.cwbackup
ssh root@203.0.113.10 "rm -f /tmp/operator-b.cwbackup"
```

Verify each pulled archive with `cw restore` into a scratch directory before rotating old snapshots.

## Non-NixOS systemd fallback

Co-stewards running Debian, Ubuntu or Raspberry Pi OS can install the daemon directly without containers using [bootstrap-operator.sh](../scripts/bootstrap-operator.sh) or [operator-cloud-init.yaml](cloud-init/operator-cloud-init.yaml).

```bash
sudo CW_OPERATOR_ID=operator-b CW_BIND_HOST=203.0.113.10 bash scripts/bootstrap-operator.sh
```

The script creates system user `commonwealth`, installs locked production npm dependencies under `/opt/digital-commonwealth`, writes `/etc/commonwealth/operator.env` (`0600`) and enables [commonwealth-operator.service](systemd/commonwealth-operator.service).

## Inspecting the signed contact bundle

On first start, the daemon generates an `Ed25519` keypair in `/var/lib/commonwealth/operator-identity.json` (`0600`) and writes a signed bundle to `/var/lib/commonwealth/contact-bundle.json` (`0644`). Verify the bundle before sharing endpoints with members:

```bash
cw contact-verify --bundle /var/lib/commonwealth/contact-bundle.json
```

**Declarative raw-UDP operator nodes built from one Nix flake with zero container overhead.**
