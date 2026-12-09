#!/usr/bin/env python3
"""Build static HTML5 pages from Markdown files using only the Python 3 standard library."""

import argparse
import html
import re
import sys
from pathlib import Path

FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
ATX_HEADING_RE = re.compile(r"^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$")
HR_RE = re.compile(r"^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$")
BLOCKQUOTE_RE = re.compile(r"^ {0,3}> ?(.*)$")
UL_ITEM_RE = re.compile(r"^ {0,3}[-*+] +(.*)$")
OL_ITEM_RE = re.compile(r"^ {0,3}\d+[.)] +(.*)$")
TABLE_SEP_RE = re.compile(r"^ {0,3}\|?(?:\s*:?-{1,}:?\s*\|)+\s*:?-{1,}:?\s*\|?\s*$")
SINGLE_COL_TABLE_SEP_RE = re.compile(r"^ {0,3}\|\s*:?-{1,}:?\s*\|\s*$")


def _strip_html_comments_outside_fences(markdown: str) -> str:
    """Strip HTML comments outside fenced code blocks and inline code spans."""
    out_lines = []
    fence = ""
    in_comment = False

    for line in markdown.splitlines():
        if fence:
            out_lines.append(line)
            marker = FENCE_RE.match(line)
            if marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence) and not marker[2].strip():
                fence = ""
            continue

        marker = FENCE_RE.match(line)
        if not in_comment and marker:
            fence = marker[1]
            out_lines.append(line)
            continue

        buf = []
        i = 0
        n = len(line)
        while i < n:
            if in_comment:
                end = line.find("-->", i)
                if end == -1:
                    i = n
                    break
                in_comment = False
                i = end + 3
                continue

            if line[i] == "`":
                ticks = 0
                while i + ticks < n and line[i + ticks] == "`":
                    ticks += 1
                close = line.find("`" * ticks, i + ticks)
                if close != -1:
                    buf.append(line[i : close + ticks])
                    i = close + ticks
                    continue
                buf.append(line[i : i + ticks])
                i += ticks
                continue

            if line.startswith("<!--", i):
                end = line.find("-->", i + 4)
                if end == -1:
                    in_comment = True
                    i = n
                    break
                i = end + 3
                continue

            buf.append(line[i])
            i += 1

        cleaned = "".join(buf)
        if not in_comment or cleaned.strip():
            out_lines.append(cleaned)

    return "\n".join(out_lines)


def _find_matching_bracket(text: str, start: int, open_ch: str, close_ch: str) -> int:
    depth = 0
    i = start
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == "\\" and i + 1 < n:
            i += 2
            continue
        if ch == "`":
            ticks = 0
            while i + ticks < n and text[i + ticks] == "`":
                ticks += 1
            close = text.find("`" * ticks, i + ticks)
            if close != -1:
                i = close + ticks
                continue
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _parse_link_dest(text: str, start: int):
    """Parse `(href)` or `(href "title")` starting at '('; return (href, title, end_idx) or None."""
    n = len(text)
    if start >= n or text[start] != "(":
        return None
    i = start + 1
    while i < n and text[i].isspace():
        i += 1
    if i >= n:
        return None

    if text[i] == "<":
        end_angle = text.find(">", i + 1)
        if end_angle == -1:
            return None
        href = text[i + 1 : end_angle]
        i = end_angle + 1
    else:
        dest_chars = []
        paren_depth = 0
        while i < n:
            ch = text[i]
            if ch == "\\" and i + 1 < n:
                dest_chars.append(text[i + 1])
                i += 2
                continue
            if ch == "(":
                paren_depth += 1
                dest_chars.append(ch)
                i += 1
                continue
            if ch == ")":
                if paren_depth == 0:
                    break
                paren_depth -= 1
                dest_chars.append(ch)
                i += 1
                continue
            if ch.isspace():
                break
            dest_chars.append(ch)
            i += 1
        href = "".join(dest_chars)

    while i < n and text[i].isspace():
        i += 1

    title = ""
    if i < n and text[i] in ('"', "'"):
        quote = text[i]
        i += 1
        title_chars = []
        while i < n and text[i] != quote:
            if text[i] == "\\" and i + 1 < n:
                title_chars.append(text[i + 1])
                i += 2
                continue
            title_chars.append(text[i])
            i += 1
        if i >= n:
            return None
        i += 1
        title = "".join(title_chars)
        while i < n and text[i].isspace():
            i += 1

    if i < n and text[i] == ")":
        return href, title, i
    return None


