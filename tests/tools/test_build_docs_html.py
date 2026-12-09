import re
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = REPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from build_docs_html import SITE_SOURCE, build_site, github_slug, main, markdown_to_html_document


class BuildDocsHtmlTests(unittest.TestCase):
    def test_symlink_skip_and_themed_html_output_structure(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "docs"
            out = tmp_path / "site"
            src.mkdir()

            (tmp_path / "flake.nix").write_text("{}\n", encoding="utf-8")
            (tmp_path / "specs").mkdir()
            (tmp_path / "specs" / "capabilities-v0.json").write_text("{}\n", encoding="utf-8")

            (src / "index.md").write_text(
                "# The Pineroot Network\n\n"
                "**`LIBERTAS · COMMUNITAS · SCIENTIA`** · *Planted 2026*\n\n"
                "**Root access to your own identity.** A free network.\n\n"
                "<!-- internal comment -->\n"
                "## Overview\n\n"
                "Plain **bold** and *italic* text with `inline_code`.\n\n"
                "See [Foundation](foundation.md#charter-rules) and ![Logo](logo.png).\n\n"
                "Also see [Flake](../flake.nix) and [Specs](../specs/capabilities-v0.json).\n\n"
                "### Quickstart\n\n"
                "```mermaid\nflowchart TD\n    A --> B\n```\n\n"
                "```bash\necho hello\n```\n\n"
                "| Col A | Col B |\n|---|---|\n| 1 | 2 |\n\n"
                "- Item one\n- Item two\n\n"
                "1. Step one\n2. Step two\n\n"
                "> Quoted line\n\n"
                "---\n",
                encoding="utf-8",
            )
            (src / "foundation.md").write_text(
                "# Foundation\n\n"
                "## Charter rules\n\n"
                "Charter text.\n\n"
                "## Repeated\n\n"
                "First.\n\n"
                "## Repeated\n\n"
                "Second.\n",
                encoding="utf-8",
            )
            (src / "README.md").symlink_to("index.md")

            rc = main(["--src", str(src), "--out", str(out)])
            self.assertEqual(rc, 0)

            self.assertTrue((out / ".nojekyll").is_file())
            self.assertTrue((out / "site.css").is_file())
            self.assertTrue((out / "index.html").is_file())
            self.assertTrue((out / "foundation.html").is_file())
            self.assertFalse((out / "README.html").exists())

            index_html = (out / "index.html").read_text(encoding="utf-8")
            self.assertIn("<!DOCTYPE html>", index_html)
            self.assertIn('<meta charset="utf-8">', index_html)
            self.assertIn('<meta name="viewport" content="width=device-width, initial-scale=1">', index_html)
            self.assertIn("<title>The Pineroot Network: root access to your own identity</title>", index_html)
            self.assertRegex(index_html, r'<link rel="stylesheet" href="site\.css\?v=[0-9a-f]{8}">')
            self.assertIn('<div id="preamble" class="status"><nav class="site-nav">', index_html)
            self.assertIn('<header class="hero" id="the-pineroot-network">', index_html)
            self.assertIn('<main id="content" class="content">', index_html)
            self.assertIn('<nav id="table-of-contents" role="doc-toc">', index_html)
            self.assertIn("<h2>On this page</h2>", index_html)
            self.assertIn('<a href="#overview">Overview</a>', index_html)
            self.assertIn('<a href="#quickstart">Quickstart</a>', index_html)
            self.assertIn('<h2 id="overview">Overview</h2>', index_html)
            self.assertIn('<h3 id="quickstart">Quickstart</h3>', index_html)
            self.assertIn('<div id="postamble" class="status"><nav class="page-turn">', index_html)
            self.assertIn('<a class="after" href="foundation.html"><span>Next</span>Charter</a>', index_html)
            self.assertIn('<footer class="site-foot">', index_html)
            self.assertNotIn("internal comment", index_html)
            self.assertIn("<strong>bold</strong>", index_html)
            self.assertIn("<em>italic</em>", index_html)
            self.assertIn("<code>inline_code</code>", index_html)
            self.assertIn('<a href="foundation.html#charter-rules">Foundation</a>', index_html)
            self.assertIn(f'<a href="{SITE_SOURCE}/blob/main/flake.nix">Flake</a>', index_html)
            self.assertIn(f'<a href="{SITE_SOURCE}/blob/main/specs/capabilities-v0.json">Specs</a>', index_html)
            self.assertIn('<img src="logo.png" alt="Logo">', index_html)
            self.assertIn('<pre class="src src-mermaid">flowchart TD\n    A --&gt; B</pre>', index_html)
            self.assertIn(
                '<pre class="src src-bash"><code class="language-bash">echo hello</code></pre>',
                index_html,
            )
            self.assertIn("<table>", index_html)
            self.assertIn("<thead><tr><th>Col A</th><th>Col B</th></tr></thead>", index_html)
            self.assertIn("<tbody><tr><td>1</td><td>2</td></tr></tbody>", index_html)
            self.assertIn("<ul>\n<li>Item one</li>\n<li>Item two</li>\n</ul>", index_html)
            self.assertIn("<ol>\n<li>Step one</li>\n<li>Step two</li>\n</ol>", index_html)
            self.assertIn("<blockquote>\n<p>Quoted line</p>\n</blockquote>", index_html)
            self.assertIn("<hr>", index_html)

            foundation_html = (out / "foundation.html").read_text(encoding="utf-8")
            self.assertIn('<a href="foundation.html" aria-current="page">Charter</a>', foundation_html)
            self.assertIn('<a class="before" href="index.html"><span>Back</span>Home</a>', foundation_html)
            self.assertIn('<h2 id="repeated">Repeated</h2>', foundation_html)
            self.assertIn('<h2 id="repeated-1">Repeated</h2>', foundation_html)

    def test_root_relative_index_and_readme_symlink_rewriting(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            docs = tmp_path / "docs"
            out = tmp_path / "site"
            docs.mkdir()
            (tmp_path / "deploy").mkdir()
            (tmp_path / "deploy" / "README.md").write_text("# Deploy\n", encoding="utf-8")
            (tmp_path / "commonwealth").mkdir()
            (tmp_path / "commonwealth" / "README.md").write_text("# CW\n", encoding="utf-8")

            (docs / "index.md").write_text(
                "# Custom Index\n\n"
                "Read [Charter](docs/foundation.md#principles), "
                "[Deploy](deploy/README.md) and "
                "[CW](commonwealth/README.md).\n",
                encoding="utf-8",
            )
            (docs / "foundation.md").write_text(
                "# Foundation\n\n## Principles\n\nPrinciples.\n",
                encoding="utf-8",
            )
            (docs / "README.md").write_text(
                "# Roadmap\n\nReturn to [Front Page](../README.md).\n",
                encoding="utf-8",
            )
            (tmp_path / "README.md").symlink_to("docs/index.md")

            rc = main(["--src", str(docs), "--out", str(out)])
            self.assertEqual(rc, 0)

            index_html = (out / "index.html").read_text(encoding="utf-8")
            self.assertIn('<h1 class="title" id="custom-index">Custom Index</h1>', index_html)
            self.assertIn('<a href="foundation.html#principles">Charter</a>', index_html)
            self.assertIn(f'<a href="{SITE_SOURCE}/blob/main/deploy/README.md">Deploy</a>', index_html)
            self.assertIn(f'<a href="{SITE_SOURCE}/blob/main/commonwealth/README.md">CW</a>', index_html)

            readme_html = (out / "README.html").read_text(encoding="utf-8")
            self.assertIn('<a href="index.html">Front Page</a>', readme_html)

    def test_broken_heading_anchor_fails_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "docs"
            out = tmp_path / "site"
            src.mkdir()

            (src / "index.md").write_text(
                "# Home\n\nSee [Broken](foundation.md#nonexistent-heading).\n",
                encoding="utf-8",
            )
            (src / "foundation.md").write_text(
                "# Foundation\n\n## Real heading\n\nBody.\n",
                encoding="utf-8",
            )

            with self.assertRaises(ValueError):
                build_site(src, out, repo_root=tmp_path)
            self.assertEqual(main(["--src", str(src), "--out", str(out)]), 1)

        with self.assertRaises(ValueError):
            markdown_to_html_document("# Page\n\n[Missing](#nonexistent)\n", "Page")

    def test_github_slug_formatting(self):
        self.assertEqual(github_slug("Abstract (TL;DR)"), "abstract-tldr")
        self.assertEqual(
            github_slug("Keys, recovery and invites (`@commonwealth/charter`)"),
            "keys-recovery-and-invites-commonwealthcharter",
        )
        self.assertEqual(
            github_slug("1. Civic charter, [Fork](foundation.md)"),
            "1-civic-charter-fork",
        )

    def test_html_escaping_prevents_script_injection(self):
        md = (
            "# Title <script>alert(1)</script>\n\n"
            "Raw <script>alert('xss')</script> and `<script>inline</script>`.\n\n"
            "```html\n<script>fenced()</script>\n```\n"
        )
        html_doc = markdown_to_html_document(md, "fallback")
        self.assertNotIn("<script>", html_doc)
        self.assertIn("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;", html_doc)
        self.assertIn("<code>&lt;script&gt;inline&lt;/script&gt;</code>", html_doc)
        self.assertIn("&lt;script&gt;fenced()&lt;/script&gt;", html_doc)

    def test_empty_source_directory_exits_nonzero(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "empty_docs"
            out = tmp_path / "site"
            src.mkdir()

            rc = main(["--src", str(src), "--out", str(out)])
            self.assertEqual(rc, 1)

    def test_live_repo_docs_build_has_no_unresolved_local_md_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "site"
            rendered = build_site(REPO_ROOT / "docs", out, repo_root=REPO_ROOT)
            names = {path.name for path in rendered}
            expected = {
                "index.html",
                "README.html",
                "foundation.html",
                "architecture.html",
                "specifications.html",
                "security-and-drills.html",
                "future-legacy-services.html",
            }
            self.assertEqual(names, expected)
            self.assertTrue((out / ".nojekyll").is_file())
            self.assertTrue((out / "site.css").is_file())

            local_md_href_re = re.compile(r'href="([^"]*\.md(?:#[^"]*)?)"')
            for html_file in rendered:
                content = html_file.read_text(encoding="utf-8")
                self.assertIn('<nav class="site-nav">', content)
                self.assertIn('<footer class="site-foot">', content)
                for match in local_md_href_re.finditer(content):
                    href = match.group(1)
                    self.assertTrue(
                        href.startswith(f"{SITE_SOURCE}/blob/main/"),
                        f"Unrewritten local .md href {href!r} found in {html_file.name}",
                    )


if __name__ == "__main__":
    unittest.main()
