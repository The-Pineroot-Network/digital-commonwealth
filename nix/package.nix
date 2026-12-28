{
  lib,
  buildNpmPackage,
  importNpmLock,
  nodejs,
  autoPatchelfHook,
  makeWrapper,
  stdenv,
}:

let
  targetPrebuild =
    if stdenv.hostPlatform.system == "x86_64-linux" then
      "linux-x64"
    else if stdenv.hostPlatform.system == "aarch64-linux" then
      "linux-arm64"
    else
      throw "Unsupported Linux platform: ${stdenv.hostPlatform.system}";
in
buildNpmPackage {
  pname = "commonwealth-operator";
  version = "0.1.0";
  src = ../commonwealth;

  inherit nodejs;

  npmDeps = importNpmLock {
    npmRoot = ../commonwealth;
  };
  npmConfigHook = importNpmLock.npmConfigHook;

  dontNpmBuild = true;
  npmFlags = [ "--ignore-scripts" ];

  nativeBuildInputs = [
    autoPatchelfHook
    makeWrapper
  ];

  # Holepunch Linux glibc native addons require libstdc++.so.6 and libgcc_s.so.1.
  buildInputs = [
    stdenv.cc.cc.lib
  ];

  installPhase = ''
    runHook preInstall

    appDir="$out/lib/commonwealth"
    mkdir -p "$appDir" "$out/bin"
    cp -r package.json packages cli client services bridges node_modules "$appDir/"

    # Strip foreign OS, musl and non-host CPU prebuilds before autoPatchelfHook runs.
    for prebuildsDir in "$appDir"/node_modules/*/prebuilds "$appDir"/node_modules/@*/*/prebuilds; do
      if [ -d "$prebuildsDir" ]; then
        for platDir in "$prebuildsDir"/*; do
          if [ -d "$platDir" ] && [ "$(basename "$platDir")" != "${targetPrebuild}" ]; then
            rm -rf "$platDir"
          fi
        done
      fi
    done

    makeWrapper ${nodejs}/bin/node "$out/bin/commonwealth-operator" \
      --add-flags "$appDir/cli/operator_daemon.js"
    makeWrapper ${nodejs}/bin/node "$out/bin/commonwealth-mail-bridge" \
      --add-flags "$appDir/cli/mail_bridge_daemon.js"
    makeWrapper ${nodejs}/bin/node "$out/bin/commonwealth-vpn-gateway" \
      --add-flags "$appDir/cli/vpn_gateway_daemon.js"
    makeWrapper ${nodejs}/bin/node "$out/bin/cw" \
      --add-flags "$appDir/cli/cw.js"

    runHook postInstall
  '';

  meta = {
    description = "Digital Commonwealth raw-UDP HyperDHT and Hypercore operator node";
    license = lib.licenses.mit;
    platforms = [
      "x86_64-linux"
      "aarch64-linux"
    ];
    mainProgram = "commonwealth-operator";
  };
}
