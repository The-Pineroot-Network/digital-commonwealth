"""Check that relative Markdown destinations resolve within the repository."""

import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit


DESTINATION = (
    r"(?:<(?P<angled>[^<>\n]+)>|(?P<plain>(?:\\[^\n]|[^\s()\\<>]|\([^\s()]*\))+))"
)
INLINE_LINK = re.compile(r"(?<!\\)\[[^\]\n]*\]\(\s*" + DESTINATION + r"(?=[\s)])")
REFERENCE = re.compile(r"^ {0,3}\[[^\]\n]+\]:\s*" + DESTINATION)
INLINE_CODE = re.compile(r"(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)")
FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
SIMPLE_BEGIN = re.compile(r"^([ \t]*<!--\s*BEGIN:\s*SIMPLE[ \t]*)$", re.MULTILINE)
SIMPLE_END = re.compile(r"^([ \t]*END:\s*SIMPLE\s*-->[ \t]*)$", re.MULTILINE)
COMMENT = re.compile(r"<!--.*?(?:-->|\Z)", re.DOTALL)
ESCAPE = re.compile(r"\\([^\w\s])")


def destinations(markdown):
    markdown = SIMPLE_BEGIN.sub(lambda match: " " * len(match[1]), markdown)
    markdown = SIMPLE_END.sub(lambda match: " " * len(match[1]), markdown)
    markdown = COMMENT.sub(lambda match: re.sub(r"[^\n]", " ", match[0]), markdown)
    fence = ""
    for number, line in enumerate(markdown.splitlines(), start=1):
        marker = FENCE.match(line)
        if fence:
            if marker and marker[1].startswith(fence) and not marker[2].strip():
                fence = ""
            continue
        if marker:
            fence = marker[1]
            continue
        if line.startswith(("    ", "\t")):
            continue

        line = INLINE_CODE.sub(lambda match: " " * len(match[0]), line)
        reference = REFERENCE.match(line)
        matches = (reference,) if reference else INLINE_LINK.finditer(line)
        for match in matches:
            yield number, ESCAPE.sub(r"\1", match["angled"] or match["plain"])


def broken_links(root):
    files = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.md"],
        cwd=root,
    )
    for name in sorted(set(files.split(b"\0")) - {b""}):
        source = root / os.fsdecode(name)
        if not source.is_file():
            continue
        for number, destination in destinations(source.read_text(encoding="utf-8")):
            try:
                url = urlsplit(destination)
                path = unquote(url.path)
                if url.scheme or url.netloc or not path or path.startswith("/"):
                    continue
                target = (source.parent / path).resolve()
                if target.is_relative_to(root) and target.exists():
                    continue
                if (
                    (root / "README.md").is_symlink()
                    and source.resolve() == (root / "README.md").resolve()
                ):
                    target = (root / path).resolve()
                    if target.is_relative_to(root) and target.exists():
                        continue
            except (OSError, RuntimeError, ValueError):
                pass
            yield f"{source.relative_to(root)}:{number}: unresolved link {destination!r}"


def main():
    root = Path(__file__).resolve().parents[2]
    errors = list(broken_links(root))
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print("Relative Markdown links resolve.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
