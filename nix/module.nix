{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.commonwealth-operator;
  sshBaseArgs = [
    "-o"
    "BatchMode=yes"
    "-o"
    "ConnectTimeout=15"
    "-o"
    "StrictHostKeyChecking=accept-new"
    "-o"
    "UserKnownHostsFile=${cfg.backupPull.destinationDir}/.known_hosts"
  ]
  ++ lib.optionals (cfg.backupPull.sshIdentityFile != null) [
    "-i"
    (toString cfg.backupPull.sshIdentityFile)
  ];
  sshArgsShell = lib.concatMapStringsSep " " lib.escapeShellArg sshBaseArgs;
  pullTargetScript =
    target:
    let
      opIdEsc = lib.escapeShellArg target.operatorId;
      sshTargetEsc = lib.escapeShellArg target.sshTarget;
      remoteDirDoubleEsc = lib.escapeShellArg (lib.escapeShellArg target.remoteDataDir);
      opIdDoubleEsc = lib.escapeShellArg (lib.escapeShellArg target.operatorId);
    in
    ''
      stamp="$(${pkgs.coreutils}/bin/date -u +%Y%m%dT%H%M%SZ)"
      op_id=${opIdEsc}
      ssh_target=${sshTargetEsc}
      remote_tmp="/tmp/cw-backup-''${stamp}-$$.cwbackup"
      local_out="''${dest_dir}/''${op_id}-''${stamp}.cwbackup"

      if ${pkgs.openssh}/bin/ssh ${sshArgsShell} "$ssh_target" \
        "IFS= read -r pw || [ -n \"\$pw\" ]; [ -n \"\$pw\" ] || exit 1; exec cw backup --source "${remoteDirDoubleEsc}" --out '$remote_tmp' --passphrase \"\$pw\" --operator "${opIdDoubleEsc}"" \
        < "$passphrase_file"; then
        if ${pkgs.openssh}/bin/scp ${sshArgsShell} "''${ssh_target}:''${remote_tmp}" "$local_out"; then
          ${pkgs.coreutils}/bin/chmod 0600 "$local_out"
        else
          ${pkgs.coreutils}/bin/rm -f -- "$local_out"
          echo "SCP pull failed for $op_id ($ssh_target)" >&2
          failures=$((failures + 1))
        fi
      else
        echo "Remote cw backup failed for $op_id ($ssh_target)" >&2
        failures=$((failures + 1))
      fi
      ${pkgs.openssh}/bin/ssh ${sshArgsShell} "$ssh_target" "rm -f -- '$remote_tmp'" >/dev/null 2>&1 || true
    '';
in
{
  options.services.commonwealth-operator = {
    enable = lib.mkEnableOption "Digital Commonwealth raw-UDP HyperDHT and Hypercore operator node";

    package = lib.mkOption {
      type = lib.types.package;
      default = pkgs.commonwealth-operator;
      defaultText = lib.literalExpression "pkgs.commonwealth-operator";
      description = "Package providing the commonwealth-operator and cw executables.";
    };

    operatorId = lib.mkOption {
      type = lib.types.str;
      default = "operator-node";
      description = "Operator identifier recorded in heartbeats and contact bundles.";
    };

    commonwealthId = lib.mkOption {
      type = lib.types.str;
      default = "digital-commonwealth";
      description = "Commonwealth identifier recorded in contact bundles.";
    };

    bindHost = lib.mkOption {
      type = lib.types.str;
      default = "127.0.0.1";
      description = "Concrete numeric IPv4 address for HyperDHT UDP socket binding.";
    };

    advertiseHost = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Public numeric IPv4 address advertised in contact bundles (defaults to bindHost).";
    };

    udpPort = lib.mkOption {
      type = lib.types.port;
      default = 49737;
      description = "UDP port bound by HyperDHT bootstrap.";
    };

    swarmPort = lib.mkOption {
      type = lib.types.port;
      default = 49738;
      description = "Fixed UDP port bound by OperatorMeshNode Hyperswarm on public operator hosts.";
    };

    peerBootstraps = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Numeric ip:port peer bootstrap endpoints.";
    };

    charterPubHex = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "64-character hex Ed25519 charter verifying key.";
    };

    mirrorFeeds = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "64-character hex Hypercore feed keys for blind mirroring.";
    };

    dataDir = lib.mkOption {
      type = lib.types.str;
      default = "/var/lib/commonwealth";
      description = "Persistent state directory for operator identity and Hypercore storage.";
    };

    environmentFile = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      description = "Optional runtime secret/override file (such as /run/agenix/commonwealth-env) kept out of the world-readable Nix store.";
    };

    openFirewall = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Open udpPort and swarmPort on the NixOS host firewall.";
    };

    tuneKernelUdpBuffers = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Raise Linux UDP socket buffers, input backlog and TCP BBR + fq pacing for operator networking.";
    };

    enableZramSwap = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Enable compressed in-RAM zramSwap so 2-4 GB operator hosts have memory headroom during Nix builds and scrypt backups without SSD wear.";
    };

    outboundOnly = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Run as an outbound-only CGNAT peer (for example behind residential or satellite internet) without binding a public HyperDHT bootstrap port.";
    };

    backupPull = {
      enable = lib.mkEnableOption "periodic outbound SSH pull of encrypted cw backup snapshots onto this host";

      targets = lib.mkOption {
        type = lib.types.listOf (
          lib.types.submodule {
            options = {
              operatorId = lib.mkOption {
                type = lib.types.str;
                description = "Identifier of the remote operator node.";
              };
              sshTarget = lib.mkOption {
                type = lib.types.str;
                description = "SSH user@host target, e.g. root@203.0.113.10.";
              };
              remoteDataDir = lib.mkOption {
                type = lib.types.str;
                default = "/var/lib/commonwealth";
                description = "Remote operator data directory to snapshot.";
              };
            };
          }
        );
        default = [ ];
        description = "Remote public operator nodes to pull encrypted cold backups from.";
      };

      destinationDir = lib.mkOption {
        type = lib.types.str;
        default = "/var/lib/commonwealth-backups";
        description = "Local directory for storing pulled encrypted cold backups.";
      };

      passphraseFile = lib.mkOption {
        type = lib.types.nullOr lib.types.path;
        default = null;
        description = "Runtime file containing the backup passphrase (kept outside /nix/store, e.g. /run/agenix/cw-backup-pw).";
      };

      sshIdentityFile = lib.mkOption {
        type = lib.types.nullOr lib.types.path;
        default = null;
        description = "Optional SSH private key path for outbound backup pulls.";
      };

      schedule = lib.mkOption {
        type = lib.types.str;
        default = "daily";
        description = "systemd OnCalendar schedule.";
      };

      persistent = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "Run missed backups immediately after power restoration.";
      };
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = !cfg.outboundOnly || cfg.peerBootstraps != [ ];
        message = "services.commonwealth-operator.peerBootstraps must contain at least one public numeric ip:port when outboundOnly = true.";
      }
      {
        assertion = cfg.outboundOnly || cfg.swarmPort != cfg.udpPort;
        message = "services.commonwealth-operator.swarmPort must differ from udpPort.";
      }
      {
        assertion = !cfg.backupPull.enable || (cfg.backupPull.targets != [ ] && cfg.backupPull.passphraseFile != null);
        message = "services.commonwealth-operator.backupPull requires non-empty targets and passphraseFile.";
      }
    ];

    environment.systemPackages = [ cfg.package ];

    networking.firewall.allowedUDPPorts = lib.mkIf (cfg.openFirewall && !cfg.outboundOnly) [
      cfg.udpPort
      cfg.swarmPort
    ];

    zramSwap.enable = lib.mkIf cfg.enableZramSwap (lib.mkDefault true);

    boot.kernelModules = lib.mkIf cfg.tuneKernelUdpBuffers [ "tcp_bbr" ];

    boot.kernel.sysctl = lib.mkMerge [
      {
        "net.ipv4.ip_nonlocal_bind" = lib.mkDefault 1;
      }
      (lib.mkIf cfg.tuneKernelUdpBuffers {
        "net.core.rmem_max" = lib.mkDefault 16777216;
        "net.core.wmem_max" = lib.mkDefault 16777216;
        "net.core.rmem_default" = lib.mkDefault 1048576;
        "net.core.wmem_default" = lib.mkDefault 1048576;
        "net.core.netdev_max_backlog" = lib.mkDefault 5000;
        "net.core.default_qdisc" = lib.mkDefault "fq";
        "net.ipv4.tcp_congestion_control" = lib.mkDefault "bbr";
      })
    ];

    users.users.commonwealth = {
      isSystemUser = true;
      group = "commonwealth";
      home = cfg.dataDir;
    };
    users.groups.commonwealth = { };

    systemd.services.commonwealth-operator = {
      description = "Digital Commonwealth raw-UDP operator daemon";
      wantedBy = [ "multi-user.target" ];
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];

      environment =
        {
          NODE_ENV = "production";
          CW_OPERATOR_ID = cfg.operatorId;
          CW_COMMONWEALTH_ID = cfg.commonwealthId;
          CW_DATA_DIR = cfg.dataDir;
          CW_BIND_HOST = cfg.bindHost;
          CW_UDP_PORT = toString cfg.udpPort;
        }
        // lib.optionalAttrs cfg.outboundOnly {
          CW_OUTBOUND_ONLY = "1";
        }
        // lib.optionalAttrs (!cfg.outboundOnly) {
          CW_SWARM_PORT = toString cfg.swarmPort;
        }
        // lib.optionalAttrs (cfg.advertiseHost != null) {
          CW_ADVERTISE_HOST = cfg.advertiseHost;
        }
        // lib.optionalAttrs (cfg.peerBootstraps != [ ]) {
          CW_PEER_BOOTSTRAPS = lib.concatStringsSep "," cfg.peerBootstraps;
        }
        // lib.optionalAttrs (cfg.charterPubHex != null) {
          CW_CHARTER_PUB_HEX = cfg.charterPubHex;
        }
        // lib.optionalAttrs (cfg.mirrorFeeds != [ ]) {
          CW_MIRROR_FEEDS = lib.concatStringsSep "," cfg.mirrorFeeds;
        };

      serviceConfig =
        {
          Type = "simple";
          User = "commonwealth";
          Group = "commonwealth";
          StateDirectory = "commonwealth";
          StateDirectoryMode = "0700";
          ExecStart = "${cfg.package}/bin/commonwealth-operator";
          Restart = "on-failure";
          RestartSec = 5;
          TimeoutStopSec = 30;
          NoNewPrivileges = true;
          ProtectSystem = "strict";
          ProtectHome = true;
          PrivateTmp = true;
          PrivateDevices = true;
          LockPersonality = true;
          RestrictSUIDSGID = true;
        }
        // lib.optionalAttrs (cfg.dataDir != "/var/lib/commonwealth") {
          ReadWritePaths = [ cfg.dataDir ];
        }
        // lib.optionalAttrs (cfg.environmentFile != null) {
          EnvironmentFile = cfg.environmentFile;
        };
    };

    systemd.tmpfiles.rules = lib.mkIf cfg.backupPull.enable [
      "d ${cfg.backupPull.destinationDir} 0700 root root -"
    ];

    systemd.services.commonwealth-backup-pull = lib.mkIf cfg.backupPull.enable {
      description = "Outbound SSH pull of encrypted Digital Commonwealth cold backups";
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];
      serviceConfig =
        {
          Type = "oneshot";
          NoNewPrivileges = true;
          PrivateTmp = true;
          PrivateDevices = true;
          LockPersonality = true;
          RestrictSUIDSGID = true;
          ProtectSystem = "strict";
          ReadWritePaths = [ cfg.backupPull.destinationDir ];
        }
        // lib.optionalAttrs (cfg.backupPull.destinationDir == "/var/lib/commonwealth-backups") {
          StateDirectory = "commonwealth-backups";
          StateDirectoryMode = "0700";
        };
      script = ''
        set -euo pipefail
        dest_dir=${lib.escapeShellArg cfg.backupPull.destinationDir}
        passphrase_file=${lib.escapeShellArg (toString cfg.backupPull.passphraseFile)}
        if [ ! -r "$passphrase_file" ]; then
          echo "Passphrase file is not readable: $passphrase_file" >&2
          exit 1
        fi
        ${pkgs.coreutils}/bin/mkdir -p "$dest_dir"
        ${pkgs.coreutils}/bin/chmod 0700 "$dest_dir"
        ${pkgs.coreutils}/bin/touch "$dest_dir/.known_hosts"
        ${pkgs.coreutils}/bin/chmod 0600 "$dest_dir/.known_hosts"
        failures=0
        ${lib.concatMapStringsSep "\n" pullTargetScript cfg.backupPull.targets}
        if [ "$failures" -gt 0 ]; then
          exit 1
        fi
      '';
    };

    systemd.timers.commonwealth-backup-pull = lib.mkIf cfg.backupPull.enable {
      description = "Periodic outbound SSH pull timer for Digital Commonwealth cold backups";
      wantedBy = [ "timers.target" ];
      timerConfig = {
        OnCalendar = cfg.backupPull.schedule;
        Persistent = cfg.backupPull.persistent;
        RandomizedDelaySec = "10m";
      };
    };
  };
}
