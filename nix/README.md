# Nix and NixOS Support (Phase 1)

This directory ships a Nix flake (`flake.nix`), runtime package (`nix/package.nix`), hardened NixOS service module (`nix/module.nix`), contributor devShell (`nix/devshell.nix`), and a `runNixOSTest` VM check (`nix/vm-test.nix`).

## Package and Module Usage

Add this repository as a flake input and enable `services.mailwoman`:

```nix
{
  inputs.mailwoman.url = "github:sister-software/mailwoman";

  outputs = { nixpkgs, mailwoman, ... }: {
    nixosConfigurations.host = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        mailwoman.nixosModules.default
        {
          services.mailwoman = {
            enable = true;
            package = mailwoman.packages.x86_64-linux.mailwoman;
            profile = "parse-only";
            workers = 2;
          };
        }
      ];
    };
  };
}
```

For commercial deployments, set `services.mailwoman.licenseKeyFile = "/run/secrets/mailwoman-license-key"`. Systemd loads the token through `LoadCredential` and stages it to `%t/mailwoman/config/license/key` with mode `0400`, keeping the key out of `/nix/store`.

When `services.mailwoman.dataPull.enable = true`, `mailwoman-data-pull.service` runs as a separate oneshot unit with `ReadWritePaths = [ cfg.dataDir ]` and triggers `SIGHUP` reload on `mailwoman.service`, while `mailwoman.service` keeps `ReadOnlyPaths = [ cfg.dataDir ]`.

`MemoryDenyWriteExecute` is omitted intentionally because V8 JIT and WebAssembly require RWX memory mappings.

## Release-Kit Sync Procedure

After publishing a new npm release, refresh the runtime lockfile and SRI hash:

1. Bump the versions in `nix/runtime-package.json` to match the published npm release.
2. Regenerate `nix/runtime-package-lock.json` via `npm install --package-lock-only --ignore-scripts` in a scratch copy.
3. Run `nix build .#mailwoman` and update `npmDepsHash` in `nix/package.nix` with the computed SRI digest.
4. Refresh `flake.lock` with `nix flake update` when bumping `nixpkgs` or `rust-overlay`.
