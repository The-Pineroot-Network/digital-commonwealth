"""Automated tests for Phase 3 — Public Project Launch."""

from __future__ import annotations

import hashlib
import json
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

PHASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PHASE_DIR.parents[1]
SPEC_PATH = PHASE_DIR / "specs" / "capabilities-v0.json"

if str(PHASE_DIR) not in sys.path:
    sys.path.insert(0, str(PHASE_DIR))

import launch_packager as lp  # noqa: E402


def _write_fixture_launch_tree(root: Path) -> None:
    """Create a lightweight self-contained Markdown launch tree in root."""
    for rel_path in lp.EXPECTED_LAUNCH_DOCS:
        dst = root / rel_path
        dst.parent.mkdir(parents=True, exist_ok=True)
        if rel_path == "README.md":
            dst.write_text(
                "\n".join(
                    [
                        "# Digital Commonwealth",
                        "",
                        "No hosting provider, legal structure or permanent member application has been selected.",
                        "",
                        "- [Foundation](docs/digital-commonwealth-foundation.md)",
                        "- [ADR 0001](adr/0001-foundational-architecture-decision.md)",
                        "",
                    ]
                ),
                encoding="utf-8",
            )
        else:
            title = Path(rel_path).stem.replace("-", " ").title()
            dst.write_text(
                f"# {title}\n\nSelf-contained fixture document.\n",
                encoding="utf-8",
            )


