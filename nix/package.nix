{
  lib,
  buildNpmPackage,
  nodejs_24,
  makeWrapper,
  nodejs ? nodejs_24,
  extraLocales ? [ ],
}:

assert lib.assertMsg (lib.versionAtLeast nodejs.version "24.24.0") ''
  Mailwoman requires Node.js >= 24.24.0 (or >= 26.15.1); got ${nodejs.version}.
'';

let
  runtimeManifest = builtins.fromJSON (builtins.readFile ./runtime-package.json);
in
buildNpmPackage {
  pname = "mailwoman";
  version = runtimeManifest.version;

  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./runtime-package.json
      ./runtime-package-lock.json
    ];
  };

  postPatch = ''
    cp runtime-package.json package.json
    cp runtime-package-lock.json package-lock.json
  '';

  inherit nodejs;

  # Update `npmDepsHash` whenever `nix/runtime-package-lock.json` is bumped on an npm release
  # by setting an empty hash placeholder, running `nix build .#mailwoman.npmDeps --no-link`,
  # and copying the reported SRI digest here.
  npmDepsHash = "sha256-OXBrVhFcZYlDUqfCHmPseJIK5SEixdgubnVZsl2SZN8=";

  # Runtime packages ship precompiled `out/` JavaScript, packed weights, and prebuilt glibc <= 2.28
  # `neural-infer-node.*.node` addons. Never execute lifecycle scripts inside the sandbox.
  dontNpmBuild = true;
  npmFlags = [ "--ignore-scripts" ];

  nativeBuildInputs = [ makeWrapper ];

  installPhase = ''
    runHook preInstall

    local appDir="$out/lib/node_modules/mailwoman-runtime"
    mkdir -p "$appDir" "$out/bin"
    cp -r package.json node_modules "$appDir/"

    makeWrapper "${nodejs}/bin/node" "$out/bin/mailwoman" \
      --add-flags "$appDir/node_modules/mailwoman/out/cli/main.js" \
      --set-default NODE_PATH "$appDir/node_modules"

    makeWrapper "${nodejs}/bin/node" "$out/bin/mailwoman-nominatim" \
      --add-flags "$appDir/node_modules/@mailwoman/nominatim/out/cli/main.js" \
      --set-default NODE_PATH "$appDir/node_modules"

    makeWrapper "${nodejs}/bin/node" "$out/bin/mailwoman-photon" \
      --add-flags "$appDir/node_modules/@mailwoman/photon/out/cli/main.js" \
      --set-default NODE_PATH "$appDir/node_modules"

    makeWrapper "${nodejs}/bin/node" "$out/bin/mailwoman-libpostal" \
      --add-flags "$appDir/node_modules/@mailwoman/libpostal/out/cli/main.js" \
      --set-default NODE_PATH "$appDir/node_modules"

    runHook postInstall
  '';

  passthru = {
    inherit extraLocales nodejs;
  };

  meta = {
    description = "Calibrated, retrieval-augmented postal-address parser, geocoder, and OGC API";
    homepage = "https://mailwoman.post";
    # Dual-licensed under AGPL-3.0-only OR LicenseRef-Commercial; declare the OSI-approved
    # license so Nix evaluates the package without requiring allowUnfree.
    license = lib.licenses.agpl3Only;
    mainProgram = "mailwoman";
    platforms = lib.platforms.unix;
  };
}
