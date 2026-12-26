{
  description = "Mailwoman postal-address parser, geocoder, and OGC API (Nix package, NixOS service module, and devShell)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    rust-overlay = {
      url = "github:oxalica/rust-overlay";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
      rust-overlay,
    }:
    let
      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];

      perSystem = flake-utils.lib.eachSystem supportedSystems (
        system:
        let
          pkgs = import nixpkgs {
            inherit system;
            overlays = [ rust-overlay.overlays.default ];
          };

          mailwomanPkg = pkgs.callPackage ./nix/package.nix { };

          localePackages = pkgs.lib.listToAttrs (
            map (locale: {
              name = "weights-${locale}";
              value = pkgs.callPackage ./nix/package.nix {
                extraLocales = [ locale ];
              };
            }) [
              "de-de"
              "en-au"
              "en-gb"
              "en-in"
              "en-nz"
              "es-es"
              "fr-fr"
              "it-it"
              "ja-jp"
              "zh-cn"
            ]
          );
        in
        {
          packages = {
            default = mailwomanPkg;
            mailwoman = mailwomanPkg;
          }
          // localePackages;

          devShells.default = pkgs.callPackage ./nix/devshell.nix {
            rustToolchainFile = ./rust-toolchain.toml;
          };

          checks = pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
            nixos-service = import ./nix/vm-test.nix {
              inherit pkgs;
              mailwomanModule = self.nixosModules.default;
              mailwomanPackage = mailwomanPkg;
            };
          };
        }
      );
    in
    perSystem
    // {
      nixosModules = {
        default = import ./nix/module.nix;
        mailwoman = import ./nix/module.nix;
      };
    };
}
