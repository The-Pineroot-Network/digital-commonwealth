#!/usr/bin/env python3
"""Render a Terraform JSON plan safely for public CI logs and PR summaries."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any


def contains_true(node: Any) -> bool:
    """Return True if a sensitivity or unknown-value tree contains True anywhere."""
    if node is True:
        return True
    if isinstance(node, dict):
        return any(contains_true(v) for v in node.values())
    if isinstance(node, list):
        return any(contains_true(v) for v in node)
    return False


def format_scalar(value: Any) -> str:
    """Format a scalar value safely, truncating strings past 60 characters."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value)
    if len(text) > 60:
        text = text[:57] + "..."
    return json.dumps(text)


def map_action(actions: list[str], importing: bool) -> str:
    """Map Terraform change actions and import state to a concise action label."""
    if actions in (["delete", "create"], ["create", "delete"]):
        base = "replace"
    else:
        base = "+".join(actions)
    if importing:
        if actions == ["no-op"]:
            return "import"
        return f"import+{base}"
    return base


def extract_changes(data: dict[str, Any]) -> list[dict[str, Any]]:
    """Filter and normalize resource_changes from a Terraform JSON plan."""
    raw_changes = data.get("resource_changes")
    if raw_changes is None:
        return []
    if not isinstance(raw_changes, list):
        raise ValueError("resource_changes must be a list")

    entries: list[dict[str, Any]] = []
    for rc in raw_changes:
        if not isinstance(rc, dict):
            continue
        change = rc.get("change")
        if not isinstance(change, dict):
            continue
        actions = change.get("actions") or []
        if not isinstance(actions, list):
            continue
        importing = bool(change.get("importing"))
        if not importing and actions in (["no-op"], ["read"]):
            continue

        action = map_action(actions, importing)
        is_destructive = "delete" in actions
        attrs = summarize_attributes(change, actions, importing)
        entries.append(
            {
                "address": str(rc.get("address") or "<unknown>"),
                "action": action,
                "actions": actions,
                "importing": importing,
                "is_destructive": is_destructive,
                "attributes": attrs,
            }
        )
    return entries


def _child_flag(tree: Any, key: str) -> Any:
    """Lookup key in a sensitivity/unknown tree, propagating boolean True."""
    if tree is True:
        return True
    if isinstance(tree, dict):
        return tree.get(key)
    return False


def summarize_attributes(
    change: dict[str, Any], actions: list[str], importing: bool
) -> list[tuple[str, str]]:
    """Summarize changed or created attributes without exposing sensitive values."""
    before = change.get("before")
    after = change.get("after")
    before_sens = change.get("before_sensitive")
    after_sens = change.get("after_sensitive")
    after_unknown = change.get("after_unknown")

    if before_sens is True or after_sens is True:
        return [("*", "(sensitive)")]

    before_map = before if isinstance(before, dict) else {}
    after_map = after if isinstance(after, dict) else {}
    unknown_map = after_unknown if isinstance(after_unknown, dict) else {}

    keys = sorted(set(before_map.keys()) | set(after_map.keys()) | set(unknown_map.keys()))
    lines: list[tuple[str, str]] = []

    is_create_only = actions == ["create"]
    is_delete_only = actions == ["delete"]
    is_import_only = importing and actions == ["no-op"]

    for key in keys:
        b_val = before_map.get(key)
        a_val = after_map.get(key)
        b_sens = _child_flag(before_sens, key)
        a_sens = _child_flag(after_sens, key)
        a_unk = _child_flag(after_unknown, key)

        sensitive = contains_true(b_sens) or contains_true(a_sens)
        unknown = contains_true(a_unk)

        if is_import_only:
            continue

        if is_create_only:
            if a_val is None and not unknown:
                continue
            if sensitive:
                lines.append((key, "(sensitive)"))
            elif unknown and a_val is None:
                lines.append((key, "(known after apply)"))
            elif isinstance(a_val, (dict, list)):
                lines.append((key, "(complex value)"))
            else:
                lines.append((key, format_scalar(a_val)))
            continue

        if is_delete_only:
            if b_val is None:
                continue
            if sensitive:
                lines.append((key, "(sensitive)"))
            elif isinstance(b_val, (dict, list)):
                lines.append((key, "(complex value)"))
            else:
                lines.append((key, format_scalar(b_val)))
            continue

        # Update, replace, or import+modify: report only changed or unknown attributes.
        if b_val == a_val and not unknown:
            continue

        if sensitive:
            lines.append((key, "(sensitive)"))
        elif isinstance(b_val, (dict, list)) or isinstance(a_val, (dict, list)):
            lines.append((key, "(changed)"))
        else:
            b_str = format_scalar(b_val)
            a_str = "(known after apply)" if (unknown and a_val is None) else format_scalar(a_val)
            lines.append((key, f"{b_str} -> {a_str}"))

    return lines


