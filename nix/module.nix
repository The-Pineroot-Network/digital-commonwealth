{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.commonwealth-operator;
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
      description = "UDP port bound by HyperDHT and Hyperswarm.";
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
      description = "Open udpPort on the NixOS host firewall.";
    };

    tuneKernelUdpBuffers = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Raise net.core.rmem_max and net.core.wmem_max to 7500000 bytes for UDP hole-punching.";
    };
  };

  config = lib.mkIf cfg.enable {
    networking.firewall.allowedUDPPorts = lib.mkIf cfg.openFirewall [ cfg.udpPort ];

    boot.kernel.sysctl = lib.mkIf cfg.tuneKernelUdpBuffers {
      "net.core.rmem_max" = lib.mkDefault 7500000;
      "net.core.wmem_max" = lib.mkDefault 7500000;
    };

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
  };
}
