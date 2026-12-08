#!/usr/bin/env bash
set -euo pipefail

# Inspect, approve or reject a waiting Terraform production deployment in GitHub Actions.

usage() {
  cat <<'EOF'
Usage:
  scripts/ci_approve.sh
  scripts/ci_approve.sh <run-id>
  scripts/ci_approve.sh <run-id> --approve [comment]
  scripts/ci_approve.sh <run-id> --reject [comment]
EOF
}

resolve_repo() {
  if [[ -n "${GITHUB_REPOSITORY:-}" ]]; then
    printf '%s\n' "${GITHUB_REPOSITORY}"
  else
    gh repo view --json nameWithOwner -q .nameWithOwner
  fi
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

if [[ "$#" -eq 0 ]]; then
  if [[ -n "${GITHUB_REPOSITORY:-}" ]]; then
    gh run list -R "${GITHUB_REPOSITORY}" --status waiting
  else
    gh run list --status waiting
  fi
  exit 0
fi

run="$1"
repo="$(resolve_repo)"

if [[ "$#" -eq 1 ]]; then
  run_json="$(gh api "repos/${repo}/actions/runs/${run}")"
  export RUN_JSON="${run_json}"
  python3 - <<'PY'
import json
import os

r = json.loads(os.environ["RUN_JSON"])
actor = (r.get("triggering_actor") or r.get("actor") or {}).get("login", "unknown")
print("Run metadata:")
print(f"  id:         {r.get('id')}")
print(f"  name:       {r.get('name')}")
print(f"  title:      {r.get('display_title')}")
print(f"  status:     {r.get('status')} (conclusion: {r.get('conclusion')})")
print(f"  branch:     {r.get('head_branch')}")
print(f"  sha:        {r.get('head_sha')}")
print(f"  actor:      {actor}")
print(f"  url:        {r.get('html_url')}")
PY

  tmpdir="$(mktemp -d)"
  trap 'rm -rf "${tmpdir}"' EXIT

  echo ""
  echo "Plan summary (tf-plan-summary):"
  if gh run download "${run}" -R "${repo}" -n tf-plan-summary -D "${tmpdir}" >/dev/null 2>&1; then
    shopt -s nullglob
    md_files=("${tmpdir}"/*.md)
    shopt -u nullglob
    if [[ "${#md_files[@]}" -gt 0 ]]; then
      cat "${md_files[@]}"
    else
      echo "  No Markdown summary files found in tf-plan-summary artifact."
    fi
  else
    echo "  Could not download tf-plan-summary artifact (it may not exist yet)."
  fi

  pending_json="$(gh api "repos/${repo}/actions/runs/${run}/pending_deployments")"
  export PENDING_JSON="${pending_json}"
  echo ""
  echo "Pending environment deployments:"
  python3 - <<'PY'
import json
import os

pending = json.loads(os.environ["PENDING_JSON"])
if not isinstance(pending, list) or not pending:
    print("  (none)")
else:
    for item in pending:
        if not isinstance(item, dict):
            continue
        env = item.get("environment")
        if isinstance(env, dict):
            env_id = env.get("id")
            env_name = env.get("name")
        else:
            env_id = item.get("environment_id")
            env_name = env
        started = item.get("wait_timer_started_at")
        can_approve = item.get("current_user_can_approve")
        print(
            f"  id={env_id} name={env_name} "
            f"wait_timer_started_at={started} "
            f"current_user_can_approve={can_approve}"
        )
PY
  exit 0
fi

action="$2"
shift 2
comment="${*:-}"

case "${action}" in
  --approve)
    state="approved"
    ;;
  --reject)
    state="rejected"
    ;;
  *)
    echo "Unknown option: ${action}" >&2
    usage >&2
    exit 1
    ;;
esac

pending_json="$(gh api "repos/${repo}/actions/runs/${run}/pending_deployments")"
export PENDING_JSON="${pending_json}"
export REVIEW_STATE="${state}"
export REVIEW_COMMENT="${comment}"

req_payload="$(
  python3 - <<'PY'
import json
import os
import sys

pending = json.loads(os.environ["PENDING_JSON"])
if not isinstance(pending, list):
    pending = []

env_ids = []
for item in pending:
    if not isinstance(item, dict):
        continue
    env = item.get("environment")
    if isinstance(env, dict) and env.get("id") is not None:
        env_id = env["id"]
    else:
        env_id = item.get("environment_id")
    if env_id is not None and env_id not in env_ids:
        env_ids.append(env_id)

if not env_ids:
    print("No pending deployments found for this run.", file=sys.stderr)
    sys.exit(1)

print(json.dumps({
    "environment_ids": env_ids,
    "state": os.environ["REVIEW_STATE"],
    "comment": os.environ.get("REVIEW_COMMENT", ""),
}))
PY
)"

resp_json="$(printf '%s' "${req_payload}" | gh api "repos/${repo}/actions/runs/${run}/pending_deployments" --method POST --input -)"
export RESP_JSON="${resp_json}"

python3 - <<'PY'
import json
import os

resp = json.loads(os.environ["RESP_JSON"])
items = resp if isinstance(resp, list) else [resp]
for item in items:
    if not isinstance(item, dict):
        print(item)
        continue
    env = item.get("environment")
    if isinstance(env, dict):
        env_label = f"{env.get('name', 'unknown')} (id={env.get('id', '?')})"
    else:
        env_label = str(env or item.get("environment_id") or "unknown")
    print(f"Environment {env_label}: {item.get('state', os.environ.get('REVIEW_STATE'))}")
PY
