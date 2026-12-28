{
  description = "Digital Commonwealth raw-UDP HyperDHT and Hypercore operator node";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/dd3cfcafd3168dacca0c76edcb40f60247041ade";
    disko = {
      url = "github:nix-community/disko/4c5311618475463ea759d4a6f8db95e135e665e4";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      disko,
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
      selectNodejs = pkgs: pkgs.nodejs_24 or pkgs.nodejs_22 or pkgs.nodejs;
    in
    {
      packages = forAllSystems (
        system:
        let
          pkgs = import nixpkgs { inherit system; };
          nodejs = selectNodejs pkgs;
          commonwealth-operator = pkgs.callPackage ./nix/package.nix {
            inherit nodejs;
          };
        in
        {
          inherit commonwealth-operator;
          default = commonwealth-operator;
        }
      );

      devShells = forAllSystems (
        system:
        let
          pkgs = import nixpkgs { inherit system; };
          nodejs = selectNodejs pkgs;
        in
        {
          default = pkgs.mkShell {
            packages = [
              nodejs
              pkgs.git
            ];
          };
        }
      );

      nixosModules = {
        commonwealth-operator =
          {
            pkgs,
            lib,
            ...
          }:
          {
            imports = [ ./nix/module.nix ];
            services.commonwealth-operator.package = lib.mkDefault self.packages.${pkgs.stdenv.hostPlatform.system}.commonwealth-operator;
          };
        commonwealth-mail-bridge =
          {
            pkgs,
            lib,
            ...
          }:
          {
            imports = [ ./nix/mail-bridge-module.nix ];
            services.commonwealth-mail-bridge.package = lib.mkDefault self.packages.${pkgs.stdenv.hostPlatform.system}.commonwealth-operator;
          };
        commonwealth-vpn-gateway =
          {
            pkgs,
            lib,
            ...
          }:
          {
            imports = [ ./nix/vpn-gateway-module.nix ];
            services.commonwealth-vpn-gateway.package = lib.mkDefault self.packages.${pkgs.stdenv.hostPlatform.system}.commonwealth-operator;
          };
        default = self.nixosModules.commonwealth-operator;
      };

      nixosConfigurations = {
        commonwealth-operator = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";
          modules = [
            disko.nixosModules.disko
            (import ./nix/disko.nix { diskDevice = "/dev/sda"; })
            self.nixosModules.commonwealth-operator
            {
              networking.hostName = "commonwealth-operator";
              boot.loader.grub = {
                enable = true;
                efiSupport = true;
                efiInstallAsRemovable = true;
              };
              services.openssh = {
                enable = true;
                settings.PasswordAuthentication = false;
              };
              services.commonwealth-operator.enable = true;
              system.stateVersion = "25.11";
            }
          ];
        };

        commonwealth-operator-iso = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";
          modules = [
            "${nixpkgs}/nixos/modules/installer/cd-dvd/installation-cd-minimal.nix"
            self.nixosModules.commonwealth-operator
            {
              networking.hostName = "commonwealth-installer";
              environment.systemPackages = [
                self.packages.x86_64-linux.commonwealth-operator
              ];
            }
          ];
        };

        commonwealth-operator-outbound = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";
          modules = [
            disko.nixosModules.disko
            (import ./nix/disko.nix { diskDevice = "/dev/nvme0n1"; })
            self.nixosModules.commonwealth-operator
            {
              networking.hostName = "commonwealth-operator-outbound";
              boot.loader.grub = {
                enable = true;
                efiSupport = true;
                efiInstallAsRemovable = true;
              };
              services.openssh = {
                enable = true;
                settings.PasswordAuthentication = false;
              };
              services.commonwealth-operator = {
                enable = true;
                operatorId = "operator-mirror";
                outboundOnly = true;
                openFirewall = false;
                peerBootstraps = [
                  "198.51.100.10:49737"
                  "203.0.113.20:49737"
                ];
              };
              system.stateVersion = "25.11";
            }
          ];
        };

        commonwealth-vpn-gateway = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";
          modules = [
            disko.nixosModules.disko
            (import ./nix/disko.nix { diskDevice = "/dev/sda"; })
            self.nixosModules.commonwealth-operator
            self.nixosModules.commonwealth-vpn-gateway
            {
              networking.hostName = "commonwealth-vpn-gateway";
              boot.loader.grub = {
                enable = true;
                efiSupport = true;
                efiInstallAsRemovable = true;
              };
              services.openssh = {
                enable = true;
                settings.PasswordAuthentication = false;
              };
              services.commonwealth-operator.enable = true;
              services.commonwealth-vpn-gateway = {
                enable = true;
                charterFeedKeyHex = "0000000000000000000000000000000000000000000000000000000000000000";
                bootstrapEndpoints = [ "198.51.100.10:49737" ];
                publicEndpointHost = "198.51.100.10";
              };
              system.stateVersion = "25.11";
            }
          ];
        };
      };
    };
}
