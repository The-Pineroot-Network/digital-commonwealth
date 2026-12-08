import subprocess
import tempfile
import unittest
from pathlib import Path

from check_markdown_links import broken_links, destinations


class MarkdownLinkTests(unittest.TestCase):
    def test_links_in_prose_and_reference_definitions(self):
        markdown = """\
[one](../one.md#section) and ![two](<assets/two words.png> "Title")
[Three]: target_(draft).md "A title"
`[example](missing.md)`
<!-- [comment](missing.md)
[comment](missing.md) -->
~~~markdown
[fenced example](missing.md)
~~~
    [indented example](missing.md)
[final `example`](four.md) and [label]`code`(missing.md)
"""
        self.assertEqual(
            list(destinations(markdown)),
            [
                (1, "../one.md#section"),
                (1, "assets/two words.png"),
                (2, "target_(draft).md"),
                (10, "four.md"),
            ],
        )

    def test_check_reports_missing_paths_in_nested_documents(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            subprocess.run(["git", "init", "--quiet"], cwd=root, check=True)
            (root / "one document.md").touch()
            (root / "docs").mkdir()
            (root / "docs" / "source.md").write_text(
                "[valid](../one%20document.md?query#section)\n"
                "[directory](../docs/)\n"
                "[external](https://example.org/missing.md)\n"
                "[local anchor](#example)\n"
                "[missing](../missing.md#section)\n",
                encoding="utf-8",
            )
            self.assertEqual(
                list(broken_links(root)),
                ["docs/source.md:5: unresolved link '../missing.md#section'"],
            )


if __name__ == "__main__":
    unittest.main()