def _find_closing_delim(text: str, start: int, delim: str) -> int:
    """Find closing `*` or `**` outside inline code spans."""
    i = start
    n = len(text)
    dlen = len(delim)
    while i < n:
        if text[i] == "\\" and i + 1 < n:
            i += 2
            continue
        if text[i] == "`":
            ticks = 0
            while i + ticks < n and text[i + ticks] == "`":
                ticks += 1
            close = text.find("`" * ticks, i + ticks)
            if close != -1:
                i = close + ticks
                continue
        if text.startswith(delim, i):
            if dlen == 1 and text.startswith("**", i):
                i += 2
                continue
            if i > start and not text[i - 1].isspace():
                return i
        i += 1
    return -1


def render_inline(text: str) -> str:
    """Render inline Markdown (code spans, images, links, bold, italic) to safe HTML5."""
    out = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]

        if ch == "\\" and i + 1 < n and not text[i + 1].isalnum():
            out.append(html.escape(text[i + 1], quote=True))
            i += 2
            continue

        if ch == "`":
            ticks = 0
            while i + ticks < n and text[i + ticks] == "`":
                ticks += 1
            close = text.find("`" * ticks, i + ticks)
            if close != -1:
                code = text[i + ticks : close]
                if len(code) >= 2 and code.startswith(" ") and code.endswith(" ") and code.strip():
                    code = code[1:-1]
                out.append(f"<code>{html.escape(code, quote=True)}</code>")
                i = close + ticks
                continue
            out.append("`" * ticks)
            i += ticks
            continue

        if ch == "!" and i + 1 < n and text[i + 1] == "[":
            close_br = _find_matching_bracket(text, i + 1, "[", "]")
            if close_br != -1:
                parsed = _parse_link_dest(text, close_br + 1)
                if parsed is not None:
                    src, title, end_p = parsed
                    alt = text[i + 2 : close_br]
                    title_attr = f' title="{html.escape(title, quote=True)}"' if title else ""
                    out.append(
                        f'<img src="{html.escape(src, quote=True)}" alt="{html.escape(alt, quote=True)}"{title_attr}>'
                    )
                    i = end_p + 1
                    continue

        if ch == "[":
            close_br = _find_matching_bracket(text, i, "[", "]")
            if close_br != -1:
                parsed = _parse_link_dest(text, close_br + 1)
                if parsed is not None:
                    href, title, end_p = parsed
                    label_html = render_inline(text[i + 1 : close_br])
                    title_attr = f' title="{html.escape(title, quote=True)}"' if title else ""
                    out.append(f'<a href="{html.escape(href, quote=True)}"{title_attr}>{label_html}</a>')
                    i = end_p + 1
                    continue

        if text.startswith("**", i) and i + 2 < n and not text[i + 2].isspace():
            close = _find_closing_delim(text, i + 2, "**")
            if close != -1:
                out.append(f"<strong>{render_inline(text[i + 2 : close])}</strong>")
                i = close + 2
                continue

        if ch == "*" and not text.startswith("**", i) and i + 1 < n and not text[i + 1].isspace():
            close = _find_closing_delim(text, i + 1, "*")
            if close != -1:
                out.append(f"<em>{render_inline(text[i + 1 : close])}</em>")
                i = close + 1
                continue

        out.append(html.escape(ch, quote=True))
        i += 1

    return "".join(out)


def _split_table_row(line: str) -> list[str]:
    stripped = line.strip()
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|") and not stripped.endswith("\\|"):
        stripped = stripped[:-1]

    cells = []
    buf = []
    i = 0
    n = len(stripped)
    while i < n:
        if stripped[i] == "\\" and i + 1 < n and stripped[i + 1] == "|":
            buf.append("|")
            i += 2
            continue
        if stripped[i] == "`":
            ticks = 0
            while i + ticks < n and stripped[i + ticks] == "`":
                ticks += 1
            close = stripped.find("`" * ticks, i + ticks)
            if close != -1:
                buf.append(stripped[i : close + ticks])
                i = close + ticks
                continue
        if stripped[i] == "|":
            cells.append("".join(buf).strip())
            buf = []
            i += 1
            continue
        buf.append(stripped[i])
        i += 1
    cells.append("".join(buf).strip())
    return cells


def _is_table_start(lines: list[str], idx: int) -> bool:
    if idx + 1 >= len(lines):
        return False
    if "|" not in lines[idx]:
        return False
    sep = lines[idx + 1]
    return bool(TABLE_SEP_RE.match(sep) or SINGLE_COL_TABLE_SEP_RE.match(sep))


