import html
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = REPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from build_docs_html import (
    PAGE_ART,
    SITE_SOURCE,
    _picture_html,
    build_site,
    github_slug,
    main,
    markdown_to_html_document,
)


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
            self.assertIn('<a class="after" href="foundation.html"><span>Next</span>Principles</a>', index_html)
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
            self.assertIn('<a href="foundation.html" aria-current="page">Principles</a>', foundation_html)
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


class SiteArtTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.out = Path(cls._tmp.name) / "site"
        cls.rendered = build_site(REPO_ROOT / "docs", cls.out, repo_root=REPO_ROOT)

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def _read(self, name: str) -> str:
        return (self.out / name).read_text(encoding="utf-8")

    def test_index_hero_art_has_light_and_dark_sources(self):
        index_html = self._read("index.html")
        self.assertIn('<picture class="hero-art">', index_html)
        self.assertIn('src="images/heroes/home-planted-2026.webp"', index_html)
        self.assertIn(
            '<source media="(prefers-color-scheme: dark)" srcset="images/heroes/dark/home-planted-2026.webp">',
            index_html,
        )

    def test_page_banners_sit_between_title_and_table_of_contents(self):
        for stem, art_path in PAGE_ART.items():
            if stem == "404":
                continue
            page_html = self._read(f"{stem}.html")
            self.assertIn('<header class="page-hero">', page_html)
            self.assertIn('<div class="page-hero-text">', page_html)
            self.assertIn('class="page-hero-lede page-lede-simple"', page_html, stem)
            self.assertIn('class="page-hero-lede page-lede-technical"', page_html, stem)
            self.assertIn('<figure class="page-banner"><picture class="page-banner-art">', page_html)
            self.assertIn(f'src="images/{art_path}"', page_html)
            dark_path = art_path.replace("/", "/dark/", 1)
            self.assertIn(f'srcset="images/{dark_path}"', page_html)
            banner_pos = page_html.index('<figure class="page-banner">')
            self.assertGreater(banner_pos, page_html.index('<h1 class="title"'))
            self.assertLess(banner_pos, page_html.index('id="table-of-contents"'), stem)

    def test_seal_appears_in_every_footer_without_duplicate_body_seal(self):
        foundation_html = self._read("foundation.html")
        self.assertNotIn('class="charter-close"', foundation_html)
        self.assertNotIn('class="charter-seal"', foundation_html)
        self.assertIn("Deep roots. Your keys.", foundation_html)
        for name in ("index.html", "foundation.html", "architecture.html"):
            page_html = self._read(name)
            foot = page_html[page_html.index('<footer class="site-foot">'):]
            self.assertIn('<picture class="foot-seal">', foot, name)
            self.assertIn('src="images/brand/seal.webp"', foot, name)
            self.assertIn('srcset="images/brand/seal-dark.webp"', foot, name)

    def test_wordmark_follows_table_of_contents_items(self):
        page_html = self._read("foundation.html")
        toc = page_html[page_html.index('id="table-of-contents"'):page_html.index("</nav>", page_html.index('id="table-of-contents"'))]
        self.assertIn('<a class="toc-wordmark" href="index.html"><picture class="toc-wordmark-art">', toc)
        self.assertIn('srcset="images/brand/wordmark-dark.webp"', toc)
        self.assertGreater(toc.index("toc-wordmark"), toc.index("</ul>"))

    def test_foundation_heading_spots(self):
        foundation_html = self._read("foundation.html")
        simple_layer = re.search(
            r'<div class="doc-layer layer-simple">(.*?)</div>\s*<div class="doc-layer layer-technical">',
            foundation_html,
            re.S,
        )[1]
        tech_layer = foundation_html[foundation_html.index('<div class="doc-layer layer-technical">') :]

        self.assertEqual(simple_layer.count('<picture class="spot">'), 3)
        self.assertEqual(tech_layer.count('<picture class="spot">'), 3)
        for picture in re.findall(r'<picture class="spot">.*?</picture>', foundation_html):
            self.assertIn('<source media="(prefers-color-scheme: dark)"', picture)

        for expected in ("spots/pillar-charter.webp", "spots/pillar-keys.webp", "spots/rule-two-ways.webp"):
            self.assertIn(f'src="images/{expected}"', simple_layer)
            self.assertIn(f'src="images/{expected}"', tech_layer)

        self.assertGreater(
            tech_layer.index('<picture class="spot">'),
            tech_layer.index('id="who-we-are"'),
        )
        self.assertLess(
            tech_layer.index('<picture class="spot">'),
            tech_layer.index('id="five-sovereignty-pillars"'),
        )

    def test_every_page_has_icons_social_card_theme_and_brand(self):
        pages = list(self.rendered) + [self.out / "404.html"]
        for html_file in pages:
            page_html = html_file.read_text(encoding="utf-8")
            with self.subTest(page=html_file.name):
                self.assertIn('<link rel="icon" href="images/brand/favicon/favicon.svg" type="image/svg+xml">', page_html)
                self.assertIn('<link rel="icon" href="images/brand/favicon/favicon.ico" sizes="48x48">', page_html)
                self.assertIn(
                    '<link rel="apple-touch-icon" href="images/brand/favicon/apple-touch-icon.png">', page_html
                )
                self.assertIn('<link rel="manifest" href="site.webmanifest">', page_html)
                self.assertRegex(page_html, r'<meta property="og:image" content="https://pineroot\.net/images/[^"]+\.png">')
                self.assertIn('<meta name="twitter:card" content="summary_large_image">', page_html)
                self.assertIn(
                    '<meta name="theme-color" content="#2d3a33" media="(prefers-color-scheme: dark)">', page_html
                )
                self.assertIn('class="brand-mark"', page_html)
                self.assertIn('class="foot-forest"', page_html)

    def test_share_tags_are_unique_per_page_and_point_at_real_cards(self):
        pages = list(self.rendered) + [self.out / "404.html"]
        seen_desc, seen_image = {}, {}
        for html_file in pages:
            page_html = html_file.read_text(encoding="utf-8")
            desc = re.search(r'<meta name="description" content="([^"]+)">', page_html)[1]
            image = re.search(r'<meta property="og:image" content="https://pineroot\.net/([^"]+)">', page_html)[1]
            with self.subTest(page=html_file.name):
                self.assertNotIn(desc, seen_desc, f"same description as {seen_desc.get(desc)}")
                self.assertNotIn(image, seen_image, f"same og:image as {seen_image.get(image)}")
                self.assertLessEqual(len(html.unescape(desc)), 160)
                self.assertIn(f'<meta property="og:description" content="{desc}">', page_html)
                self.assertIn(f'<meta name="twitter:image" content="https://pineroot.net/{image}">', page_html)
                self.assertIn('<meta name="twitter:image:alt" content="', page_html)
                self.assertTrue((self.out / image).is_file(), image)
            seen_desc[desc] = seen_image[image] = html_file.name

    def test_root_favicon_and_web_manifest(self):
        self.assertTrue((self.out / "favicon.ico").is_file())
        manifest = json.loads(self._read("site.webmanifest"))
        self.assertEqual(manifest["short_name"], "Pineroot")
        for icon in manifest["icons"]:
            self.assertTrue((self.out / icon["src"].lstrip("/")).is_file(), icon["src"])

    def test_readme_only_art_stays_off_the_site(self):
        index_html = self._read("index.html")
        self.assertNotIn("readme-only", index_html)
        self.assertNotIn("home-planted-2026-wide", index_html)
        self.assertNotIn('alt="The Pineroot Network" width="420"', index_html)
        self.assertIn("<title>The Pineroot Network: root access to your own identity</title>", index_html)
        readme = (REPO_ROOT / "docs" / "index.md").read_text(encoding="utf-8")
        self.assertIn("images/heroes/home-planted-2026-wide.webp", readme)
        self.assertIn("images/brand/seal.webp", readme)

    def test_not_found_page(self):
        not_found_html = self._read("404.html")
        self.assertIn('<base href="/">', not_found_html)
        self.assertIn('src="images/decor/404-lost-in-the-pines.webp"', not_found_html)
        self.assertIn('srcset="images/decor/dark/404-lost-in-the-pines.webp"', not_found_html)
        self.assertNotIn("This page in Markdown", not_found_html)
        for html_file in self.rendered:
            self.assertNotIn(
                'href="404.html"',
                html_file.read_text(encoding="utf-8"),
                f"{html_file.name} links to 404.html",
            )

    def test_favicon_ico_is_copied(self):
        self.assertTrue((self.out / "images" / "brand" / "favicon" / "favicon.ico").is_file())

    def test_site_css_uses_pine_black_palette_and_art(self):
        site_css = self._read("site.css")
        for needle in ("#2d3a33", "paper-tile-dark.webp", "footer-forest.webp", "position: sticky;"):
            self.assertIn(needle, site_css)
        self.assertNotIn("position: fixed", site_css)
        for old_color in ("#1b1a2c", "#252439", "#3a3852", "#b7afc3", "#2a2733", "#5e5869"):
            self.assertNotIn(old_color, site_css)

    def test_rendering_without_manifest_skips_art(self):
        page_html = markdown_to_html_document("# T\n\nText.\n", "T")
        self.assertEqual(page_html.count("<picture"), 1)
        self.assertNotIn("<picture class=", page_html)
        self.assertEqual(_picture_html({}, "x.webp", css_class="spot"), "")

    def test_build_without_images_has_no_page_banner(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "docs"
            out = Path(tmp) / "site"
            src.mkdir()
            (src / "foundation.md").write_text("# Foundation\n\n## Charter rules\n\nBody.\n", encoding="utf-8")
            rendered = build_site(src, out, repo_root=Path(tmp))
            self.assertEqual([path.name for path in rendered], ["foundation.html"])
            self.assertNotIn('class="page-banner"', (out / "foundation.html").read_text(encoding="utf-8"))

    def test_dual_layer_overview_and_technical_modes_on_every_site_page(self):
        self.assertTrue((self.out / "site-mode.js").is_file())
        id_attr_re = re.compile(r'\bid="([^"]+)"')
        for html_file in self.rendered:
            page_html = html_file.read_text(encoding="utf-8")
            with self.subTest(page=html_file.name):
                self.assertIn('class="reading-mode-bar"', page_html)
                self.assertIn('id="mode-overview"', page_html)
                self.assertIn('id="mode-technical"', page_html)
                self.assertIn('class="doc-layer layer-simple"', page_html)
                self.assertIn('class="doc-layer layer-technical"', page_html)
                self.assertIn('class="toc-simple"', page_html)
                self.assertIn('class="toc-technical"', page_html)
                self.assertRegex(page_html, r'<script src="site-mode\.js\?v=[0-9a-f]{8}"></script>')

                ids = id_attr_re.findall(page_html)
                duplicates = {item for item in ids if ids.count(item) > 1}
                self.assertEqual(duplicates, set(), f"Duplicate HTML id attributes in {html_file.name}: {duplicates}")


if __name__ == "__main__":
    unittest.main()
