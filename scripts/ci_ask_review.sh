#!/usr/bin/env bash
set -euo pipefail

# Open or close a GitHub Issue to notify a reviewer when Terraform apply waits on an environment gate.

: "${GH_TOKEN:?GH_TOKEN is required}"
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
: "${GITHUB_RUN_ID:?GITHUB_RUN_ID is required}"

repo="${GITHUB_REPOSITORY}"
run="${GITHUB_RUN_ID}"
server_url="${GITHUB_SERVER_URL:-https://github.com}"
triggering_actor="${TRIGGERING_ACTOR:-}"
mode="${1:-open}"

if [[ "${mode}" == "close" ]]; then
  issue="${ISSUE:-}"
  result="${RESULT:-unknown}"
  if [[ -z "${issue}" ]]; then
    echo "No issue number provided; nothing to close."
    exit 0
  fi

  issue_json="$(gh api "repos/${repo}/issues/${issue}")"
  approvals_json="$(gh api "repos/${repo}/actions/runs/${run}/approvals" 2>/dev/null || echo '[]')"

  export ISSUE_JSON="${issue_json}"
  export APPROVALS_JSON="${approvals_json}"
  export APPLY_RESULT="${result}"

  payload="$(
    python3 - <<'PY'
import json
import os

issue = json.loads(os.environ["ISSUE_JSON"])
approvals = json.loads(os.environ["APPROVALS_JSON"])
if not isinstance(approvals, list):
    approvals = []
result = os.environ.get("APPLY_RESULT", "unknown")

def defuse_mentions(text: str) -> str:
    return text.replace("@", "@\u200b")

old_title = str(issue.get("title") or "")
if old_title.startswith("Approval needed: "):
    name = old_title[len("Approval needed: "):]
else:
    name = old_title or f"run {os.environ['GITHUB_RUN_ID']}"

states = [str(a.get("state") or "").lower() for a in approvals if isinstance(a, dict)]
if "rejected" in states:
    prefix = "Rejected:"
    state_reason = "not_planned"
elif "approved" in states or result in ("success", "failure"):
    prefix = "Approved:"
    state_reason = "completed"
else:
    prefix = "Not reviewed:"
    state_reason = "not_planned"

new_title = f"{prefix} {name}"[:200]

old_body = defuse_mentions(str(issue.get("body") or "").strip())
outcome_lines = [
    "### Outcome",
    "",
    f"- Apply job result: `{result}`",
]

if approvals:
    for entry in approvals:
        if not isinstance(entry, dict):
            continue
        user = entry.get("user") if isinstance(entry.get("user"), dict) else {}
        login = defuse_mentions(str(user.get("login") or "unknown"))
        state = str(entry.get("state") or "unknown")
        envs = []
        for env in entry.get("environments") or []:
            if isinstance(env, dict) and env.get("name"):
                envs.append(str(env["name"]))
            elif isinstance(env, str):
                envs.append(env)
        env_label = ", ".join(envs) if envs else "environment"
        comment = defuse_mentions(str(entry.get("comment") or "").strip())
        line = f"- `{env_label}`: `{state}` by `{login}`"
        if comment:
            line += f" ({comment})"
        outcome_lines.append(line)
else:
    outcome_lines.append("- No deployment approval record found.")

new_body = f"{old_body}\n\n" + "\n".join(outcome_lines) if old_body else "\n".join(outcome_lines)

print(json.dumps({
    "title": new_title,
    "body": new_body,
    "state": "closed",
    "state_reason": state_reason,
}))
PY
  )"

  printf '%s' "${payload}" | gh api "repos/${repo}/issues/${issue}" --method PATCH --input - >/dev/null
  echo "Closed review issue #${issue}."
  exit 0
fi

max_tries="${ASK_TRIES:-30}"
interval="${ASK_INTERVAL:-10}"
pending_json="[]"

for ((i = 1; i <= max_tries; i++)); do
  pending_json="$(gh api "repos/${repo}/actions/runs/${run}/pending_deployments" 2>/dev/null || echo '[]')"
  count="$(
    python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d) if isinstance(d, list) else 0)' <<<"${pending_json}" 2>/dev/null || echo 0
  )"
  if [[ "${count}" -gt 0 ]]; then
    break
  fi
  if [[ "${i}" -lt "${max_tries}" ]]; then
    sleep "${interval}"
  fi