def _is_block_starter(lines: list[str], idx: int) -> bool:
    line = lines[idx]
    if not line.strip():
        return True
    if FENCE_RE.match(line) or ATX_HEADING_RE.match(line) or HR_RE.match(line):
        return True
    if BLOCKQUOTE_RE.match(line) or UL_ITEM_RE.match(line) or OL_ITEM_RE.match(line):
        return True
    if _is_table_start(lines, idx):
        return True
    return False


def _render_list_item(item_lines: list[str]) -> str:
    # Split on blank lines to preserve multi-paragraph items cleanly
    chunks = []
    current = []
    for line in item_lines:
        if not line.strip():
            if current:
                chunks.append(current)
                current = []
        else:
            current.append(line.strip())
    if current:
        chunks.append(current)

    if len(chunks) <= 1:
        text = " ".join(chunks[0]) if chunks else ""
        return f"<li>{render_inline(text)}</li>"

    inner = "".join(f"<p>{render_inline(' '.join(chunk))}</p>" for chunk in chunks)
    return f"<li>{inner}</li>"


def render_blocks(lines: list[str]) -> str:
    """Render Markdown lines (with comments already stripped outside fences) into HTML5 blocks."""
    blocks = []
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue

        fence_match = FENCE_RE.match(line)
        if fence_match:
            fence = fence_match[1]
            info = fence_match[2].strip()
            lang = info.split()[0] if info else ""
            code_lines = []
            i += 1
            while i < n:
                close_match = FENCE_RE.match(lines[i])
                if (
                    close_match
                    and close_match[1][0] == fence[0]
                    and len(close_match[1]) >= len(fence)
                    and not close_match[2].strip()
                ):
                    i += 1
                    break
                code_lines.append(lines[i])
                i += 1
            escaped_code = html.escape("\n".join(code_lines), quote=False)
            if lang.lower() == "mermaid":
                blocks.append(f'<pre class="mermaid">{escaped_code}</pre>')
            elif lang:
                blocks.append(f'<pre><code class="language-{html.escape(lang, quote=True)}">{escaped_code}</code></pre>')
            else:
                blocks.append(f"<pre><code>{escaped_code}</code></pre>")
            continue

        heading_match = ATX_HEADING_RE.match(line)
        if heading_match:
            level = len(heading_match[1])
            heading_text = (heading_match[2] or "").strip()
            heading_text = re.sub(r"[ \t]+#+$", "", heading_text).strip()
            blocks.append(f"<h{level}>{render_inline(heading_text)}</h{level}>")
            i += 1
            continue

        if HR_RE.match(line):
            blocks.append("<hr>")
            i += 1
            continue

        if BLOCKQUOTE_RE.match(line):
            quote_lines = []
            while i < n:
                qm = BLOCKQUOTE_RE.match(lines[i])
                if not qm:
                    break
                quote_lines.append(qm[1])
                i += 1
            inner_html = render_blocks(quote_lines)
            blocks.append(f"<blockquote>\n{inner_html}\n</blockquote>" if inner_html else "<blockquote></blockquote>")
            continue

        if _is_table_start(lines, i):
            headers = _split_table_row(lines[i])
            col_count = len(headers)
            i += 2
            body_rows = []
            while i < n and lines[i].strip() and "|" in lines[i] and not FENCE_RE.match(lines[i]):
                row = _split_table_row(lines[i])
                if len(row) < col_count:
                    row.extend([""] * (col_count - len(row)))
                body_rows.append(row[:col_count])
                i += 1
            ths = "".join(f"<th>{render_inline(cell)}</th>" for cell in headers)
            trs = "".join(
                "<tr>" + "".join(f"<td>{render_inline(cell)}</td>" for cell in row) + "</tr>"
                for row in body_rows
            )
            blocks.append(
                f"<table>\n<thead><tr>{ths}</tr></thead>\n<tbody>{trs}</tbody>\n</table>"
            )
            continue

        ul_match = UL_ITEM_RE.match(line)
        ol_match = OL_ITEM_RE.match(line)
        if ul_match or ol_match:
            is_ordered = bool(ol_match)
            item_re = OL_ITEM_RE if is_ordered else UL_ITEM_RE
            tag = "ol" if is_ordered else "ul"
            items = []

            while i < n:
                m = item_re.match(lines[i])
                if not m:
                    break
                item_lines = [m[1]]
                i += 1
                while i < n:
                    cur = lines[i]
                    if not cur.strip():
                        # Look ahead across blank line(s) for indented continuation or next same-kind item
                        k = i + 1
                        while k < n and not lines[k].strip():
                            k += 1
                        if k < n and (cur := lines[k]) and (
                            cur.startswith(("  ", "\t")) or item_re.match(cur)
                        ):
                            if cur.startswith(("  ", "\t")):
                                item_lines.append("")
                                i = k
                                continue
                            i = k
                            break
                        i = k
                        break
                    if item_re.match(cur):
                        break
                    if cur.startswith(("  ", "\t")):
                        item_lines.append(cur.lstrip(" \t"))
                        i += 1
                        continue
                    if _is_block_starter(lines, i):
                        break
                    item_lines.append(cur)
                    i += 1
                items.append(_render_list_item(item_lines))

            blocks.append(f"<{tag}>\n" + "\n".join(items) + f"\n</{tag}>")
            continue

        para_lines = [line.strip()]
        i += 1
        while i < n and not _is_block_starter(lines, i):
            para_lines.append(lines[i].strip())
            i += 1
        blocks.append(f"<p>{render_inline(' '.join(para_lines))}</p>")

    return "\n".join(blocks)


