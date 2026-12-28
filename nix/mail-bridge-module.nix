{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.commonwealth-mail-bridge;
in
{
  options.services.commonwealth-mail-bridge = {
    enable = lib.mkEnableOption "The Pineroot Network zero-plaintext inbound mail webhook bridge";

    package = lib.mkOption {
      type = lib.types.package;
      default = pkgs.commonwealth-operator;
      defaultText = lib.literalExpression "pkgs.commonwealth-operator";
      description = "Package providing the commonwealth-mail-bridge executable.";
    };

    domain = lib.mkOption {
      type = lib.types.str;
      default = "pineroot.net";
      description = "Mail domain handled by the inbound Resend webhook bridge.";
    };

    bootstrapEndpoints = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Numeric ip:port HyperDHT bootstrap endpoints.";
    };

    charterPubHex = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional expected 64-character hex charter root Ed25519 public key.";
    };

    charterFeedKeyHex = lib.mkOption {
      type = lib.types.str;
      description = "64-character hex charter Hypercore feed key used to resolve active members.";
    };

    webhookBindHost = lib.mkOption {
      type = lib.types.str;
      default = "127.0.0.1";
      description = "Local HTTP host bound by the webhook listener.";
    };

    webhookPort = lib.mkOption {
      type = lib.types.port;
      default = 49741;
      description = "Local HTTP port bound by the webhook listener.";
    };

    webhookPath = lib.mkOption {
      type = lib.types.str;
      default = "/webhooks/resend";
      description = "HTTP POST path accepting Svix-signed Resend inbound webhooks.";
    };

    enableOutboundRelay = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Enable authenticated outbound mail relay for active charter members.";
    };

    outboundPath = lib.mkOption {
      type = lib.types.str;
      default = "/v1/outbound";
      description = "HTTP POST path accepting Ed25519-signed outbound mail relay requests.";
    };

    outboundRateLimitPerHour = lib.mkOption {
      type = lib.types.ints.positive;
      default = 20;
      description = "Maximum authenticated outbound messages relayed per member within a 1-hour sliding window.";
    };

    swarmHost = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional public IP address passed to OperatorMeshNode swarmHost.";
    };

    swarmPort = lib.mkOption {
      type = lib.types.port;
      default = 49739;
      description = "Fixed UDP port bound by OperatorMeshNode Hyperswarm (0 uses ephemeral port).";
    };

    dataDir = lib.mkOption {
      type = lib.types.str;
      default = "/var/lib/commonwealth-mail-bridge";
      description = "Persistent state directory for bridge identity, charter cache and Hypercore storage.";
    };

    environmentFile = lib.mkOption {
      type = lib.types.either lib.types.str lib.types.path;
      description = "Runtime secret file path (such as /etc/commonwealth-mail-bridge.env) kept out of /nix/store.";
    };

    openFirewall = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Open swarmPort UDP and (when tlsHostname is set) TCP 80/443 on the NixOS firewall.";
    };

    tlsHostname = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional public hostname enabling Caddy ACME TLS reverse proxy for the webhook endpoint.";
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = cfg.bootstrapEndpoints != [ ];
        message = "services.commonwealth-mail-bridge.bootstrapEndpoints must contain at least one numeric ip:port endpoint.";
      }
      {
        assertion = builtins.match "[0-9a-fA-F]{64}" cfg.charterFeedKeyHex != null;
        message = "services.commonwealth-mail-bridge.charterFeedKeyHex must be a 64-character hex string.";
      }
      {
        assertion = cfg.charterPubHex == null || builtins.match "[0-9a-fA-F]{64}" cfg.charterPubHex != null;
        message = "services.commonwealth-mail-bridge.charterPubHex must be a 64-character hex string when set.";
      }
      {
        assertion = lib.hasPrefix "/" cfg.outboundPath;
        message = "services.commonwealth-mail-bridge.outboundPath must start with \"/\".";
      }
    ];

    environment.systemPackages = [ cfg.package ];

    networking.firewall.allowedUDPPorts = lib.mkIf (cfg.openFirewall && cfg.swarmPort > 0) [
      cfg.swarmPort
    ];

    networking.firewall.allowedTCPPorts = lib.mkIf (cfg.openFirewall && cfg.tlsHostname != null) [
      80
      443
    ];

    users.users.commonwealth-mail = {
      isSystemUser = true;
      group = "commonwealth-mail";
      home = cfg.dataDir;
    };
    users.groups.commonwealth-mail = { };

    systemd.services.commonwealth-mail-bridge = {
      description = "The Pineroot Network zero-plaintext inbound mail webhook bridge";
      wantedBy = [ "multi-user.target" ];
      after =
        [ "network-online.target" ]
        ++ lib.optional (config.services.commonwealth-operator.enable or false) "commonwealth-operator.service";
      wants = [ "network-online.target" ];
      partOf = lib.optional (config.services.commonwealth-operator.enable or false) "commonwealth-operator.service";

      environment =
        {
          NODE_ENV = "production";
          CW_MAIL_BRIDGE_DATA_DIR = cfg.dataDir;
          CW_MAIL_DOMAIN = cfg.domain;
          CW_BOOTSTRAP = lib.concatStringsSep "," cfg.bootstrapEndpoints;
          CW_CHARTER_FEED_KEY = cfg.charterFeedKeyHex;
          CW_WEBHOOK_BIND_HOST = cfg.webhookBindHost;
          CW_WEBHOOK_PORT = toString cfg.webhookPort;
          CW_WEBHOOK_PATH = cfg.webhookPath;
          CW_ENABLE_OUTBOUND_RELAY = lib.boolToString cfg.enableOutboundRelay;
          CW_OUTBOUND_PATH = cfg.outboundPath;
          CW_OUTBOUND_RATE_LIMIT_PER_HOUR = toString cfg.outboundRateLimitPerHour;
          CW_SWARM_PORT = toString cfg.swarmPort;
        }
        // lib.optionalAttrs (cfg.charterPubHex != null) {
          CW_CHARTER_PUB_HEX = cfg.charterPubHex;
        }
        // lib.optionalAttrs (cfg.swarmHost != null) {
          CW_SWARM_HOST = cfg.swarmHost;
        };

      serviceConfig =
        {
          Type = "simple";
          User = "commonwealth-mail";
          Group = "commonwealth-mail";
          StateDirectory = "commonwealth-mail-bridge";
          StateDirectoryMode = "0700";
          EnvironmentFile = toString cfg.environmentFile;
          ExecStart = "${cfg.package}/bin/commonwealth-mail-bridge";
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
        // lib.optionalAttrs (cfg.dataDir != "/var/lib/commonwealth-mail-bridge") {
          ReadWritePaths = [ cfg.dataDir ];
        };
    };

    services.caddy = lib.mkIf (cfg.tlsHostname != null) {
      enable = true;
      virtualHosts.${cfg.tlsHostname}.extraConfig =
        ''
          handle ${cfg.webhookPath} {
            reverse_proxy ${cfg.webhookBindHost}:${toString cfg.webhookPort}
          }
        ''
        + lib.optionalString cfg.enableOutboundRelay ''
          handle ${cfg.outboundPath} {
            reverse_proxy ${cfg.webhookBindHost}:${toString cfg.webhookPort}
          }
        ''
        + ''
          handle /healthz {
            reverse_proxy ${cfg.webhookBindHost}:${toString cfg.webhookPort}
          }
          handle {
            respond "Not found" 404
          }
        '';
    };
  };
}
