"""Automated tests for Phase 3 — Public Project Launch."""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

PHASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PHASE_DIR.parents[1]
SITE_DIR = REPO_ROOT / "site"
SPEC_PATH = PHASE_DIR / "specs" / "capabilities-v0.json"

if str(PHASE_DIR) not in sys.path:
    sys.path.insert(0, str(PHASE_DIR))

import launch_packager as lp  # noqa: E402


class Phase3PublicLaunchTests(unittest.TestCase):
    """Verify self-contained HTML5 site, 8-API spec and 3-finalist packaging."""

    def test_site_html_and_css_valid_offline(self) -> None:
        report = lp.validate_site(SITE_DIR)
        self.assertEqual(
            report["html_pages"],
            [
                "builders.html",
                "charter.html",
                "finalists.html",
                "index.html",
                "operators.html",
            ],
        )
        self.assertEqual(len(report["titles"]), 5)

    def test_rejects_malformed_html_and_external_assets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_site = Path(tmp) / "site"
            shutil.copytree(SITE_DIR, tmp_site)

            # 1. Malformed mismatched tag
            bad_tag = tmp_site / "index.html"
            orig = bad_tag.read_text(encoding="utf-8")
            bad_tag.write_text(orig.replace("</h1>", "</h2>", 1), encoding="utf-8")
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_site(tmp_site)
            self.assertIn("mismatched closing tag", str(ctx.exception))

            # 2. External CDN script
            bad_tag.write_text(
                orig.replace("</head>", '<script src="https://cdn.example.invalid/app.js"></script></head>', 1),
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_site(tmp_site)
            self.assertIn("external dependency forbidden", str(ctx.exception))

            # 3. External font stylesheet link
            bad_tag.write_text(
                orig.replace("</head>", '<link rel="stylesheet" href="https://fonts.example.invalid/css"></head>', 1),
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_site(tmp_site)
            self.assertIn("external dependency forbidden", str(ctx.exception))

            # 4. External image
            bad_tag.write_text(
                orig.replace("</body>", '<img src="http://tracker.example.invalid/pixel.png" alt=""></body>', 1),
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_site(tmp_site)
            self.assertIn("external dependency forbidden", str(ctx.exception))

            # 5. Broken internal relative link
            bad_tag.write_text(
                orig.replace("</body>", '<a href="does-not-exist.html">Broken</a></body>', 1),
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_site(tmp_site)
            self.assertIn("unresolved relative path", str(ctx.exception))

            # 6. Missing unselected-foundation statement
            bad_tag.write_text(
                orig.replace(
                    "No single foundational technology, hosting provider, implementation language, legal structure or member application has been selected.",
                    "A single foundational technology has already been finalized.",
                ),
                encoding="utf-8",
            )
            with self.assertRaises(lp.ValidationError) as ctx:
                lp.validate_site(tmp_site)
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

            rel1 = lp.build_all_bundles(SITE_DIR, SPEC_PATH, out1)
            rel2 = lp.build_all_bundles(SITE_DIR, SPEC_PATH, out2)

            self.assertIsNone(rel1["foundation_selected"])
            self.assertEqual(rel1["bundles"], rel2["bundles"])
            self.assertEqual(rel1["source_digests"], rel2["source_digests"])

            # Verify Freenet website layout and deterministic tar.xz
            freenet_dir = out1 / "freenet-website"
            self.assertTrue((freenet_dir / "freenet.toml").is_file())
            tar_xz = freenet_dir / "website-archive.tar.xz"
            self.assertTrue(tar_xz.is_file())
            with tarfile.open(tar_xz, mode="r:xz") as tf:
                names = set(tf.getnames())
            for expected in (
                "index.html",
                "charter.html",
                "finalists.html",
                "builders.html",
                "operators.html",
                "style.css",
                "specs/capabilities-v0.json",
            ):
                self.assertIn(expected, names)

            # Verify Pear/Bare layout
            pear_dir = out1 / "pear-bare"
            pkg = json.loads((pear_dir / "package.json").read_text(encoding="utf-8"))
            self.assertEqual(pkg["pear"]["name"], "digital-commonwealth-launch")
            self.assertIsNone(pkg["commonwealth"]["foundation_selected"])
            self.assertTrue((pear_dir / "index.js").is_file())
            self.assertTrue((pear_dir / "assets" / "index.html").is_file())
            self.assertTrue((pear_dir / "assets" / "specs" / "capabilities-v0.json").is_file())

            # Verify Urbit Clay /web desk layout
            urbit_dir = out1 / "urbit-clay-desk"
            self.assertTrue((urbit_dir / "desk.bill").is_file())
            self.assertTrue((urbit_dir / "sys.kelvin").is_file())
            self.assertTrue((urbit_dir / "web" / "index.html").is_file())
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
