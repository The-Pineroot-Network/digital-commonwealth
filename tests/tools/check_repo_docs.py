"""Validate repository documentation structure, anti-slop hygiene, capability schema and secret hygiene."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

RETIRED_DIRS = ("research", "lab", "results", "phases", "adr")

REQUIRED_DOCS = (
    "README.md",
    "CLAUDE.md",
    "docs/index.md",
    "docs/README.md",
    "docs/foundation.md",
    "docs/architecture.md",
    "docs/specifications.md",
    "docs/security-and-drills.md",
    "docs/future-legacy-services.md",
    "commonwealth/README.md",
    "deploy/README.md",
    "terraform/README.md",
    "images/CREDITS.md",
)

SITE_DOCS = (
    "README.md",
    "docs/index.md",
    "docs/README.md",
    "docs/foundation.md",
    "docs/architecture.md",
    "docs/specifications.md",
    "docs/security-and-drills.md",
    "docs/future-legacy-services.md",
)

BEGIN_SIMPLE_RE = re.compile(r"^\s*<!--\s*BEGIN:\s*SIMPLE\s*$")
BAD_BEGIN_SIMPLE_RE = re.compile(r"^\s*<!--\s*BEGIN:\s*SIMPLE\b.*?-->")
END_SIMPLE_RE = re.compile(r"^\s*END:\s*SIMPLE\s*-->\s*$")
BEGIN_SHARED_RE = re.compile(r"^\s*<!--\s*BEGIN:\s*SHARED\s*-->\s*$")
END_SHARED_RE = re.compile(r"^\s*<!--\s*END:\s*SHARED\s*-->\s*$")
BEGIN_TECHNICAL_RE = re.compile(r"^\s*<!--\s*BEGIN:\s*TECHNICAL\s*-->\s*$")
END_TECHNICAL_RE = re.compile(r"^\s*<!--\s*END:\s*TECHNICAL\s*-->\s*$")
DIRECTIVE_COMMENT_RE = re.compile(
    r"^\s*(?:<!--\s*BEGIN:\s*SIMPLE|END:\s*SIMPLE\s*-->|<!--\s*(?:BEGIN|END):\s*(?:SHARED|TECHNICAL)\s*-->|<!--\s*/?readme-only\s*-->)\s*$"
)

EXPECTED_CAPABILITY_IDS = (
    "identity",
    "authorization",
    "storage",
    "communications",
    "publishing",
    "federation",
    "event",
    "application_discovery",
)

BANNED_SLOP_TERMS = (
    "seamless",
    "seamlessly",
    "robust",
    "comprehensive",
    "meticulous",
    "rigorous",
    "pivotal",
    "crucial",
    "vital",
    "indispensable",
    "delve",
    "tapestry",
    "landscape",
    "testament",
    "underscores",
    "showcases",
    "leverage",
    "leveraging",
    "utilize",
    "facilitate",
    "foster",
    "bolster",
    "paradigm",
    "synergy",
    "holistic",
    "streamline",
    "empower",
    "supercharge",
    "unlock",
    "magic",
    "revolutionize",
    "game-changing",
    "cutting-edge",
    "battle-tested",
    "production-grade",
    "rock-solid",
    "first-class",
    "high-signal",
    "out of the box",
    "clean",
    "modern",
    "sleek",
    "minimal",
    "premium",
    "importantly",
    "notably",
    "furthermore",
    "moreover",
    "additionally",
    "in summary",
    "in conclusion",
    # Machine fingerprints and empty intensifiers (CLAUDE.md "Machine fingerprints" 1 and 2)
    "intricate",
    "vibrant",
    "multifaceted",
    "nuanced",
    "embark",
    "embarks",
    "garner",
    "garners",
    "boasts",
    "interplay",
    "indelible",
    "quietly",
    "load-bearing",
    "deeply rooted",
    "realm of",
    "resonates with",
    "navigate the",
    "valuable insights",
    "underscore",
    "showcase",
    "utilizes",
    "utilized",
    "facilitates",
    "fosters",
    "empowers",
    "truly",
    "genuinely",
    "profoundly",
    "remarkably",
    "incredibly",
    # Rating words (ceremonial kind 1)
    "famous",
    "notable",
    "interesting",
    "important",
    "significant",
    "significantly",
    "powerful",
    "impressive",
    "effortless",
    "effortlessly",
    "frictionless",
    # "Serves as" for "is" (fingerprint 3)
    "serves as",
    "stands as",
    "acts as",
    "functions as",
    # Pointing, stage directions and formula openers (ceremonial kinds 5 and 9, fingerprint 11)
    "note that",
    "it is worth noting",
    "it's worth noting",
    "it is important to note",
    "keep in mind",
    "let's",
    "let us",
    "as we will see",
    "as described below",
    "at its core",
    "in today's",
    "at the end of the day",
    "remains relevant",
    # Stiff synonyms (fingerprint 12)
    "in order to",
    "prior to",
    "commence",
    "commenced",
    "authored",
    # Table stakes and status narration (fingerprints 14 and 15)
    "fully tested",
    "thoroughly",
    "well-tested",
    "well-documented",
    "carefully designed",
    "secure by design",
    "privacy-first",
    "production-ready",
    "state-of-the-art",
    "best-in-class",
    "world-class",
    "enterprise-grade",
    "live and verified",
    "settled and implemented",
)

CLAUDE_RULES_HEADING = "## Writing rules against slop and AI-isms"

# Mechanical patterns from CLAUDE.md "Writing rules against slop and AI-isms". Applied to prose with
# inline code removed. Add a pattern here in the same change the owner bans one.
SLOP_PATTERNS = (
    ("semicolon (split the sentence)", re.compile(r";")),
    ("en dash ('–') is forbidden (write ranges as '60 to 130')", re.compile("–")),
    ("curly quote (use straight quotes)", re.compile("[“”‘’]")),
    (
        "trailing '-ing' clause asserting significance (cut it or give the fact)",
        re.compile(
            r",\s+(?:ensuring|enabling|highlighting|underscoring|reflecting|emphasizing|showcasing|symbolizing"
            r"|culminating|cementing|solidifying|signaling|signalling|contributing to|paving the way|fostering"
            r"|empowering)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "reflex-contrast opener (state what the system does first)",
        re.compile(
            r"(?:^|[.?:]\s+|^\s*(?:[-*]|\d+\.)\s+(?:\*\*[^*]+\*\*\s*)?)"
            r"(?:Rather than|Instead of|Not only|Not just|Not merely|It is not merely|It's not just)\b"
        ),
    ),
    ("'not only X but Y' contrast", re.compile(r"\b[Nn]ot (?:only|just|merely)\b[^.]{0,90}?\bbut\b")),
    (
        "doc-talk (open with the fact, not the page)",
        re.compile(
            r"\b(?:this|the following|the next) (?:page|document|section|file|guide)"
            r" (?:describes|explains|covers|outlines|details|walks|shows|introduces|is about)\b",
            re.IGNORECASE,
        ),
    ),
)
HTML_ENTITY_RE = re.compile(r"&(?:#\d+|#x[0-9a-fA-F]+|[A-Za-z]+);")

SLOP_REGEX = re.compile(
    r"\b(?:" + "|".join(re.escape(term) for term in BANNED_SLOP_TERMS) + r")\b",
    re.IGNORECASE,
)

FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
INLINE_CODE_RE = re.compile(r"(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)")
H1_RE = re.compile(r"^# \S")
HEADING_2_OR_3_RE = re.compile(r"^#{2,3} \S")
TAGLINE_RE = re.compile(r"^\*\*[^*\n].*[^*\n]\*\*$")
REMAINS_OPEN_RE = re.compile(r"\bremain(?:s)? open\b", re.IGNORECASE)

FORBIDDEN_HTML_PATTERNS = (
    ("active HTML tag", re.compile(r"<(?:script|iframe|object|embed)\b", re.IGNORECASE)),
    ("external <link> tag", re.compile(r"<link\b[^>]*\bhref\s*=\s*[\"']https?://", re.IGNORECASE)),
    ("external <img> tag", re.compile(r"<img\b[^>]*\bsrc\s*=\s*[\"']https?://", re.IGNORECASE)),
)

FORBIDDEN_PUBLIC_DOC_PATTERNS = (
    ("personal price tag (move to ops-notes)", re.compile(r"(?:\$|€)\d+")),
    (
        "personal VPS or registrar vendor name (move to ops-notes)",
        re.compile(
            r"\b(?:OVHcloud|OVH|UpCloud|Hetzner|Vultr|Linode|BuyVM|Netcup|Njalla)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "personal founder Gist URL (move to ops-notes)",
        re.compile(r"gist\.github\.com/a-schaefers\b", re.IGNORECASE),
    ),
    (
        "live fleet node count disclosure (move to ops-notes)",
        re.compile(
            r"\b(?:three-node|3-node|two-node|2-node|2-to-3|three-host|three-operator|two machines|three machines)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "live fleet geographic region disclosure (move to ops-notes)",
        re.compile(r"\b(?:North America(?:n)?|Europe(?:an)?)\b", re.IGNORECASE),
    ),
    (
        "residential or satellite host disclosure (move to ops-notes)",
        re.compile(
            r"\b(?:home server|home servers|home-ISP|home NixOS|home-workstation|Starlink|commonwealth-operator-starlink)\b",
            re.IGNORECASE,
        ),
    ),
)

EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")
EXCLAMATION_RE = re.compile(r"(?<!<)!(?!\[)")

SECRET_PATTERNS = (
    ("private key PEM header", re.compile(r"-----BEGIN[A-Z0-9 ]*PRIVATE KEY-----")),
    ("Nostr nsec secret key", re.compile(r"\bnsec1[0-9a-z]{58}\b")),
    (
        "hardcoded JSON secret literal",
        re.compile(r'"(?:secretKey|privateKey|nsec)"\s*:\s*"(?:nsec1[0-9a-z]{58}|[0-9a-fA-F]{32,})"'),
    ),
)


def _list_repo_files(root, markdown_only=False):
    if (root / ".git").exists():
        cmd = ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"]
        if markdown_only:
            cmd.extend(["--", "*.md"])
        raw = subprocess.check_output(cmd, cwd=root)
        paths = []
        for entry in sorted(set(raw.split(b"\0")) - {b""}):
            rel = os.fsdecode(entry)
            candidate = root / rel
            if candidate.is_file():
                paths.append(candidate)
        return paths

    pattern = "*.md" if markdown_only else "*"
    paths = []
    for candidate in sorted(root.rglob(pattern)):
        if not candidate.is_file():
            continue
        rel_parts = candidate.relative_to(root).parts
        if ".git" in rel_parts or "node_modules" in rel_parts:
            continue
        paths.append(candidate)
    return paths


def _iter_unfenced_lines(markdown_text, skip_claude_rules=False):
    fence = ""
    skip_section = False
    for lineno, line in enumerate(markdown_text.splitlines(), start=1):
        marker = FENCE_RE.match(line)
        if fence:
            if marker and marker[1].startswith(fence) and not marker[2].strip():
                fence = ""
            continue
        if marker:
            fence = marker[1]
            continue

        if skip_claude_rules:
            if line.strip() == CLAUDE_RULES_HEADING:
                skip_section = True
                continue
            if skip_section and line.startswith("## "):
                skip_section = False
            if skip_section:
                continue

        if DIRECTIVE_COMMENT_RE.match(line):
            continue

        yield lineno, line


def _iter_prose_lines(markdown_text, skip_claude_rules=False):
    for lineno, line in _iter_unfenced_lines(
        markdown_text, skip_claude_rules=skip_claude_rules
    ):
        stripped_code = INLINE_CODE_RE.sub(lambda match: " " * len(match[0]), line)
        yield lineno, stripped_code


def _check_retired_dirs(root, errors):
    for dirname in RETIRED_DIRS:
        if (root / dirname).exists():
            errors.append(f"Retired directory must not exist: {dirname}/")


def _check_required_docs(root, errors):
    for rel in REQUIRED_DOCS:
        path = root / rel
        if not path.is_file():
            errors.append(f"Missing required documentation file: {rel}")
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError as exc:
            errors.append(f"{rel}: invalid UTF-8 encoding ({exc})")
            continue

        if not text.strip():
            errors.append(f"{rel}: file is empty")
            continue

        prose_lines = list(_iter_prose_lines(text))
        if not any(H1_RE.match(line) for _, line in prose_lines):
            errors.append(f"{rel}: missing H1 title ('# ...') outside fenced code blocks")

        if rel != "CLAUDE.md":
            non_empty = [
                line.strip()
                for line in text.splitlines()
                if line.strip() and not DIRECTIVE_COMMENT_RE.match(line)
            ]
            if not non_empty or not TAGLINE_RE.match(non_empty[-1]):
                errors.append(f"{rel}: must end with a standalone bold tagline ('**...**')")

        if rel in ("README.md", "docs/index.md", "docs/README.md") and not REMAINS_OPEN_RE.search(text):
            errors.append(f"{rel}: missing explicit open-scope statement matching 'remain(s) open'")

        if rel in ("README.md", "docs/index.md"):
            saw_quickstart = False
            for lineno, line in prose_lines:
                if line.strip() == "### Quickstart":
                    saw_quickstart = True
                    continue
                if saw_quickstart and HEADING_2_OR_3_RE.match(line):
                    errors.append(f"{rel}:{lineno}: unexpected heading after '### Quickstart'")
                    break
            if not saw_quickstart:
                errors.append(f"{rel}: missing '### Quickstart' heading")


def _check_markdown_hygiene(root, errors):
    for path in _list_repo_files(root, markdown_only=True):
        rel = path.relative_to(root).as_posix()
        if rel == "TODO.md" or path.name == "TODO.md":
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError as exc:
            errors.append(f"{rel}: invalid UTF-8 encoding ({exc})")
            continue

        skip_rules = rel in ("CLAUDE.md", "AGENTS.md")
        for lineno, raw_line in _iter_unfenced_lines(text, skip_claude_rules=skip_rules):
            for label, pattern in FORBIDDEN_PUBLIC_DOC_PATTERNS:
                if pattern.search(raw_line):
                    errors.append(f"{rel}:{lineno}: forbidden {label}")

        for lineno, line in _iter_prose_lines(text, skip_claude_rules=skip_rules):
            for label, pattern in FORBIDDEN_HTML_PATTERNS:
                if pattern.search(line):
                    errors.append(f"{rel}:{lineno}: forbidden {label}")
            for match in SLOP_REGEX.finditer(line):
                errors.append(f"{rel}:{lineno}: banned slop term {match.group(0)!r}")
            if "—" in line:
                errors.append(f"{rel}:{lineno}: em-dash ('—') is forbidden")
            entity_free = HTML_ENTITY_RE.sub(" ", line)
            for label, pattern in SLOP_PATTERNS:
                for match in pattern.finditer(entity_free):
                    errors.append(f"{rel}:{lineno}: {label}: {match.group(0).strip()!r}")
            if EMOJI_RE.search(line):
                errors.append(f"{rel}:{lineno}: emoji is forbidden")
            if EXCLAMATION_RE.search(line):
                errors.append(f"{rel}:{lineno}: exclamation mark ('!') is forbidden in prose")


def _check_capabilities_schema(root, errors):
    rel = "specs/capabilities-v0.json"
    path = root / rel
    if not path.is_file():
        errors.append(f"Missing required schema file: {rel}")
        return

    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        errors.append(f"{rel}: invalid JSON ({exc})")
        return

    if not isinstance(data, dict):
        errors.append(f"{rel}: top-level value must be a JSON object")
        return

    if data.get("spec_version") != "0.1.0":
        errors.append(f"{rel}: spec_version must equal '0.1.0'")
    if data.get("status") != "active":
        errors.append(f"{rel}: status must equal 'active'")
    if data.get("runtime") != "pear-hypercore":
        errors.append(f"{rel}: runtime must equal 'pear-hypercore'")

    bridges = data.get("companion_bridges")
    if not isinstance(bridges, list) or set(bridges) != {"urbit", "nostr"}:
        errors.append(f"{rel}: companion_bridges must be ['urbit', 'nostr']")

    if "approved_finalists" in data:
        errors.append(f"{rel}: 'approved_finalists' must be removed")

    envelope = data.get("envelope", {})
    req_fields = envelope.get("request_envelope", {}).get("required_fields")
    resp_fields = envelope.get("response_envelope", {}).get("required_fields")
    proof_schemes = data.get("cryptographic_proofs", {}).get("schemes")
    defined_error_codes = data.get("error_codes")
    defined_scopes = data.get("permission_scopes", {}).get("defined_scopes")

    for name, value in (
        ("envelope.request_envelope.required_fields", req_fields),
        ("envelope.response_envelope.required_fields", resp_fields),
        ("cryptographic_proofs.schemes", proof_schemes),
        ("error_codes", defined_error_codes),
        ("permission_scopes.defined_scopes", defined_scopes),
    ):
        if not value:
            errors.append(f"{rel}: {name} must be non-empty")

    if not isinstance(proof_schemes, dict) or not isinstance(defined_error_codes, dict) or not isinstance(defined_scopes, list):
        return

    scope_set = set(defined_scopes)
    scheme_set = set(proof_schemes.keys())
    error_set = set(defined_error_codes.keys())

    capabilities = data.get("capabilities")
    if not isinstance(capabilities, list):
        errors.append(f"{rel}: capabilities must be a list")
        return

    seen_ids = []
    for cap in capabilities:
        if not isinstance(cap, dict):
            errors.append(f"{rel}: capability entry must be an object")
            continue
        cap_id = cap.get("id")
        seen_ids.append(cap_id)

        if "finalist_mapping_notes" in cap:
            errors.append(f"{rel}: capability {cap_id!r} must not contain 'finalist_mapping_notes'")

        for field in ("name", "foundational_tier", "summary", "permission_scopes", "isolation_and_export_invariants", "operations"):
            if not cap.get(field):
                errors.append(f"{rel}: capability {cap_id!r} missing non-empty {field!r}")

        binding = cap.get("runtime_binding")
        if not isinstance(binding, str) or not binding.strip():
            errors.append(f"{rel}: capability {cap_id!r} must have non-empty string 'runtime_binding'")

        ops = cap.get("operations")
        if not isinstance(ops, list):
            continue
        for op in ops:
            op_name = op.get("name", "<unnamed>")
            for scope in op.get("required_scopes", []):
                if scope not in scope_set:
                    errors.append(f"{rel}: {cap_id}.{op_name} references undefined scope {scope!r}")
            for scheme in op.get("proof_requirements", []):
                if scheme not in scheme_set:
                    errors.append(f"{rel}: {cap_id}.{op_name} references undefined proof scheme {scheme!r}")
            for code in op.get("error_codes", []):
                if code not in error_set:
                    errors.append(f"{rel}: {cap_id}.{op_name} references undefined error code {code!r}")

    if len(seen_ids) != len(set(seen_ids)):
        errors.append(f"{rel}: duplicate capability ids found")
    if set(seen_ids) != set(EXPECTED_CAPABILITY_IDS):
        errors.append(f"{rel}: capabilities must match expected 8 ids {list(EXPECTED_CAPABILITY_IDS)}")


def _check_secret_hygiene(root, errors):
    for path in _list_repo_files(root, markdown_only=False):
        rel = path.relative_to(root).as_posix()
        if rel.startswith("tests/tools/") or rel == "scripts/run-shard.sh":
            continue
        try:
            text = path.read_bytes().decode("utf-8", errors="ignore")
        except OSError as exc:
            errors.append(f"{rel}: unable to read file ({exc})")
            continue

        for lineno, line in enumerate(text.splitlines(), start=1):
            for label, pattern in SECRET_PATTERNS:
                if pattern.search(line):
                    errors.append(f"{rel}:{lineno}: potential {label}")


def _validate_dual_layer_directives(rel, text, require_simple, errors):
    state = "default"
    fence = ""
    has_nonempty_simple = False
    has_nonempty_tech = False
    current_simple_lines = []

    for lineno, line in enumerate(text.splitlines(), start=1):
        if state != "simple":
            marker = FENCE_RE.match(line)
            if fence:
                if marker and marker[1].startswith(fence) and not marker[2].strip():
                    fence = ""
                has_nonempty_tech = True
                continue
            if marker:
                fence = marker[1]
                has_nonempty_tech = True
                continue

        if state == "default":
            if BAD_BEGIN_SIMPLE_RE.match(line):
                errors.append(
                    f"{rel}:{lineno}: use '<!-- BEGIN: SIMPLE' without '-->' so GitHub hides SIMPLE content"
                )
                continue
            if BEGIN_SIMPLE_RE.match(line):
                state = "simple"
                current_simple_lines = []
                continue
            if BEGIN_SHARED_RE.match(line):
                state = "shared"
                continue
            if BEGIN_TECHNICAL_RE.match(line):
                state = "technical"
                continue
            if END_SIMPLE_RE.match(line) or END_SHARED_RE.match(line) or END_TECHNICAL_RE.match(line):
                errors.append(f"{rel}:{lineno}: unexpected closing dual-layer directive")
                continue
            stripped = line.strip()
            if stripped and not stripped.startswith("# ") and not DIRECTIVE_COMMENT_RE.match(line):
                has_nonempty_tech = True
            continue

        if state == "simple":
            if END_SIMPLE_RE.match(line):
                if not any(item.strip() for item in current_simple_lines):
                    errors.append(f"{rel}:{lineno}: SIMPLE block must not be empty")
                else:
                    has_nonempty_simple = True
                current_simple_lines = []
                state = "default"
                continue
            if (
                BEGIN_SIMPLE_RE.match(line)
                or BAD_BEGIN_SIMPLE_RE.match(line)
                or BEGIN_SHARED_RE.match(line)
                or BEGIN_TECHNICAL_RE.match(line)
                or END_SHARED_RE.match(line)
                or END_TECHNICAL_RE.match(line)
            ):
                errors.append(f"{rel}:{lineno}: nested or mismatched directive inside SIMPLE block")
                continue
            if "-->" in line:
                errors.append(f"{rel}:{lineno}: stray '-->' inside SIMPLE block")
                continue
            current_simple_lines.append(line)
            continue

        if state == "shared":
            if END_SHARED_RE.match(line):
                state = "default"
                continue
            if (
                BEGIN_SIMPLE_RE.match(line)
                or BAD_BEGIN_SIMPLE_RE.match(line)
                or BEGIN_SHARED_RE.match(line)
                or BEGIN_TECHNICAL_RE.match(line)
                or END_SIMPLE_RE.match(line)
                or END_TECHNICAL_RE.match(line)
            ):
                errors.append(f"{rel}:{lineno}: nested or mismatched directive inside SHARED block")
                continue
            if line.strip():
                has_nonempty_tech = True
            continue

        if state == "technical":
            if END_TECHNICAL_RE.match(line):
                state = "default"
                continue
            if (
                BEGIN_SIMPLE_RE.match(line)
                or BAD_BEGIN_SIMPLE_RE.match(line)
                or BEGIN_SHARED_RE.match(line)
                or BEGIN_TECHNICAL_RE.match(line)
                or END_SIMPLE_RE.match(line)
                or END_SHARED_RE.match(line)
            ):
                errors.append(f"{rel}:{lineno}: nested or mismatched directive inside TECHNICAL block")
                continue
            if line.strip():
                has_nonempty_tech = True

    if state != "default":
        errors.append(f"{rel}: unclosed {state.upper()} directive block")

    if require_simple:
        if not has_nonempty_simple:
            errors.append(f"{rel}: missing non-empty '<!-- BEGIN: SIMPLE ... END: SIMPLE -->' overview section")
        if not has_nonempty_tech:
            errors.append(f"{rel}: missing authoritative TECHNICAL content")


def _check_dual_layer_docs(root, errors):
    for path in _list_repo_files(root, markdown_only=True):
        rel = path.relative_to(root).as_posix()
        if rel in ("TODO.md", "CLAUDE.md", "AGENTS.md") or path.name == "TODO.md":
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        _validate_dual_layer_directives(rel, text, require_simple=(rel in SITE_DOCS), errors=errors)


def check_repo_docs(root):
    """Validate repository docs, anti-slop rules, capabilities schema and secret hygiene."""
    root = Path(root).resolve()
    errors = []
    _check_retired_dirs(root, errors)
    _check_required_docs(root, errors)
    _check_dual_layer_docs(root, errors)
    _check_markdown_hygiene(root, errors)
    _check_capabilities_schema(root, errors)
    _check_secret_hygiene(root, errors)
    return errors


def main(argv=None):
    root = Path(argv[0]).resolve() if argv else Path(__file__).resolve().parents[2]
    errors = check_repo_docs(root)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print("Repository docs, capabilities schema and secret hygiene checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
