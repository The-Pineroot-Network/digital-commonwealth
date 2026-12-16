import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from check_repo_docs import (
    EXPECTED_CAPABILITY_IDS,
    REQUIRED_DOCS,
    check_repo_docs,
    main,
)


def make_valid_capabilities():
    caps = []
    for cap_id in EXPECTED_CAPABILITY_IDS:
        caps.append(
            {
                "id": cap_id,
                "name": f"{cap_id} API",
                "foundational_tier": "foundational",
                "summary": "Valid capability summary.",
                "permission_scopes": ["identity:verify"],
                "isolation_and_export_invariants": ["Member keys stay local."],
                "runtime_binding": "@commonwealth/sdk binds this capability to Hypercore and @commonwealth/charter.",
                "operations": [
                    {
                        "name": "op_one",
                        "required_scopes": ["identity:verify"],
                        "proof_requirements": ["ed25519-detached-v0"],
                        "error_codes": ["ERR_INVALID_REQUEST"],
                    }
                ],
            }
        )

    return {
        "spec_version": "0.1.0",
        "status": "active",
        "runtime": "pear-hypercore",
        "companion_bridges": ["urbit", "nostr"],
        "source_document": "docs/specifications.md",
        "notice": "Valid notice.",
        "envelope": {
            "request_envelope": {"required_fields": ["protocol_version"]},
            "response_envelope": {"required_fields": ["protocol_version"]},
        },
        "cryptographic_proofs": {
            "schemes": {"ed25519-detached-v0": {"algorithms": ["Ed25519"]}}
        },
        "error_codes": {"ERR_INVALID_REQUEST": {"http_equivalent": 400}},
        "permission_scopes": {"defined_scopes": ["identity:verify"]},
        "capabilities": caps,
    }


def build_valid_repo(root: Path):
    for rel in REQUIRED_DOCS:
        target = root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if rel == "CLAUDE.md":
            target.write_text(
                "# CLAUDE\n\n"
                "## Writing rules against slop and AI-isms\n\n"
                "Banned words like seamless and robust and — and ! and ; and – and serves as are listed here.\n\n"
                "## Normal section\n\nPlain text.\n",
                encoding="utf-8",
            )
        elif rel in ("README.md", "docs/index.md"):
            target.write_text(
                "# Digital Commonwealth\n\n"
                "<!-- BEGIN: SIMPLE\n\n"
                "## Friendly overview\n\n"
                "A private home for your community.\n\n"
                "END: SIMPLE -->\n\n"
                "Long-term hosting diversity and legal structure remain open.\n\n"
                "### Quickstart\n\n"
                "```bash\nnode cli/cw.js --help\n```\n\n"
                "<!-- BEGIN: SHARED -->\n\n"
                "**Trust the mathematics.**\n\n"
                "<!-- END: SHARED -->\n",
                encoding="utf-8",
            )
        elif rel == "docs/README.md":
            target.write_text(
                "# Documentation and roadmap\n\n"
                "<!-- BEGIN: SIMPLE\n\n"
                "## Where things stand\n\n"
                "Everything works today.\n\n"
                "END: SIMPLE -->\n\n"
                "Hosting diversity and permanent member applications remain open.\n\n"
                "<!-- BEGIN: SHARED -->\n\n"
                "**Short docs for builders.**\n\n"
                "<!-- END: SHARED -->\n",
                encoding="utf-8",
            )
        elif rel.startswith("docs/"):
            target.write_text(
                f"# {target.stem}\n\n"
                "<!-- BEGIN: SIMPLE\n\n"
                "## Plain overview\n\n"
                "Easy to understand.\n\n"
                "END: SIMPLE -->\n\n"
                "Plain English doc.\n\n"
                "<!-- BEGIN: SHARED -->\n\n"
                "**Bold closing tagline.**\n\n"
                "<!-- END: SHARED -->\n",
                encoding="utf-8",
            )
        else:
            target.write_text(
                f"# {target.stem}\n\nPlain English doc.\n\n**Bold closing tagline.**\n",
                encoding="utf-8",
            )

    spec_path = root / "specs" / "capabilities-v0.json"
    spec_path.parent.mkdir(parents=True, exist_ok=True)
    spec_path.write_text(json.dumps(make_valid_capabilities(), indent=2) + "\n", encoding="utf-8")


