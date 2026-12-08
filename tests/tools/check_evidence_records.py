"""Check repository evidence layout, secret hygiene and core status markers."""

import os
import re
import subprocess
import sys
from pathlib import Path

CORE_RESEARCH_DOCS = (
    "README.md",
    "adr/README.md",
    "docs/digital-commonwealth-platform-requirements.md",
    "research/digital-commonwealth-round-2-research.md",
    "docs/digital-commonwealth-threat-model.md",
    "research/digital-commonwealth-round-3-research.md",
    "research/digital-commonwealth-finalist-comparison.md",
    "adr/0001-foundational-architecture-decision.md",
    "adr/0002-monorepo-portable-ci-and-bootstrap-infrastructure.md",
    "adr/0003-host-network-linux-operators-and-serverless-removal.md",
    "docs/digital-commonwealth-reference-deployment.md",
    "docs/digital-commonwealth-services-roadmap.md",
    "research/digital-commonwealth-next-steps.md",
    "research/digital-commonwealth-infrastructure-portability-research.md",
)

OPEN_STATUS_RE = re.compile(
    r"\b(?:"
    r"remain(?:s)? open|"
    r"no (?:single )?(?:foundational )?technology(?:[^.\n]*?)?(?:has been )?selected|"
    r"no (?:hosting provider|legal structure|permanent member application)(?:[^.\n]*?)?(?:has been )?selected|"
    r"no finalist or foundation has been selected|"
    r"foundation selection remains open|"
    r"no member-facing application is committed"
    r")\b",
    re.IGNORECASE,
)

TAGLINE_RE = re.compile(r"^\*\*[^*\n].*[^*\n]\*\*$")

SECRET_PATTERNS = (
    ("private key PEM block", re.compile(r"-----BEGIN[A-Z0-9 ]*PRIVATE KEY-----")),
    ("Nostr nsec secret key", re.compile(r"\bnsec1[0-9a-z]{58}\b")),
    (
        "JSON private secret value",
        re.compile(
            r'"(?:secretKey|privateKey|nsec)"\s*:\s*"'
            r'(?:[0-9a-fA-F]{16,}|[a-z]+1[0-9a-z]{16,})"'
        ),
    ),
)


def check_candidate_layout(root):
    """Verify each lab/<candidate>/ directory has results and workflow records."""
    lab_dir = root / "lab"
    if not lab_dir.is_dir():
        yield "missing lab/ directory"
        return
    for entry in sorted(lab_dir.iterdir()):
        if not entry.is_dir() or entry.name.startswith("."):
            continue
        candidate = entry.name
        results_readme = root / "results" / candidate / "README.md"
        workflow = root / ".github" / "workflows" / f"{candidate}.yml"
        if not results_readme.is_file():
            yield f"missing results record for lab/{candidate}: {results_readme.relative_to(root)}"
        if not workflow.is_file():
            yield f"missing workflow for lab/{candidate}: {workflow.relative_to(root)}"


def check_results_secrets(root):
    """Scan tracked and unignored files under results/ for leaked private keys."""
    if not (root / "results").is_dir():
        return
    files = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "results"],
        cwd=root,
    )
    for name in sorted(set(files.split(b"\0")) - {b""}):
        path = root / os.fsdecode(name)
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for lineno, line in enumerate(text.splitlines(), start=1):
            for label, pattern in SECRET_PATTERNS:
                if pattern.search(line):
                    yield f"{path.relative_to(root)}:{lineno}: possible {label} in results"


def check_core_docs(root):
    """Verify open/unselected status statements and bold closing taglines."""
    for rel in CORE_RESEARCH_DOCS:
        path = root / rel
        if not path.is_file():
            yield f"missing core research document: {rel}"
            continue
        lines = path.read_text(encoding="utf-8").splitlines()
        if rel == "README.md":
            header_text = "\n".join(lines)
        else:
            opening = []
            for line in lines:
                if line.startswith("## "):
                    break
                opening.append(line)
            header_text = "\n".join(opening)
        if not OPEN_STATUS_RE.search(header_text):
            yield f"{rel}: missing explicit open or unselected foundation status statement"
        non_empty = [line.strip() for line in lines if line.strip()]
        if not non_empty or not TAGLINE_RE.match(non_empty[-1]):
            yield f"{rel}: missing closing bold tagline (**...**)"


def find_issues(root):
    """Collect all repository evidence and status integrity errors."""
    yield from check_candidate_layout(root)
    yield from check_results_secrets(root)
    yield from check_core_docs(root)


def main():
    root = Path(__file__).resolve().parents[2]
    errors = list(find_issues(root))
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print("Evidence records, secret hygiene and core document markers check out.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
