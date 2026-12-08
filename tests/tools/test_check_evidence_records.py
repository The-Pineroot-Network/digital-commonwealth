import subprocess
import tempfile
import unittest
from pathlib import Path

from check_evidence_records import (
    CORE_RESEARCH_DOCS,
    check_candidate_layout,
    check_core_docs,
    check_results_secrets,
    find_issues,
)


def make_valid_repo(root):
    subprocess.run(["git", "init", "--quiet"], cwd=root, check=True)
    for rel in ("lab/alpha", "results/alpha", ".github/workflows"):
        (root / rel).mkdir(parents=True, exist_ok=True)
    (root / "results/alpha/README.md").write_text("# Alpha\n", encoding="utf-8")
    (root / ".github/workflows/alpha.yml").write_text("name: alpha\n", encoding="utf-8")
    for rel in CORE_RESEARCH_DOCS:
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            "# Doc\n\n**Status:** No foundational technology selected.\n\n## Section\n\nBody.\n\n**Closing tagline.**\n",
            encoding="utf-8",
        )


class EvidenceRecordTests(unittest.TestCase):
    def test_valid_repository_passes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            make_valid_repo(root)
            self.assertEqual(list(find_issues(root)), [])

    def test_missing_candidate_results_and_workflow_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            make_valid_repo(root)
            (root / "lab/beta").mkdir(parents=True)
            errors = list(check_candidate_layout(root))
            self.assertEqual(
                errors,
                [
                    "missing results record for lab/beta: results/beta/README.md",
                    "missing workflow for lab/beta: .github/workflows/beta.yml",
                ],
            )

    def test_results_secret_detection_flags_leaks_and_allows_redactions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            make_valid_repo(root)
            (root / "results/alpha/clean.json").write_text(
                '{"secretKey": "redacted", "nsec": "<redacted>"}\n',
                encoding="utf-8",
            )
            self.assertEqual(list(check_results_secrets(root)), [])

            (root / "results/alpha/leaked.txt").write_text(
                "-----BEGIN OPENSSH PRIVATE KEY-----\n"
                f"nsec1{'a' * 58}\n"
                '{"secretKey": "' + "0123456789abcdef" * 4 + '"}\n',
                encoding="utf-8",
            )
            errors = list(check_results_secrets(root))
            self.assertEqual(len(errors), 3)
            self.assertIn("private key PEM block", errors[0])
            self.assertIn("Nostr nsec secret key", errors[1])
            self.assertIn("JSON private secret value", errors[2])

    def test_core_docs_accept_ratified_foundation_with_open_scope_notice(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            make_valid_repo(root)
            adr = root / "adr/0001-foundational-architecture-decision.md"
            adr.write_text(
                "# ADR\n\n**Status:** Accepted (Ratified 2026-12-07). No hosting provider, legal structure or permanent member application has been selected.\n\n## Section\n\nBody.\n\n**Closing tagline.**\n",
                encoding="utf-8",
            )
            self.assertEqual(list(check_core_docs(root)), [])

    def test_core_docs_require_status_and_closing_tagline(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            make_valid_repo(root)
            req = root / "docs/digital-commonwealth-platform-requirements.md"
            req.write_text("# Doc\n\n**Status:** Working draft.\n\nNo bold ending.\n", encoding="utf-8")
            errors = list(check_core_docs(root))
            self.assertEqual(
                errors,
                [
                    "docs/digital-commonwealth-platform-requirements.md: missing explicit open or unselected foundation status statement",
                    "docs/digital-commonwealth-platform-requirements.md: missing closing bold tagline (**...**)",
                ],
            )


if __name__ == "__main__":
    unittest.main()
