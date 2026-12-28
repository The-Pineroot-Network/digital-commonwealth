#!/usr/bin/env bash
set -euo pipefail

# Host-agnostic CI shard runner for Digital Commonwealth.
# Resolves the repository root relative to this script so GitHub Actions,
# Forgejo, GitLab CI, Woodpecker or a VPS webhook runner invoke one entry point.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

SHARDS=(
  "repo-integrity"
  "infra-and-operator"
  "charter-and-cli"
  "mesh-and-drills"
  "sdk"
  "services-and-bridges"
)

usage() {
  {
    echo "Usage: $0 [--list | <shard>]"
    echo "Shards: ${SHARDS[*]}"
  } >&2
}

if [[ $# -ne 1 ]]; then
  usage
  exit 2
fi

case "$1" in
  --list)
    printf '%s\n' "${SHARDS[@]}"
    ;;

  repo-integrity)
    python3 -B -m unittest discover -s tests/tools -p 'test_*.py' -v
    python3 -B tests/tools/check_markdown_links.py
    python3 -B tests/tools/check_repo_docs.py
    ;;

  infra-and-operator)
    if command -v terraform >/dev/null 2>&1; then
      if [[ ! -d terraform ]]; then
        echo "terraform/ directory is missing" >&2
        exit 1
      fi
      terraform -chdir=terraform fmt -check -recursive -diff
      if [[ "${CW_TF_VALIDATE:-1}" == "1" ]]; then
        if [[ "${CW_TF_SKIP_INIT:-0}" != "1" ]]; then
          terraform -chdir=terraform init -backend=false -input=false >/dev/null
        fi
        terraform -chdir=terraform validate
      fi
    elif [[ "${CI:-}" == "true" ]]; then
      echo "terraform binary required in CI" >&2
      exit 1
    fi

    bash -n scripts/bootstrap-operator.sh
    bash scripts/bootstrap-operator.sh --dry-run
    bash -n scripts/kexec-install-operator.sh
    bash scripts/kexec-install-operator.sh --dry-run --host 203.0.113.10 --hostname operator-a

    python3 -B - <<'PY'
import pathlib
import re
import sys

required_files = [
    "flake.nix",
    "nix/package.nix",
    "nix/module.nix",
    "nix/mail-bridge-module.nix",
    "nix/vpn-gateway-module.nix",
    "nix/disko.nix",
    "scripts/kexec-install-operator.sh",
    "deploy/systemd/commonwealth-operator.service",
    "deploy/cloud-init/operator-cloud-init.yaml",
    "deploy/README.md",
]
for rel in required_files:
    path = pathlib.Path(rel)
    if not path.is_file():
        print(f"Missing required operator packaging file: {rel}", file=sys.stderr)
        sys.exit(1)

disallowed_paths = [
    "Dockerfile",
    "compose.yaml",
    "deploy/quadlet",
]
for rel in disallowed_paths:
    if pathlib.Path(rel).exists():
        print(f"Disallowed container packaging path exists (Docker/Podman removed): {rel}", file=sys.stderr)
        sys.exit(1)

secret_patterns = (
    re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r'(?i)^\s*(?:api_token|secret_key|private_key|password|access_token)\s*=\s*"[^"$]{8,}"'),
)

for root_dir in ("terraform", "nix", "deploy"):
    for path in sorted(pathlib.Path(root_dir).rglob("*")):
        if not path.is_file() or ".terraform" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        if root_dir in ("nix", "deploy") and "cloudflare" in text.lower():
            print(f"Disallowed cloudflare reference found in {path}", file=sys.stderr)
            sys.exit(1)
        for lineno, line in enumerate(text.splitlines(), start=1):
            for pattern in secret_patterns:
                if pattern.search(line):
                    print(f"Potential hardcoded credential in {path}:{lineno}", file=sys.stderr)
                    sys.exit(1)

print("Verified NixOS flake, systemd fallback, zero-Docker invariants and clean terraform/ + nix/ + deploy/ trees.")
PY

    if command -v nix >/dev/null 2>&1; then
      nix_out="$(nix build --no-write-lock-file --no-link --print-out-paths .#commonwealth-operator)"
      "${nix_out}/bin/commonwealth-operator" --help >/dev/null
      "${nix_out}/bin/commonwealth-mail-bridge" --help >/dev/null
      "${nix_out}/bin/commonwealth-vpn-gateway" --help >/dev/null
      "${nix_out}/bin/cw" --help >/dev/null

      python3 -B - "${nix_out}" <<'PY'
import json
import os
import pathlib
import selectors
import subprocess
import sys
import tempfile
import time

nix_out = pathlib.Path(sys.argv[1])
daemon_bin = str(nix_out / "bin" / "commonwealth-operator")

with tempfile.TemporaryDirectory() as tmpdir:
    env = os.environ.copy()
    env["CW_DATA_DIR"] = tmpdir
    proc = subprocess.Popen(
        [daemon_bin, "--bind-host", "127.0.0.1", "--udp-port", "0"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    )
    try:
        selector = selectors.DefaultSelector()
        selector.register(proc.stdout, selectors.EVENT_READ)
        deadline = time.monotonic() + 20.0
        line = ""
        while time.monotonic() < deadline:
            events = selector.select(timeout=max(0.1, deadline - time.monotonic()))
            if events:
                line = proc.stdout.readline()
                break
        selector.close()
        if not line:
            stderr = proc.stderr.read() if proc.poll() is not None else "timed out waiting for operator_ready"
            raise RuntimeError(f"Nix-built operator daemon failed before operator_ready: {stderr}")
        payload = json.loads(line)
        if payload.get("event") != "operator_ready":
            raise RuntimeError(f"Unexpected daemon event: {payload}")
        bundle_path = pathlib.Path(payload["contactBundlePath"])
        if not bundle_path.is_file():
            raise RuntimeError(f"Missing contact bundle at {bundle_path}")
    finally:
        proc.terminate()
        rc = proc.wait(timeout=15)
    if rc != 0:
        raise RuntimeError(f"Nix-built operator daemon exited with {rc} on SIGTERM")

print("Verified Nix store execution and autoPatchelfHook native addons (operator_ready).")
PY

      nix eval --no-write-lock-file --raw \
        .#nixosConfigurations.commonwealth-operator.config.system.build.toplevel.drvPath >/dev/null
      nix eval --no-write-lock-file --raw \
        .#nixosConfigurations.commonwealth-operator-iso.config.system.build.isoImage.drvPath >/dev/null
      nix eval --no-write-lock-file --raw \
        .#nixosConfigurations.commonwealth-operator-outbound.config.system.build.toplevel.drvPath >/dev/null
      nix eval --no-write-lock-file --raw \
        .#nixosConfigurations.commonwealth-vpn-gateway.config.system.build.toplevel.drvPath >/dev/null
    elif [[ "${CI:-}" == "true" ]]; then
      echo "nix binary required in CI" >&2
      exit 1
    fi

    (cd commonwealth && npm run test:operator)
    ;;

  charter-and-cli)
    (cd commonwealth && npm run test:charter && npm run test:cli)
    ;;

  mesh-and-drills)
    (cd commonwealth && npm run test:mesh)
    ;;

  sdk)
    (cd commonwealth && npm run test:sdk)
    ;;

  services-and-bridges)
    (cd commonwealth && npm run test:services && npm run test:bridges && npm run test:client)
    ;;

  *)
    echo "Unknown shard: $1" >&2
    usage
    exit 2
    ;;
esac