done

count="$(
  python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d) if isinstance(d, list) else 0)' <<<"${pending_json}" 2>/dev/null || echo 0
)"
if [[ "${count}" -eq 0 ]]; then
  echo "no gate holds this run"
  exit 0
fi

run_json="$(gh api "repos/${repo}/actions/runs/${run}")"
head_sha="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("head_sha",""))' <<<"${run_json}")"
pulls_json="[]"
if [[ -n "${head_sha}" ]]; then
  pulls_json="$(gh api "repos/${repo}/commits/${head_sha}/pulls" 2>/dev/null || echo '[]')"
fi

export PENDING_JSON="${pending_json}"
export RUN_JSON="${run_json}"
export PULLS_JSON="${pulls_json}"
export RUN_URL="${server_url}/${repo}/actions/runs/${run}"
export FALLBACK_ACTOR="${triggering_actor}"

issue_payload="$(
  python3 - <<'PY'
import json
import os

pending = json.loads(os.environ["PENDING_JSON"])
run_info = json.loads(os.environ["RUN_JSON"])
pulls = json.loads(os.environ["PULLS_JSON"])
run_url = os.environ["RUN_URL"]
run_id = os.environ["GITHUB_RUN_ID"]
fallback_actor = os.environ.get("FALLBACK_ACTOR", "").strip()

envs = []
handles = []
for item in pending:
    if not isinstance(item, dict):
        continue
    env = item.get("environment")
    if isinstance(env, dict) and env.get("name"):
        env_name = str(env["name"])
    elif isinstance(env, str) and env:
        env_name = env
    else:
        env_name = "unknown"
    if env_name not in envs:
        envs.append(env_name)

    for rev in item.get("reviewers") or []:
        if not isinstance(rev, dict):
            continue
        r_obj = rev.get("reviewer") if isinstance(rev.get("reviewer"), dict) else {}
        login = r_obj.get("login")
        if login:
            handle = f"@{login}"
            if handle not in handles:
                handles.append(handle)

if not handles and fallback_actor:
    handles.append(f"@{fallback_actor}")

head_sha = str(run_info.get("head_sha") or "")
head_commit = run_info.get("head_commit") if isinstance(run_info.get("head_commit"), dict) else {}
raw_msg = str(head_commit.get("message") or run_info.get("display_title") or "").strip()
subject = raw_msg.splitlines()[0].strip() if raw_msg else ""

pr_num = None
if isinstance(pulls, list) and pulls:
    first_pr = pulls[0]
    if isinstance(first_pr, dict) and first_pr.get("number"):
        pr_num = first_pr["number"]

env_str = ", ".join(envs) if envs else "terraform-production"
context_parts = [env_str]
if pr_num is not None:
    context_parts.append(f"PR #{pr_num}")
if subject:
    context_parts.append(subject)

name = " | ".join(context_parts)
title = f"Approval needed: {name}"[:200]

body_lines = [
    "A Terraform apply job is waiting for deployment approval.",
    "",
    f"- Environment gate: `{env_str}`",
]
if handles:
    body_lines.append(f"- Reviewers: {' '.join(handles)}")
if pr_num is not None:
    body_lines.append(f"- Pull request: #{pr_num}")
if head_sha:
    body_lines.append(f"- Commit: `{head_sha[:12]}` {subject}".rstrip())
body_lines.extend([
    "",
    f"[Review deployments]({run_url}) or `scripts/ci_approve.sh {run_id}`",
])

print(json.dumps({"title": title, "body": "\n".join(body_lines)}))
PY
)"

created_json="$(printf '%s' "${issue_payload}" | gh api "repos/${repo}/issues" --method POST --input -)"
issue_number="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["number"])' <<<"${created_json}")"

echo "issue=${issue_number}" >> "${GITHUB_OUTPUT:-/dev/null}"
echo "Created review issue #${issue_number}."