class CheckRepoDocsTests(unittest.TestCase):
    def test_valid_repository_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build_valid_repo(root)
            self.assertEqual(check_repo_docs(root), [])

            stdout = io.StringIO()
            stderr = io.StringIO()
            with redirect_stdout(stdout), redirect_stderr(stderr):
                rc = main([str(root)])
            self.assertEqual(rc, 0)
            self.assertIn("passed", stdout.getvalue())
            self.assertEqual(stderr.getvalue(), "")

    def test_retired_directories_fail(self):
        for retired in ("research", "lab", "results", "phases", "adr"):
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                build_valid_repo(root)
                (root / retired).mkdir()
                errors = check_repo_docs(root)
                self.assertTrue(any(retired in err for err in errors), errors)

    def test_required_doc_structure_and_bounds(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build_valid_repo(root)
            (root / "docs" / "foundation.md").unlink()
            (root / "deploy" / "README.md").write_text("# Deploy\n\nNo closing tagline.\n", encoding="utf-8")
            (root / "README.md").write_text(
                "# Digital Commonwealth\n\n"
                "### Quickstart\n\n"
                "## Extra heading after quickstart\n\n"
                "**Closing tagline.**\n",
                encoding="utf-8",
            )
            errors = check_repo_docs(root)
            joined = "\n".join(errors)
            self.assertIn("docs/foundation.md", joined)
            self.assertIn("deploy/README.md", joined)
            self.assertIn("unexpected heading after '### Quickstart'", joined)
            self.assertIn("remain(s) open", joined)

    def test_markdown_hygiene_and_exclusions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build_valid_repo(root)

            # Allowed occurrences inside code spans, fences, images, comments and TODO.md
            (root / "docs" / "architecture.md").write_text(
                "# Architecture\n\n"
                "<!-- BEGIN: SIMPLE\n\n"
                "## Overview\n\n"
                "Simple peer connections.\n\n"
                "END: SIMPLE -->\n\n"
                "<!-- HTML comment -->\n"
                "![diagram](diagram.png)\n"
                "Inline `<script>seamless — !</script>` is ignored.\n\n"
                "```html\n<script>robust!</script>\n```\n\n"
                "**Closing tagline.**\n",
                encoding="utf-8",
            )
            (root / "TODO.md").write_text("# TODO\n\nseamless — ! 🚀\n", encoding="utf-8")
            self.assertEqual(check_repo_docs(root), [])

            # Dual-layer validation: missing SIMPLE, premature '-->', empty SIMPLE, unclosed SHARED
            (root / "docs" / "architecture.md").write_text(
                "# Architecture\n\nTechnical only without overview.\n\n**Closing tagline.**\n",
                encoding="utf-8",
            )
            self.assertIn("missing non-empty", "\n".join(check_repo_docs(root)))

            (root / "docs" / "architecture.md").write_text(
                "# Architecture\n\n"
                "<!-- BEGIN: SIMPLE -->\nExposed on GitHub.\n<!-- END: SIMPLE -->\n\n"
                "Technical body.\n\n**Closing tagline.**\n",
                encoding="utf-8",
            )
            self.assertIn("without '-->'", "\n".join(check_repo_docs(root)))

            (root / "docs" / "architecture.md").write_text(
                "# Architecture\n\n"
                "<!-- BEGIN: SIMPLE\n\n   \nEND: SIMPLE -->\n\n"
                "Technical body.\n\n"
                "<!-- BEGIN: SHARED -->\n\n**Closing tagline.**\n",
                encoding="utf-8",
            )
            dual_errors = "\n".join(check_repo_docs(root))
            self.assertIn("SIMPLE block must not be empty", dual_errors)
            self.assertIn("unclosed SHARED directive block", dual_errors)

            # Forbidden occurrences in prose
            (root / "docs" / "architecture.md").write_text(
                "# Architecture\n\n"
                "This seamless platform — 🚀 works! <script>alert(1)</script>\n"
                "<img src=\"https://example.org/x.png\">\n\n"
                "**Closing tagline.**\n",
                encoding="utf-8",
            )
            errors = check_repo_docs(root)
            joined = "\n".join(errors)
            self.assertIn("banned slop term", joined)
            self.assertIn("em-dash", joined)
            self.assertIn("emoji", joined)
            self.assertIn("exclamation mark", joined)
            self.assertIn("active HTML tag", joined)
            self.assertIn("external <img> tag", joined)

            # CLAUDE.md writing rules: punctuation, fingerprints, tail clauses, reflex contrasts and doc-talk
            (root / "docs" / "architecture.md").write_text(
                "# Architecture\n\n"
                "The relay serves as a mailbox; it is live and verified.\n"
                "Hosts run 60\u201380 peers, ensuring uptime.\n"
                "- **Rule:** Rather than renting servers, members hold keys.\n"
                "This page explains the \u201cmesh\u201d &amp; its relays.\n"
                "Inline `a;b \u2013 serves as` code is ignored.\n\n"
                "**Closing tagline.**\n",
                encoding="utf-8",
            )
            rule_errors = "\n".join(check_repo_docs(root))
            self.assertIn("banned slop term 'serves as'", rule_errors)
            self.assertIn("banned slop term 'live and verified'", rule_errors)
            self.assertIn("semicolon", rule_errors)
            self.assertIn("en dash", rule_errors)
            self.assertIn("trailing '-ing' clause", rule_errors)
            self.assertIn("reflex-contrast opener", rule_errors)
            self.assertIn("doc-talk", rule_errors)
            self.assertIn("curly quote", rule_errors)
            self.assertEqual(rule_errors.count("semicolon"), 1)
            self.assertNotIn(":7:", rule_errors)

            # Personal pricing, VPS vendor names, founder Gists and opsec fleet leaks belong in ops-notes
            (root / "docs" / "architecture.md").write_text(
                "# Architecture\n\n"
                "Runs a three-node mesh across North America and a home server on Starlink with one `$5` VPS at `OVHcloud` and [note](https://gist.github.com/a-schaefers/abc).\n\n"
                "```bash\necho \"$1\"\n```\n\n"
                "**Closing tagline.**\n",
                encoding="utf-8",
            )
            vendor_errors = "\n".join(check_repo_docs(root))
            self.assertIn("personal price tag", vendor_errors)
            self.assertIn("personal VPS or registrar vendor name", vendor_errors)
            self.assertIn("personal founder Gist URL", vendor_errors)
            self.assertIn("live fleet node count disclosure", vendor_errors)
            self.assertIn("live fleet geographic region disclosure", vendor_errors)
            self.assertIn("residential or satellite host disclosure", vendor_errors)

    def test_capabilities_schema_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build_valid_repo(root)
            spec = make_valid_capabilities()
            spec["approved_finalists"] = ["pear-hypercore"]
            spec["capabilities"][0]["finalist_mapping_notes"] = {"pear-hypercore": "old"}
            spec["capabilities"][0].pop("runtime_binding")
            spec["capabilities"][1]["operations"][0]["required_scopes"] = ["unknown:scope"]
            spec["capabilities"][2]["operations"][0]["proof_requirements"] = ["unknown-proof"]
            spec["capabilities"][3]["operations"][0]["error_codes"] = ["ERR_MISSING"]
            (root / "specs" / "capabilities-v0.json").write_text(
                json.dumps(spec), encoding="utf-8"
            )
            errors = check_repo_docs(root)
            joined = "\n".join(errors)
            self.assertIn("approved_finalists", joined)
            self.assertIn("finalist_mapping_notes", joined)
            self.assertIn("runtime_binding", joined)
            self.assertIn("unknown:scope", joined)
            self.assertIn("unknown-proof", joined)
            self.assertIn("ERR_MISSING", joined)

    def test_secret_hygiene_and_exclusions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build_valid_repo(root)

            # Excluded paths must not fail
            (root / "tests" / "tools").mkdir(parents=True, exist_ok=True)
            (root / "tests" / "tools" / "fixture.txt").write_text(
                "-----BEGIN OPENSSH PRIVATE KEY-----\n", encoding="utf-8"
            )
            (root / "scripts").mkdir(parents=True, exist_ok=True)
            (root / "scripts" / "run-shard.sh").write_text(
                "-----BEGIN PRIVATE KEY-----\n", encoding="utf-8"
            )
            self.assertEqual(check_repo_docs(root), [])

            # Non-excluded file triggers secret patterns
            nsec = "nsec1" + "a" * 58
            (root / "leak.json").write_text(
                json.dumps({"privateKey": "0123456789abcdef0123456789abcdef", "nsec": nsec})
                + "\n-----BEGIN EC PRIVATE KEY-----\n",
                encoding="utf-8",
            )
            errors = check_repo_docs(root)
            joined = "\n".join(errors)
            self.assertIn("private key PEM header", joined)
            self.assertIn("Nostr nsec secret key", joined)
            self.assertIn("hardcoded JSON secret literal", joined)

            stderr = io.StringIO()
            with redirect_stderr(stderr):
                rc = main([str(root)])
            self.assertEqual(rc, 1)
            self.assertIn("leak.json", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