class Phase3PublicLaunchTests(unittest.TestCase):
    """Verify Markdown launch docs, 8-API spec and 3-finalist packaging."""

    def test_launch_markdown_docs_valid_offline(self) -> None:
        report = lp.validate_launch_docs(REPO_ROOT)
        for rel_path in lp.EXPECTED_LAUNCH_DOCS:
            self.assertIn(rel_path, report["markdown_docs"])
            self.assertIn(rel_path, report["titles"])
            self.assertTrue(report["titles"][rel_path])

    def test_rejects_active_html_trackers_broken_links_and_missing_notice(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_docs = Path(tmp) / "docs-root"
            _write_fixture_launch_tree(tmp_docs)

            readme = tmp_docs / "README.md"
            orig = readme.read_text(encoding="utf-8")

            # Baseline fixture passes
            report = lp.validate_launch_docs(tmp_docs)
            self.assertEqual(len(report["markdown_docs"]), len(lp.EXPECTED_LAUNCH_DOCS))

            # 1. Active <script> tag outside code fences
            readme.write_text(
                orig + '\n<script src="https://cdn.example.invalid/app.js"></script>\n',
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_launch_docs(tmp_docs)
            self.assertIn("external dependency or active HTML tag forbidden", str(ctx.exception))

            # 2. Active <iframe> tag outside code fences
            readme.write_text(
                orig + '\n<iframe src="https://embed.example.invalid/frame"></iframe>\n',
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_launch_docs(tmp_docs)
            self.assertIn("external dependency or active HTML tag forbidden", str(ctx.exception))

            # 3. Remote <link> stylesheet
            readme.write_text(
                orig + '\n<link rel="stylesheet" href="https://fonts.example.invalid/css">\n',
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_launch_docs(tmp_docs)
            self.assertIn("external dependency or active HTML tag forbidden", str(ctx.exception))

            # 4. Remote <img> tracker pixel
            readme.write_text(
                orig + '\n<img src="http://tracker.example.invalid/pixel.png" alt="">\n',
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_launch_docs(tmp_docs)
            self.assertIn("external dependency or active HTML tag forbidden", str(ctx.exception))

            # 5. Broken relative Markdown link
            readme.write_text(
                orig + "\n- [Missing](docs/does-not-exist.md)\n",
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_launch_docs(tmp_docs)
            self.assertIn("unresolved relative path", str(ctx.exception))

            # 6. Root-relative link breaking offline mirrors
            readme.write_text(
                orig + "\n- [Root](/docs/digital-commonwealth-foundation.md)\n",
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_launch_docs(tmp_docs)
            self.assertIn("root-relative URL", str(ctx.exception))

            # 7. Missing open-scope status notice
            readme.write_text(
                orig.replace(
                    "No hosting provider, legal structure or permanent member application has been selected.",
                    "All permanent member applications have already been finalized.",
                ),
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_launch_docs(tmp_docs)
            self.assertIn("missing explicit notice", str(ctx.exception))

    def test_capabilities_spec_covers_all_eight_capabilities(self) -> None:
        report = lp.validate_capabilities_spec(SPEC_PATH)
        self.assertEqual(report["spec_version"], "0.1.0-draft")
        self.assertEqual(report["capability_count"], 8)
        self.assertEqual(
            tuple(report["capabilities"]),
            lp.EXPECTED_CAPABILITY_IDS,
        )

    def test_rejects_incomplete_capabilities_spec(self) -> None:
        spec = json.loads(SPEC_PATH.read_text(encoding="utf-8"))
        spec["capabilities"] = [c for c in spec["capabilities"] if c["id"] != "event"]
        with tempfile.TemporaryDirectory() as tmp:
            bad_spec = Path(tmp) / "capabilities-v0.json"
            bad_spec.write_text(json.dumps(spec), encoding="utf-8")
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_capabilities_spec(bad_spec)
            self.assertIn("event", str(ctx.exception))

    def test_three_finalist_bundles_are_complete_and_deterministic(self) -> None:
        with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
            out1 = Path(tmp1) / "dist"
            out2 = Path(tmp2) / "dist"

            rel1 = lp.build_all_bundles(REPO_ROOT, SPEC_PATH, out1)
            rel2 = lp.build_all_bundles(REPO_ROOT, SPEC_PATH, out2)

            self.assertEqual(rel1["foundation_selected"], "pear-hypercore")
            self.assertEqual(rel1["bundles"], rel2["bundles"])
            self.assertEqual(rel1["source_digests"], rel2["source_digests"])

            # Verify Freenet website layout and deterministic tar.xz
            freenet_dir = out1 / "freenet-website"
            freenet_toml = (freenet_dir / "freenet.toml").read_text(encoding="utf-8")
            self.assertIn('entrypoint = "README.md"', freenet_toml)
            tar_xz = freenet_dir / "website-archive.tar.xz"
            self.assertTrue(tar_xz.is_file())
            with tarfile.open(tar_xz, mode="r:xz") as tf:
                names = set(tf.getnames())
            for expected in lp.EXPECTED_LAUNCH_DOCS:
                self.assertIn(expected, names)
            self.assertIn("specs/capabilities-v0.json", names)

            # Verify Pear/Bare layout
            pear_dir = out1 / "pear-bare"
            pkg = json.loads((pear_dir / "package.json").read_text(encoding="utf-8"))
            self.assertEqual(pkg["pear"]["name"], "digital-commonwealth-launch")
            self.assertEqual(pkg["commonwealth"]["foundation_selected"], "pear-hypercore")
            self.assertEqual(pkg["commonwealth"]["entrypoint"], "assets/README.md")
            index_js = (pear_dir / "index.js").read_text(encoding="utf-8")
            self.assertIn("text/markdown; charset=utf-8", index_js)
            self.assertIn("'README.md'", index_js)
            for expected in lp.EXPECTED_LAUNCH_DOCS:
                self.assertTrue((pear_dir / "assets" / expected).is_file())
            self.assertTrue((pear_dir / "assets" / "specs" / "capabilities-v0.json").is_file())

            # Verify Urbit Clay /web desk layout
            urbit_dir = out1 / "urbit-clay-desk"
            self.assertTrue((urbit_dir / "desk.bill").is_file())
            self.assertTrue((urbit_dir / "sys.kelvin").is_file())
            for expected in lp.EXPECTED_LAUNCH_DOCS:
                self.assertTrue((urbit_dir / "web" / expected).is_file())
            self.assertTrue((urbit_dir / "web" / "specs" / "capabilities-v0.json").is_file())

            # Verify every manifest digest matches disk and matches run 2
            for bundle_name in ("freenet-website", "pear-bare", "urbit-clay-desk"):
                m1 = json.loads((out1 / bundle_name / "manifest.json").read_text(encoding="utf-8"))
                m2 = json.loads((out2 / bundle_name / "manifest.json").read_text(encoding="utf-8"))
                self.assertEqual(m1, m2)
                for rel_file, meta in m1["files"].items():
                    actual = hashlib.sha256((out1 / bundle_name / rel_file).read_bytes()).hexdigest()
                    self.assertEqual(actual, meta["sha256"])

    def test_cli_validate_and_build_exit_zero(self) -> None:
        self.assertEqual(lp.main(["validate"]), 0)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "cli-dist"
            self.assertEqual(lp.main(["build", "--output-dir", str(out)]), 0)
            self.assertTrue((out / "release-manifest.json").is_file())


if __name__ == "__main__":
    unittest.main()
