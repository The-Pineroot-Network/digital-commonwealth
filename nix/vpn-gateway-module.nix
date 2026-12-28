{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.commonwealth-vpn-gateway;
  iface = lib.escapeShellArg cfg.interfaceName;
  dnsIp = lib.escapeShellArg cfg.gatewayDnsIp;
  hasIpv6 = cfg.ipv6SubnetCidr != null;
  useNetworkd = config.networking.useNetworkd;
  wgUnit = if useNetworkd then "systemd-networkd.service" else "wireguard-${cfg.interfaceName}.service";
  keyFile = "/etc/wireguard/${cfg.interfaceName}.key";
  keyFileArg = lib.escapeShellArg keyFile;
  ext6Raw = if cfg.externalInterface6 != null then cfg.externalInterface6 else cfg.externalInterface;
  ext6 = lib.escapeShellArg ext6Raw;
  separateIpv6Ext = hasIpv6 && ext6Raw != cfg.externalInterface;
  ipv6SubnetArg = lib.escapeShellArg (if cfg.ipv6SubnetCidr != null then cfg.ipv6SubnetCidr else "");

  cleanupRules =
    lib.optionalString (cfg.blockOutboundSmtp || cfg.isolateHostServices || separateIpv6Ext) (
      ''
        while iptables -D INPUT -i ${iface} -j pineroot-vpn-in 2>/dev/null; do :; done
        iptables -F pineroot-vpn-in 2>/dev/null || true
        iptables -X pineroot-vpn-in 2>/dev/null || true
        while iptables -D FORWARD -i ${iface} -j pineroot-vpn-fwd 2>/dev/null; do :; done
        iptables -F pineroot-vpn-fwd 2>/dev/null || true
        iptables -X pineroot-vpn-fwd 2>/dev/null || true
      ''
      + lib.optionalString hasIpv6 ''
        while ip6tables -D INPUT -i ${iface} -j pineroot-vpn-in 2>/dev/null; do :; done
        ip6tables -F pineroot-vpn-in 2>/dev/null || true
        ip6tables -X pineroot-vpn-in 2>/dev/null || true
        while ip6tables -D FORWARD -i ${iface} -j pineroot-vpn-fwd 2>/dev/null; do :; done
        ip6tables -F pineroot-vpn-fwd 2>/dev/null || true
        ip6tables -X pineroot-vpn-fwd 2>/dev/null || true
      ''
      + lib.optionalString separateIpv6Ext ''
        while ip6tables -D FORWARD -i ${iface} -o ${ext6} -j ACCEPT 2>/dev/null; do :; done
        while ip6tables -D FORWARD -i ${ext6} -o ${iface} -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null; do :; done
        while ip6tables -t nat -D POSTROUTING -s ${ipv6SubnetArg} -o ${ext6} -j MASQUERADE 2>/dev/null; do :; done
      ''
    );

  nat6Rules = lib.optionalString separateIpv6Ext ''
    ip6tables -A FORWARD -i ${iface} -o ${ext6} -j ACCEPT
    ip6tables -A FORWARD -i ${ext6} -o ${iface} -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
    ip6tables -t nat -A POSTROUTING -s ${ipv6SubnetArg} -o ${ext6} -j MASQUERADE
  '';

  smtpFwdRules = lib.optionalString cfg.blockOutboundSmtp (
    ''
      iptables -N pineroot-vpn-fwd
      iptables -A pineroot-vpn-fwd -p tcp --dport 25 -j DROP
      iptables -A pineroot-vpn-fwd -p tcp --dport 465 -j DROP
      iptables -A pineroot-vpn-fwd -p tcp --dport 587 -j DROP
      iptables -A pineroot-vpn-fwd -j RETURN
      iptables -I FORWARD 1 -i ${iface} -j pineroot-vpn-fwd
    ''
    + lib.optionalString hasIpv6 ''
      ip6tables -N pineroot-vpn-fwd
      ip6tables -A pineroot-vpn-fwd -p tcp --dport 25 -j DROP
      ip6tables -A pineroot-vpn-fwd -p tcp --dport 465 -j DROP
      ip6tables -A pineroot-vpn-fwd -p tcp --dport 587 -j DROP
      ip6tables -A pineroot-vpn-fwd -j RETURN
      ip6tables -I FORWARD 1 -i ${iface} -j pineroot-vpn-fwd
    ''
  );

  isolateInRules = lib.optionalString cfg.isolateHostServices (
    ''
      iptables -N pineroot-vpn-in
      iptables -A pineroot-vpn-in -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
      iptables -A pineroot-vpn-in -p icmp -j ACCEPT
    ''
    + lib.optionalString cfg.enableLocalDns ''
      iptables -A pineroot-vpn-in -d ${dnsIp} -p udp --dport 53 -j ACCEPT
      iptables -A pineroot-vpn-in -d ${dnsIp} -p tcp --dport 53 -j ACCEPT
    ''
    + ''
      iptables -A pineroot-vpn-in -j DROP
      iptables -I INPUT 1 -i ${iface} -j pineroot-vpn-in
    ''
    + lib.optionalString hasIpv6 ''
      ip6tables -N pineroot-vpn-in
      ip6tables -A pineroot-vpn-in -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
      ip6tables -A pineroot-vpn-in -p ipv6-icmp -j ACCEPT
      ip6tables -A pineroot-vpn-in -j DROP
      ip6tables -I INPUT 1 -i ${iface} -j pineroot-vpn-in
    ''
  );
in
{
  options.services.commonwealth-vpn-gateway = {
    enable = lib.mkEnableOption "The Pineroot Network Charter-backed WireGuard VPN exit gateway";

    package = lib.mkOption {
      type = lib.types.package;
      default = pkgs.commonwealth-operator;
      defaultText = lib.literalExpression "pkgs.commonwealth-operator";
      description = "Package providing the commonwealth-vpn-gateway executable.";
    };

    gatewayId = lib.mkOption {
      type = lib.types.str;
      default = "vpn-gateway";
      description = "Gateway identifier advertised to Pineroot members.";
    };

    name = lib.mkOption {
      type = lib.types.str;
      default = "exit";
      description = "Short human-readable exit name advertised to members.";
    };

    region = lib.mkOption {
      type = lib.types.str;
      default = "";
      description = "Optional jurisdiction or region label advertised in gateway metadata.";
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

    interfaceName = lib.mkOption {
      type = lib.types.str;
      default = "wg0";
      description = "Kernel WireGuard interface name.";
    };

    listenPort = lib.mkOption {
      type = lib.types.port;
      default = 51820;
      description = "UDP port bound by the kernel WireGuard interface.";
    };

    externalInterface = lib.mkOption {
      type = lib.types.str;
      default = "ens3";
      description = "Host uplink network interface used for outbound IPv4 NAT masquerading.";
    };

    externalInterface6 = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional separate host uplink interface for outbound IPv6 NAT66 (defaults to externalInterface).";
    };

    publicEndpointHost = lib.mkOption {
      type = lib.types.str;
      description = "Public IP address or hostname advertised to WireGuard clients.";
    };

    subnetCidr = lib.mkOption {
      type = lib.types.str;
      default = "10.66.0.0/24";
      description = "IPv4 CIDR range allocated to WireGuard client peers.";
    };

    gatewayAddress = lib.mkOption {
      type = lib.types.str;
      default = "10.66.0.1/24";
      description = "IPv4 interface address and prefix assigned to the WireGuard gateway.";
    };

    gatewayDnsIp = lib.mkOption {
      type = lib.types.str;
      default = "10.66.0.1";
      description = "IPv4 address inside the tunnel where Unbound listens when enableLocalDns is true.";
    };

    ipv6SubnetCidr = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional IPv6 CIDR range allocated to WireGuard client peers.";
    };

    ipv6GatewayAddress = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional IPv6 interface address and prefix assigned to the WireGuard gateway.";
    };

    enableLocalDns = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Run a local Unbound recursive resolver bound strictly to gatewayDnsIp.";
    };

    blockOutboundSmtp = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Drop forwarded TCP ports 25, 465 and 587 arriving from the WireGuard interface.";
    };

    isolateHostServices = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Block tunnel clients from reaching host services other than ICMP and optional local DNS.";
    };

    maxDevicesPerMember = lib.mkOption {
      type = lib.types.ints.positive;
      default = 5;
      description = "Maximum concurrent WireGuard peer devices permitted per active member.";
    };

    reconcileIntervalSeconds = lib.mkOption {
      type = lib.types.ints.positive;
      default = 30;
      description = "Interval in seconds between charter ledger checks and WireGuard peer reconciliation.";
    };

    swarmHost = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional public IP address passed to OperatorMeshNode swarmHost.";
    };

    swarmPort = lib.mkOption {
      type = lib.types.port;
      default = 49742;
      description = "Fixed UDP port bound by OperatorMeshNode Hyperswarm (0 uses ephemeral port).";
    };

    controlBindHost = lib.mkOption {
      type = lib.types.str;
      default = "127.0.0.1";
      description = "Local HTTP host bound by the gateway provisioning API.";
    };

    controlPort = lib.mkOption {
      type = lib.types.port;
      default = 49743;
      description = "Local HTTP port bound by the gateway provisioning API.";
    };

    tlsHostname = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional public hostname enabling Caddy ACME TLS reverse proxy for /v1/* and /healthz.";
    };

    dataDir = lib.mkOption {
      type = lib.types.str;
      default = "/var/lib/commonwealth-vpn-gateway";
      description = "Persistent state directory for gateway identity, peer leases and Hypercore storage.";
    };

    openFirewall = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Open listenPort UDP, swarmPort UDP and (when tlsHostname is set) TCP 80/443 on the NixOS firewall.";
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = cfg.bootstrapEndpoints != [ ];
        message = "services.commonwealth-vpn-gateway.bootstrapEndpoints must contain at least one numeric ip:port endpoint.";
      }
      {
        assertion = builtins.match "[0-9a-fA-F]{64}" cfg.charterFeedKeyHex != null;
        message = "services.commonwealth-vpn-gateway.charterFeedKeyHex must be a 64-character hex string.";
      }
      {
        assertion = cfg.charterPubHex == null || builtins.match "[0-9a-fA-F]{64}" cfg.charterPubHex != null;
        message = "services.commonwealth-vpn-gateway.charterPubHex must be a 64-character hex string when set.";
      }
      {
        assertion = cfg.publicEndpointHost != "";
        message = "services.commonwealth-vpn-gateway.publicEndpointHost must not be empty.";
      }
      {
        assertion = (cfg.ipv6SubnetCidr == null) == (cfg.ipv6GatewayAddress == null);
        message = "services.commonwealth-vpn-gateway.ipv6SubnetCidr and ipv6GatewayAddress must both be set or both be null.";
      }
    ];

    environment.systemPackages = [
      cfg.package
      pkgs.wireguard-tools
    ];

    boot.kernel.sysctl."net.ipv4.ip_forward" = lib.mkDefault 1;
    boot.kernel.sysctl."net.ipv6.conf.all.forwarding" = lib.mkIf hasIpv6 (lib.mkDefault 1);

    networking.wireguard.enable = true;
    networking.wireguard.interfaces.${cfg.interfaceName} = {
      ips = [ cfg.gatewayAddress ] ++ lib.optional (cfg.ipv6GatewayAddress != null) cfg.ipv6GatewayAddress;
      listenPort = cfg.listenPort;
      generatePrivateKeyFile = false;
      privateKeyFile = keyFile;
      peers = [ ];
    };

    system.activationScripts.commonwealth-vpn-wg-key = {
      deps = [
        "users"
        "groups"
      ];
      text = ''
        mkdir -p /etc/wireguard
        ${
          if useNetworkd then
            ''
              chown root:systemd-network /etc/wireguard
              chmod 0750 /etc/wireguard
            ''
          else
            ''
              chown root:root /etc/wireguard
              chmod 0700 /etc/wireguard
            ''
        }
        if [ ! -s ${keyFileArg} ]; then
          umask 0077
          ${pkgs.wireguard-tools}/bin/wg genkey > ${keyFileArg}
        fi
        ${
          if useNetworkd then
            ''
              chown root:systemd-network ${keyFileArg}
              chmod 0640 ${keyFileArg}
            ''
          else
            ''
              chown root:root ${keyFileArg}
              chmod 0600 ${keyFileArg}
            ''
        }
      '';
    };

    networking.nat = {
      enable = true;
      externalInterface = cfg.externalInterface;
      internalInterfaces = [ cfg.interfaceName ];
      enableIPv6 = hasIpv6 && !separateIpv6Ext;
    };

    networking.firewall.allowedUDPPorts = lib.mkIf cfg.openFirewall (
      [ cfg.listenPort ] ++ lib.optional (cfg.swarmPort > 0) cfg.swarmPort
    );

    networking.firewall.allowedTCPPorts = lib.mkIf (cfg.openFirewall && cfg.tlsHostname != null) [
      80
      443
    ];

    networking.firewall.extraCommands = lib.mkIf (cfg.blockOutboundSmtp || cfg.isolateHostServices || separateIpv6Ext) ''
      ${cleanupRules}
      ${nat6Rules}
      ${smtpFwdRules}
      ${isolateInRules}
    '';

    networking.firewall.extraStopCommands = lib.mkIf (cfg.blockOutboundSmtp || cfg.isolateHostServices || separateIpv6Ext) ''
      ${cleanupRules}
    '';

    services.unbound = lib.mkIf cfg.enableLocalDns {
      enable = true;
      resolveLocalQueries = lib.mkDefault false;
      settings.server = {
        interface = [ cfg.gatewayDnsIp ];
        ip-freebind = true;
        access-control =
          [
            "${cfg.subnetCidr} allow"
            "0.0.0.0/0 refuse"
          ]
          ++ lib.optionals hasIpv6 [
            "${cfg.ipv6SubnetCidr} allow"
            "::/0 refuse"
          ];
        hide-identity = true;
        hide-version = true;
        qname-minimisation = true;
        prefetch = true;
      };
    };

    systemd.services.unbound = lib.mkIf cfg.enableLocalDns {
      after = [ wgUnit ];
    };

    users.users.commonwealth-vpn = {
      isSystemUser = true;
      group = "commonwealth-vpn";
      home = cfg.dataDir;
    };
    users.groups.commonwealth-vpn = { };

    systemd.tmpfiles.rules =
      [
        (if useNetworkd then "d /etc/wireguard 0750 root systemd-network -" else "d /etc/wireguard 0700 root root -")
      ]
      ++ lib.optional (cfg.dataDir != "/var/lib/commonwealth-vpn-gateway") "d ${cfg.dataDir} 0700 commonwealth-vpn commonwealth-vpn -";

    systemd.services.commonwealth-vpn-gateway = {
      description = "The Pineroot Network Charter-backed WireGuard VPN exit gateway";
      wantedBy = [ "multi-user.target" ];
      after =
        [
          "network-online.target"
          wgUnit
        ]
        ++ lib.optional (config.services.commonwealth-operator.enable or false) "commonwealth-operator.service";
      wants = [
        "network-online.target"
        wgUnit
      ];
      path = [ pkgs.wireguard-tools ];
      preStart = ''
        for _ in $(${pkgs.coreutils}/bin/seq 1 30); do
          if ${pkgs.wireguard-tools}/bin/wg show ${iface} public-key >/dev/null 2>&1; then
            exit 0
          fi
          ${pkgs.coreutils}/bin/sleep 0.5
        done
      '';

      environment =
        {
          NODE_ENV = "production";
          CW_VPN_DATA_DIR = cfg.dataDir;
          CW_VPN_GATEWAY_ID = cfg.gatewayId;
          CW_VPN_NAME = cfg.name;
          CW_VPN_REGION = cfg.region;
          CW_BOOTSTRAP = lib.concatStringsSep "," cfg.bootstrapEndpoints;
          CW_CHARTER_FEED_KEY = cfg.charterFeedKeyHex;
          CW_VPN_WG_INTERFACE = cfg.interfaceName;
          CW_VPN_WG_ENDPOINT = "${cfg.publicEndpointHost}:${toString cfg.listenPort}";
          CW_VPN_SUBNET_CIDR = cfg.subnetCidr;
          CW_VPN_MAX_DEVICES = toString cfg.maxDevicesPerMember;
          CW_VPN_RECONCILE_INTERVAL_MS = toString (cfg.reconcileIntervalSeconds * 1000);
          CW_SWARM_PORT = toString cfg.swarmPort;
          CW_VPN_CONTROL_BIND_HOST = cfg.controlBindHost;
          CW_VPN_CONTROL_PORT = toString cfg.controlPort;
        }
        // lib.optionalAttrs (cfg.charterPubHex != null) {
          CW_CHARTER_PUB_HEX = cfg.charterPubHex;
        }
        // lib.optionalAttrs hasIpv6 {
          CW_VPN_IPV6_SUBNET_CIDR = cfg.ipv6SubnetCidr;
        }
        // lib.optionalAttrs cfg.enableLocalDns {
          CW_VPN_DNS = cfg.gatewayDnsIp;
        }
        // lib.optionalAttrs (cfg.swarmHost != null) {
          CW_SWARM_HOST = cfg.swarmHost;
        };

      serviceConfig =
        {
          Type = "simple";
          User = "commonwealth-vpn";
          Group = "commonwealth-vpn";
          StateDirectory = "commonwealth-vpn-gateway";
          StateDirectoryMode = "0700";
          ExecStart = "${cfg.package}/bin/commonwealth-vpn-gateway";
          AmbientCapabilities = [ "CAP_NET_ADMIN" ];
          CapabilityBoundingSet = [ "CAP_NET_ADMIN" ];
          NoNewPrivileges = true;
          ProtectSystem = "strict";
          ProtectHome = true;
          PrivateTmp = true;
          PrivateDevices = true;
          LockPersonality = true;
          RestrictSUIDSGID = true;
          Restart = "on-failure";
          RestartSec = 5;
          TimeoutStopSec = 30;
        }
        // lib.optionalAttrs (cfg.dataDir != "/var/lib/commonwealth-vpn-gateway") {
          ReadWritePaths = [ cfg.dataDir ];
        };
    };

    services.caddy = lib.mkIf (cfg.tlsHostname != null) {
      enable = true;
      virtualHosts.${cfg.tlsHostname}.extraConfig = ''
        handle /v1/* {
          reverse_proxy ${cfg.controlBindHost}:${toString cfg.controlPort}
        }
        handle /healthz {
          reverse_proxy ${cfg.controlBindHost}:${toString cfg.controlPort}
        }
        handle {
          respond "Not found" 404
        }
      '';
    };
  };
}