def _extract_title(lines: list[str], fallback: str) -> str:
    fence = ""
    for line in lines:
        fence_match = FENCE_RE.match(line)
        if fence:
            if (
                fence_match
                and fence_match[1][0] == fence[0]
                and len(fence_match[1]) >= len(fence)
                and not fence_match[2].strip()
            ):
                fence = ""
            continue
        if fence_match:
            fence = fence_match[1]
            continue
        heading_match = ATX_HEADING_RE.match(line)
        if heading_match and len(heading_match[1]) == 1:
            raw = (heading_match[2] or "").strip()
            raw = re.sub(r"[ \t]+#+$", "", raw).strip()
            if raw:
                return re.sub(r"<[^>]+>", "", render_inline(raw))
    return fallback


def markdown_to_html_document(markdown: str, fallback_title: str) -> str:
    """Convert a Markdown document into a standalone semantic HTML5 page."""
    cleaned = _strip_html_comments_outside_fences(markdown)
    lines = cleaned.splitlines()
    title_html = html.escape(html.unescape(_extract_title(lines, fallback_title)), quote=False)
    body_html = render_blocks(lines)
    return (
        "<!DOCTYPE html>\n"
        '<html lang="en">\n'
        "<head>\n"
        '<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>{title_html}</title>\n"
        "</head>\n"
        "<body>\n"
        "<main>\n"
        f"{body_html}\n"
        "</main>\n"
        "</body>\n"
        "</html>\n"
    )


def build_site(src_dir: Path, out_dir: Path) -> list[Path]:
    """Render all non-symlink-duplicate Markdown files in src_dir into out_dir."""
    src_resolved = src_dir.resolve()
    if not src_resolved.is_dir():
        raise FileNotFoundError(f"Source directory does not exist: {src_dir}")

    out_dir.mkdir(parents=True, exist_ok=True)
    rendered: list[Path] = []

    for path in sorted(src_dir.rglob("*.md")):
        if path.is_symlink():
            try:
                target = path.resolve(strict=True)
            except OSError:
                target = None
            if target is not None and target.is_relative_to(src_resolved) and target.suffix.lower() == ".md":
                continue

        if not path.is_file():
            continue

        rel = path.relative_to(src_dir)
        dest = out_dir / rel.with_suffix(".html")
        dest.parent.mkdir(parents=True, exist_ok=True)
        md_text = path.read_text(encoding="utf-8")
        html_doc = markdown_to_html_document(md_text, path.stem)
        dest.write_text(html_doc, encoding="utf-8")
        rendered.append(dest)

    (out_dir / ".nojekyll").write_text("", encoding="utf-8")
    return rendered


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Build static HTML5 documentation pages.")
    parser.add_argument("--src", default="docs", help="Source directory containing Markdown files (default: docs)")
    parser.add_argument("--out", required=True, help="Output directory for generated HTML5 site")
    args = parser.parse_args(argv)

    rendered = build_site(Path(args.src), Path(args.out))
    if not rendered:
        print(f"No Markdown files rendered from {args.src}.", file=sys.stderr)
        return 1

    print(f"Rendered {len(rendered)} HTML page(s) to {args.out}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
