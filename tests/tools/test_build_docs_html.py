import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = REPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from build_docs_html import build_site, main, markdown_to_html_document


class BuildDocsHtmlTests(unittest.TestCase):
    def test_symlink_skip_and_html_output_structure(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "docs"
            out = tmp_path / "site"
            src.mkdir()

            (src / "index.md").write_text(
                "# The Pineroot Network\n\n"
                "<!-- internal comment -->\n"
                "Plain **bold** and *italic* text with `inline_code`.\n\n"
                "See [Foundation](foundation.md) and ![Logo](logo.png).\n\n"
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
                "# Foundation\n\nCharter text.\n",
                encoding="utf-8",
            )
            (src / "README.md").symlink_to("index.md")

            rc = main(["--src", str(src), "--out", str(out)])
            self.assertEqual(rc, 0)

            self.assertTrue((out / ".nojekyll").is_file())
            self.assertTrue((out / "index.html").is_file())
            self.assertTrue((out / "foundation.html").is_file())
            self.assertFalse((out / "README.html").exists())

            index_html = (out / "index.html").read_text(encoding="utf-8")
            self.assertIn("<!DOCTYPE html>", index_html)
            self.assertIn('<meta charset="utf-8">', index_html)
            self.assertIn('<meta name="viewport" content="width=device-width, initial-scale=1">', index_html)
            self.assertIn("<title>The Pineroot Network</title>", index_html)
            self.assertIn("<main>", index_html)
            self.assertIn("</main>", index_html)
            self.assertNotIn("internal comment", index_html)
            self.assertIn("<strong>bold</strong>", index_html)
            self.assertIn("<em>italic</em>", index_html)
            self.assertIn("<code>inline_code</code>", index_html)
            self.assertIn('<a href="foundation.md">Foundation</a>', index_html)
            self.assertIn('<img src="logo.png" alt="Logo">', index_html)
            self.assertIn('<pre class="mermaid">flowchart TD\n    A --&gt; B</pre>', index_html)
            self.assertIn('<pre><code class="language-bash">echo hello</code></pre>', index_html)
            self.assertIn("<table>", index_html)
            self.assertIn("<thead><tr><th>Col A</th><th>Col B</th></tr></thead>", index_html)
            self.assertIn("<tbody><tr><td>1</td><td>2</td></tr></tbody>", index_html)
            self.assertIn("<ul>\n<li>Item one</li>\n<li>Item two</li>\n</ul>", index_html)
            self.assertIn("<ol>\n<li>Step one</li>\n<li>Step two</li>\n</ol>", index_html)
            self.assertIn("<blockquote>\n<p>Quoted line</p>\n</blockquote>", index_html)
            self.assertIn("<hr>", index_html)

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

    def test_live_repo_docs_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "site"
            rendered = build_site(REPO_ROOT / "docs", out)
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


if __name__ == "__main__":
    unittest.main()