def count_actions(entries: list[dict[str, Any]]) -> dict[str, int]:
    """Count planned resource changes by category."""
    counts = {"import": 0, "add": 0, "change": 0, "replace": 0, "destroy": 0}
    for entry in entries:
        actions = entry["actions"]
        if entry["importing"]:
            counts["import"] += 1
        if actions in (["delete", "create"], ["create", "delete"]):
            counts["replace"] += 1
        elif "create" in actions:
            counts["add"] += 1
        elif "update" in actions:
            counts["change"] += 1
        elif "delete" in actions:
            counts["destroy"] += 1
    return counts


def render_fingerprint(entries: list[dict[str, Any]]) -> str:
    """Render deterministic sorted '<address> <action>' lines."""
    lines = sorted(f"{e['address']} {e['action']}" for e in entries)
    return "\n".join(lines)


def render_markdown(entries: list[dict[str, Any]]) -> str:
    """Render a Markdown summary suitable for GitHub job summaries and artifacts."""
    out: list[str] = ["### Terraform plan summary", ""]
    if not entries:
        out.append("No changes. Infrastructure matches configuration.")
        return "\n".join(out)

    counts = count_actions(entries)
    out.append(
        f"Plan: {counts['import']} to import, {counts['add']} to add, "
        f"{counts['change']} to change, {counts['replace']} to replace, "
        f"{counts['destroy']} to destroy."
    )

    destructive = [e for e in entries if e["is_destructive"]]
    if destructive:
        out.append("")
        out.append(
            f"**DESTRUCTIVE:** This plan deletes or replaces {len(destructive)} resource(s)."
        )

    out.extend(["", "| Resource | Action | Risk |", "|---|---|---|"])
    for entry in entries:
        risk = "**DESTRUCTIVE**" if entry["is_destructive"] else "Standard"
        out.append(f"| `{entry['address']}` | `{entry['action']}` | {risk} |")

    for entry in entries:
        attrs = entry["attributes"]
        if not attrs:
            continue
        out.extend(["", f"#### `{entry['address']}` (`{entry['action']}`)", ""])
        for key, val in attrs:
            out.append(f"- `{key}`: `{val}`")

    return "\n".join(out)


def render_text(entries: list[dict[str, Any]]) -> str:
    """Render a plain-text summary of planned changes."""
    if not entries:
        return "No changes. Infrastructure matches configuration."

    counts = count_actions(entries)
    out: list[str] = [
        f"Plan: {counts['import']} to import, {counts['add']} to add, "
        f"{counts['change']} to change, {counts['replace']} to replace, "
        f"{counts['destroy']} to destroy."
    ]
    destructive = [e for e in entries if e["is_destructive"]]
    if destructive:
        out.append(f"DESTRUCTIVE: {len(destructive)} resource(s) will be deleted or replaced.")

    for entry in entries:
        tag = " [DESTRUCTIVE]" if entry["is_destructive"] else ""
        out.append(f"  {entry['action']}: {entry['address']}{tag}")
        for key, val in entry["attributes"]:
            out.append(f"    {key}: {val}")
    return "\n".join(out)


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Render a Terraform JSON plan safely without exposing sensitive attributes."
    )
    parser.add_argument("plan_json", help="Path to JSON output from `terraform show -json`.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--markdown", action="store_true", help="Render Markdown output.")
    mode.add_argument(
        "--fingerprint",
        action="store_true",
        help="Print sorted '<address> <action>' lines for plan drift comparison.",
    )
    parser.add_argument(
        "--fail-on-destroy",
        action="store_true",
        help="Exit with code 3 if any resource is deleted or replaced.",
    )
    parser.add_argument(
        "--allow-destroy",
        action="store_true",
        help="Override --fail-on-destroy when destructive changes are intentional.",
    )
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    plan_path = Path(args.plan_json)
    try:
        raw_text = plan_path.read_text(encoding="utf-8")
        data = json.loads(raw_text)
        if not isinstance(data, dict):
            raise ValueError("Top-level plan JSON must be an object.")
        entries = extract_changes(data)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"Error reading plan JSON: {exc}", file=sys.stderr)
        return 1

    if args.fingerprint:
        rendered = render_fingerprint(entries)
    elif args.markdown:
        rendered = render_markdown(entries)
    else:
        rendered = render_text(entries)

    if rendered:
        print(rendered)

    has_destructive = any(e["is_destructive"] for e in entries)
    if args.fail_on_destroy and not args.allow_destroy and has_destructive:
        print(
            "Refusing destructive Terraform plan without --allow-destroy.",
            file=sys.stderr,
        )
        return 3

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
