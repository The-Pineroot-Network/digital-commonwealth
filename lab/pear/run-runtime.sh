#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
lab_dir=$(pwd -P)
[[ $(uname -sm) == 'Linux x86_64' ]]
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
profile_path=${HOME:?An existing account profile is required}
[[ $profile_path == /* && $profile_path != / && -d $profile_path ]]

pear_sha=1c496c52c1802dbcd9436b3d789f508aa36fc55740de0c4cd7f6d9a8f8ba063b
bare_sha=f1a693c4111f24d61301d4401c2b18ed739b71002b5fe3dde743260ea6269cbf
curl --fail --location --silent --show-error --retry 2 --max-time 60 \
  https://github.com/holepunchto/pear/releases/download/v3.8.0/pear-linux-x64.zip \
  --output "$work/pear.zip"
curl --fail --location --silent --show-error --retry 2 --max-time 60 \
  https://github.com/holepunchto/bare-runtime/releases/download/v1.40.0/bare-runtime-linux-x64-1.40.0.tgz \
  --output "$work/bare.tgz"
printf '%s  %s\n' "$pear_sha" "$work/pear.zip" "$bare_sha" "$work/bare.tgz" | sha256sum --check --status
jq -nc --arg pear "$pear_sha" --arg bare "$bare_sha" \
  '{step:"provisioned-release-assets", pearVersion:"3.8.0", pearArchiveSha256:$pear, bareVersion:"1.40.0", bareArchiveSha256:$bare}'
unzip -q "$work/pear.zip" -d "$work"

app="$work/source/by-arch/linux-x64/app"
mkdir -p "$app"
tar -xzf "$work/bare.tgz" -C "$app" --strip-components=2 package/bin/bare
cat > "$app/commonwealth-hello.js" <<'JS'
console.log('Hello, Commonwealth.', Bare.version)
JS
cat > "$work/source/package.json" <<'JSON'
{
  "name": "commonwealth-hello",
  "version": "0.0.0",
  "bin": { "bare": "bare", "commonwealth-hello.js": "commonwealth-hello.js" }
}
JSON
(
  cd -- "$app"
  sha256sum bare commonwealth-hello.js > "$work/expected.sha256"
)
rm -- "$work/pear.zip" "$work/bare.tgz"

# The PID namespace retires any sidecars or peers still running at exit.
unshare --user --map-root-user --mount --net --pid --fork --kill-child \
  timeout 120 bash runtime-experiment.sh "$work" "$profile_path" "$lab_dir"
