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
  "infra-and-edge"
  "charter-and-cli"
  "mesh-and-drills"
  "sdk"
  "services-and-bridges"
  "reference-phases"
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
    python3 -B tests/tools/check_evidence_records.py
    python3 -B phases/phase3-public-launch/launch_packager.py validate
    ;;

  infra-and-edge)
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
    else
      if [[ "${CI:-}" == "true" ]]; then
        echo "terraform binary required in CI" >&2
        exit 1
      fi
      if [[ -d terraform ]]; then
        python3 -B - <<'PY'
import pathlib
import re
import sys

tf_files = sorted(pathlib.Path("terraform").rglob("*.tf"))
if not tf_files:
    print("terraform/ contains no .tf files", file=sys.stderr)
    sys.exit(1)

secret_patterns = (
    re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r'(?i)^\s*(?:api_token|secret_key|private_key|password|access_token)\s*=\s*"[^"$]{8,}"'),
)

for tf_path in tf_files:
    text = tf_path.read_text(encoding="utf-8")
    for lineno, line in enumerate(text.splitlines(), start=1):
        for pattern in secret_patterns:
            if pattern.search(line):
                print(f"potential hardcoded credential in {tf_path}:{lineno}", file=sys.stderr)
                sys.exit(1)

print(f"Verified {len(tf_files)} Terraform files (offline credential check; terraform binary absent).")
PY
      fi
    fi

    if [[ -f edge/discovery-worker/test/worker.test.js ]]; then
      node --test edge/discovery-worker/test/worker.test.js
    elif [[ "${CI:-}" == "true" ]]; then
      echo "edge/discovery-worker/test/worker.test.js is missing in CI" >&2
      exit 1
    fi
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
    (cd commonwealth && npm run test:services && npm run test:bridges)
    ;;

  reference-phases)
    for phase_dir in \
      phases/phase1-reference-deployment \
      phases/phase2-membership \
      phases/phase3-public-launch \
      phases/phase4-founding-community \
      phases/phase5-federation \
      phases/phase6-applications; do
      echo "=== ${phase_dir} ==="
      python3 -B -m unittest discover -s "${phase_dir}" -p 'test_*.py' -v
    done
    ;;

  *)
    echo "Unknown shard: $1" >&2
    usage
    exit 2
    ;;
esac
