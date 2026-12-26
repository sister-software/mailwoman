{
  mkShell,
  nodejs_24,
  nodejs ? nodejs_24,
  rust-bin,
  rustToolchainFile ? ../rust-toolchain.toml,
  cmake,
  stdenv,
  gdal,
  sqlite,
  zstd,
  rclone,
  python3,
  vale,
  typos,
}:

let
  rustToolchain = rust-bin.fromRustupToolchainFile rustToolchainFile;
in
mkShell {
  packages = [
    nodejs
    rustToolchain
    cmake
    stdenv.cc
    gdal
    sqlite
    zstd
    rclone
    python3
    vale
    typos
  ];

  shellHook = ''
    export MAILWOMAN_NIX_DEVSHELL=1
  '';
}
