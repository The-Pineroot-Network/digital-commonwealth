#!/usr/bin/env python3
"""Build The Pineroot Network static HTML5 documentation site using Python 3 stdlib."""

import argparse
import hashlib
import html
import json
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import unquote

SITE_SOURCE = "https://github.com/The-Pineroot-Network/digital-commonwealth"
SITE_ORG_URL = "https://github.com/The-Pineroot-Network"
SITE_URL = "https://pineroot.net/"
SITE_NAME = "The Pineroot Network"

SITE_PAGES: list[tuple[str, str]] = [
    ("index", "Home"),
    ("foundation", "Principles"),
    ("architecture", "Architecture"),
    ("specifications", "Specifications"),
    ("security-and-drills", "Security"),
    ("future-legacy-services", "Gatehouse"),
    ("README", "Roadmap"),
]

SITE_MENU: list[str] = [stem for stem, _ in SITE_PAGES if stem != "index"]

STATIC_ASSET_EXTS = {".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif", ".ico", ".css"}

PAGE_ART: dict[str, str] = {
    "foundation": "heroes/charter-writing-desk-wide.webp",
    "architecture": "heroes/network-signal-lanterns-wide.webp",
    "specifications": "heroes/fork-seedling-wide.webp",
    "security-and-drills": "heroes/keys-kite-and-key-wide.webp",
    "future-legacy-services": "heroes/mail-post-rider-wide.webp",
    "README": "heroes/fellowship-campfire-wide.webp",
    "404": "decor/404-lost-in-the-pines.webp",
}

INDEX_HERO_ART = "heroes/home-planted-2026.webp"
SEAL_ART = "brand/seal.webp"
WORDMARK_ART = "brand/wordmark.webp"

# Per-page share metadata: the description for search and link previews, and the
# 1200x630 social card (images/social/, made from each page's painting).
PAGE_SOCIAL: dict[str, tuple[str, str]] = {
    "index": (
        "Pineroot is an invitation-only, noncommercial peer-to-peer digital commonwealth. "
        "Members hold their own keys and talk directly with end-to-end encryption.",
        "decor/social-card.png",
    ),
    "foundation": (
        "Pineroot principles and governance: five sovereignty pillars, three operating rules and "
        "every member's right to fork the network with one command.",
        "social/foundation.png",
    ),
    "architecture": (
        "How Pineroot runs: a four-layer Holepunch stack on regional Linux bootstrap hosts "
        "and an outbound-only mirror, built without central servers.",
        "social/architecture.png",
    ),
    "specifications": (
        "Pineroot wire formats: the Ed25519 and X25519 key lifecycle, the 1-of-1 to 2-of-3 "
        "steward ledger, --fork-from and eight app capabilities.",
        "social/specifications.png",
    ),
    "security-and-drills": (
        "The Pineroot security model: trust boundaries, Sybil resistance and four survival "
        "drills that prove the network outlives any host or founder.",
        "social/security-and-drills.png",
    ),
    "future-legacy-services": (
        "The pineroot.net gatehouse and you@pineroot.net mail bridge: outside mail is encrypted "
        "in memory to the member's X25519 key, with zero plaintext on disk.",
        "social/future-legacy-services.png",
    ),
    "README": (
        "The Pineroot documentation map: every document, the current test baseline and the "
        "active roadmap for builders and operators.",
        "social/README.png",
    ),
    "404": (
        "This trail leads nowhere. Every sign points somewhere else.",
        "social/404.png",
    ),
}

FOUNDATION_SPOTS: dict[str, str] = {
    # Technical H2 categories
    "who-we-are": "spots/pillar-charter.webp",
    "five-sovereignty-pillars": "spots/pillar-keys.webp",
    "three-operating-rules": "spots/rule-two-ways.webp",
    # Overview (SIMPLE) H2 categories
    "what-pineroot-stands-for": "spots/pillar-charter.webp",
    "five-promises-to-every-member": "spots/pillar-keys.webp",
    "simple-for-members-open-for-builders": "spots/rule-two-ways.webp",
}

NOT_FOUND_MD = (
    "# Page not found\n\n"
    "This trail leads nowhere. Every sign points somewhere else.\n\n"
    "[Return to the front page](index.html)\n"
)

FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
ATX_HEADING_RE = re.compile(r"^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$")
HR_RE = re.compile(r"^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$")
BLOCKQUOTE_RE = re.compile(r"^ {0,3}> ?(.*)$")
UL_ITEM_RE = re.compile(r"^ {0,3}[-*+] +(.*)$")
OL_ITEM_RE = re.compile(r"^ {0,3}\d+[.)] +(.*)$")
TABLE_SEP_RE = re.compile(r"^ {0,3}\|?(?:\s*:?-{1,}:?\s*\|)+\s*:?-{1,}:?\s*\|?\s*$")
SINGLE_COL_TABLE_SEP_RE = re.compile(r"^ {0,3}\|\s*:?-{1,}:?\s*\|\s*$")
EXTERNAL_SCHEME_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")
SIBLING_MD_RE = re.compile(r"^(?:\./)?([^/#]+)\.md$")
TAG_RE = re.compile(r"<[^>]+>")
# README-only art in docs/index.md (GitHub shows it; the site has its own hero, wordmark and seal)
README_ONLY_RE = re.compile(r"^<!-- readme-only -->\n.*?^<!-- /readme-only -->\n?", re.M | re.S)
# An H1 made of an image (the README wordmark) becomes a plain H1 of its alt text on the site
IMAGE_H1_RE = re.compile(r'^# [^\n]*?<img [^>]*?alt="([^"]+)"[^\n]*$', re.M)

# Dual-layer presentation directives:
# - SIMPLE sits inside a single multi-line HTML comment so GitHub hides it.
# - SHARED renders on GitHub and in both Overview and Technical website views.
# - TECHNICAL is the implicit default for unmarked Markdown (explicit markers optional).
BEGIN_SIMPLE_RE = re.compile(r"^\s*<!--\s*BEGIN:\s*SIMPLE\s*$")
BAD_BEGIN_SIMPLE_RE = re.compile(r"^\s*<!--\s*BEGIN:\s*SIMPLE\b.*?-->")
END_SIMPLE_RE = re.compile(r"^\s*END:\s*SIMPLE\s*-->\s*$")
BEGIN_SHARED_RE = re.compile(r"^\s*<!--\s*BEGIN:\s*SHARED\s*-->\s*$")
END_SHARED_RE = re.compile(r"^\s*<!--\s*END:\s*SHARED\s*-->\s*$")
BEGIN_TECHNICAL_RE = re.compile(r"^\s*<!--\s*BEGIN:\s*TECHNICAL\s*-->\s*$")
END_TECHNICAL_RE = re.compile(r"^\s*<!--\s*END:\s*TECHNICAL\s*-->\s*$")


def split_dual_layers(markdown: str) -> tuple[bool, str, str]:
    """Split site Markdown into (has_simple, simple_markdown, technical_markdown)."""
    has_simple = False
    has_nonempty_simple = False
    simple_lines: list[str] = []
    tech_lines: list[str] = []
    state = "default"
    fence = ""
    saw_first_h1 = False
    current_simple_chunk: list[str] = []

    for lineno, line in enumerate(markdown.splitlines(), start=1):
        if state != "simple":
            marker = FENCE_RE.match(line)
            if fence:
                if marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence) and not marker[2].strip():
                    fence = ""
                if state == "shared":
                    simple_lines.append(line)
                    tech_lines.append(line)
                else:
                    tech_lines.append(line)
                continue
            if marker:
                fence = marker[1]
                if state == "shared":
                    simple_lines.append(line)
                    tech_lines.append(line)
                else:
                    tech_lines.append(line)
                continue

        if state == "default":
            if BAD_BEGIN_SIMPLE_RE.match(line):
                raise ValueError(
                    f"Line {lineno}: use '<!-- BEGIN: SIMPLE' without '-->' so GitHub hides the SIMPLE block"
                )
            if BEGIN_SIMPLE_RE.match(line):
                state = "simple"
                has_simple = True
                current_simple_chunk = []
                continue
            if BEGIN_SHARED_RE.match(line):
                state = "shared"
                continue
            if BEGIN_TECHNICAL_RE.match(line):
                state = "technical"
                continue
            if END_SIMPLE_RE.match(line) or END_SHARED_RE.match(line) or END_TECHNICAL_RE.match(line):
                raise ValueError(f"Line {lineno}: unexpected closing directive outside an open block")

            if not saw_first_h1:
                hm = ATX_HEADING_RE.match(line)
                if hm and len(hm[1]) == 1:
                    saw_first_h1 = True
                    simple_lines.append(line)
                    tech_lines.append(line)
                    continue

            tech_lines.append(line)
            continue

        if state == "simple":
            if END_SIMPLE_RE.match(line):
                if not any(item.strip() for item in current_simple_chunk):
                    raise ValueError(f"Line {lineno}: SIMPLE block must not be empty")
                has_nonempty_simple = True
                simple_lines.extend(current_simple_chunk)
                current_simple_chunk = []
                state = "default"
                continue
            if (
                BEGIN_SIMPLE_RE.match(line)
                or BAD_BEGIN_SIMPLE_RE.match(line)
                or BEGIN_SHARED_RE.match(line)
                or BEGIN_TECHNICAL_RE.match(line)
                or END_SHARED_RE.match(line)
                or END_TECHNICAL_RE.match(line)
            ):
                raise ValueError(f"Line {lineno}: nested or mismatched directive inside SIMPLE block")
            if "-->" in line:
                raise ValueError(f"Line {lineno}: stray '-->' inside SIMPLE block would break GitHub comment hiding")
            current_simple_chunk.append(line)
            continue

        if state == "shared":
            if END_SHARED_RE.match(line):
                state = "default"
                continue
            if (
                BEGIN_SIMPLE_RE.match(line)
                or BAD_BEGIN_SIMPLE_RE.match(line)
                or BEGIN_SHARED_RE.match(line)
                or BEGIN_TECHNICAL_RE.match(line)
                or END_SIMPLE_RE.match(line)
                or END_TECHNICAL_RE.match(line)
            ):
                raise ValueError(f"Line {lineno}: nested or mismatched directive inside SHARED block")
            if not saw_first_h1:
                hm = ATX_HEADING_RE.match(line)
                if hm and len(hm[1]) == 1:
                    saw_first_h1 = True
            simple_lines.append(line)
            tech_lines.append(line)
            continue

        if state == "technical":
            if END_TECHNICAL_RE.match(line):
                state = "default"
                continue
            if (
                BEGIN_SIMPLE_RE.match(line)
                or BAD_BEGIN_SIMPLE_RE.match(line)
                or BEGIN_SHARED_RE.match(line)
                or BEGIN_TECHNICAL_RE.match(line)
                or END_SIMPLE_RE.match(line)
                or END_SHARED_RE.match(line)
            ):
                raise ValueError(f"Line {lineno}: nested or mismatched directive inside TECHNICAL block")
            if not saw_first_h1:
                hm = ATX_HEADING_RE.match(line)
                if hm and len(hm[1]) == 1:
                    saw_first_h1 = True
                    simple_lines.append(line)
            tech_lines.append(line)

    if state != "default":
        raise ValueError(f"Unclosed {state.upper()} directive block at end of file")

    return (has_simple and has_nonempty_simple), "\n".join(simple_lines), "\n".join(tech_lines)


def _site_markdown(markdown: str) -> str:
    """Drop README-only blocks and turn an image H1 into a text H1 of its alt text."""
    markdown = README_ONLY_RE.sub("", markdown)
    return IMAGE_H1_RE.sub(lambda m: "# " + html.unescape(m[1]), markdown, count=1)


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


def _strip_heading_markdown(text: str) -> str:
    """Reduce inline Markdown links, images, code ticks and emphasis markers to plain heading text."""
    out = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == "\\" and i + 1 < n and not text[i + 1].isalnum():
            out.append(text[i + 1])
            i += 2
            continue
        if ch == "`":
            ticks = 0
            while i + ticks < n and text[i + ticks] == "`":
                ticks += 1
            close = text.find("`" * ticks, i + ticks)
            if close != -1:
                out.append(text[i + ticks : close])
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
                    out.append(_strip_heading_markdown(text[i + 2 : close_br]))
                    i = parsed[2] + 1
                    continue
        if ch == "[":
            close_br = _find_matching_bracket(text, i, "[", "]")
            if close_br != -1:
                parsed = _parse_link_dest(text, close_br + 1)
                if parsed is not None:
                    out.append(_strip_heading_markdown(text[i + 1 : close_br]))
                    i = parsed[2] + 1
                    continue
        if text.startswith("**", i) and i + 2 < n and not text[i + 2].isspace():
            close = _find_closing_delim(text, i + 2, "**")
            if close != -1:
                out.append(_strip_heading_markdown(text[i + 2 : close]))
                i = close + 2
                continue
        if ch == "*" and not text.startswith("**", i) and i + 1 < n and not text[i + 1].isspace():
            close = _find_closing_delim(text, i + 1, "*")
            if close != -1:
                out.append(_strip_heading_markdown(text[i + 1 : close]))
                i = close + 1
                continue
        out.append(ch)
        i += 1
    return "".join(out)


def github_slug(raw_heading: str) -> str:
    """Compute GitHub-compatible anchor slug for a raw Markdown heading."""
    plain = _strip_heading_markdown(raw_heading).strip().lower()
    cleaned = re.sub(r"[^a-z0-9_ -]", "", plain)
    return cleaned.replace(" ", "-")


def _extract_links_in_text(text: str) -> list[str]:
    """Extract raw link/image targets from inline Markdown outside code spans."""
    links: list[str] = []
    i = 0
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
            i += ticks
            continue
        if ch == "!" and i + 1 < n and text[i + 1] == "[":
            close_br = _find_matching_bracket(text, i + 1, "[", "]")
            if close_br != -1:
                parsed = _parse_link_dest(text, close_br + 1)
                if parsed is not None:
                    links.append(parsed[0])
                    i = parsed[2] + 1
                    continue
        if ch == "[":
            close_br = _find_matching_bracket(text, i, "[", "]")
            if close_br != -1:
                parsed = _parse_link_dest(text, close_br + 1)
                if parsed is not None:
                    links.extend(_extract_links_in_text(text[i + 1 : close_br]))
                    links.append(parsed[0])
                    i = parsed[2] + 1
                    continue
        i += 1
    return links


def render_inline(text: str, url_rewriter=None) -> str:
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
                    if url_rewriter is not None:
                        src = url_rewriter(src, is_image=True)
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
                    if url_rewriter is not None:
                        href = url_rewriter(href, is_image=False)
                    label_html = render_inline(text[i + 1 : close_br], url_rewriter=url_rewriter)
                    title_attr = f' title="{html.escape(title, quote=True)}"' if title else ""
                    out.append(f'<a href="{html.escape(href, quote=True)}"{title_attr}>{label_html}</a>')
                    i = end_p + 1
                    continue

        if text.startswith("**", i) and i + 2 < n and not text[i + 2].isspace():
            close = _find_closing_delim(text, i + 2, "**")
            if close != -1:
                out.append(f"<strong>{render_inline(text[i + 2 : close], url_rewriter=url_rewriter)}</strong>")
                i = close + 2
                continue

        if ch == "*" and not text.startswith("**", i) and i + 1 < n and not text[i + 1].isspace():
            close = _find_closing_delim(text, i + 1, "*")
            if close != -1:
                out.append(f"<em>{render_inline(text[i + 1 : close], url_rewriter=url_rewriter)}</em>")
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


def _render_list_item(item_lines: list[str], url_rewriter=None) -> str:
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
        return f"<li>{render_inline(text, url_rewriter=url_rewriter)}</li>"

    inner = "".join(f"<p>{render_inline(' '.join(chunk), url_rewriter=url_rewriter)}</p>" for chunk in chunks)
    return f"<li>{inner}</li>"


class _HeadingTracker:
    """Assign deduplicated GitHub-compatible heading IDs and collect TOC entries."""

    def __init__(
        self,
        reserved_ids: set[str] | None = None,
        collision_prefix: str = "",
    ) -> None:
        self.used: set[str] = set(reserved_ids) if reserved_ids else set()
        self.counts: dict[str, int] = {}
        self.toc: list[tuple[int, str, str]] = []
        self.collision_prefix = collision_prefix

    def next_id(self, raw_heading: str) -> str:
        base = github_slug(raw_heading) or "section"
        if base not in self.used:
            anchor = base
            self.counts[base] = 1
        elif self.collision_prefix and f"{self.collision_prefix}{base}" not in self.used:
            anchor = f"{self.collision_prefix}{base}"
            self.counts[anchor] = 1
        else:
            stem_base = f"{self.collision_prefix}{base}" if self.collision_prefix else base
            idx = self.counts.get(stem_base, 1)
            while f"{stem_base}-{idx}" in self.used:
                idx += 1
            anchor = f"{stem_base}-{idx}"
            self.counts[stem_base] = idx + 1
        self.used.add(anchor)
        return anchor

    def record(self, level: int, raw_heading: str, url_rewriter=None) -> tuple[str, str]:
        anchor = self.next_id(raw_heading)
        rendered = render_inline(raw_heading, url_rewriter=url_rewriter)
        if level in (2, 3):
            toc_label = re.sub(r"</?a\b[^>]*>", "", rendered)
            self.toc.append((level, anchor, toc_label))
        return anchor, rendered


def _lang_css_class(lang: str) -> str:
    return re.sub(r"[^a-z0-9_-]", "-", lang.lower()).strip("-")


def render_blocks(
    lines: list[str],
    url_rewriter=None,
    tracker: _HeadingTracker | None = None,
    skip_first_h1: bool = False,
) -> str:
    """Render Markdown lines (with comments already stripped outside fences) into HTML5 blocks."""
    blocks = []
    i = 0
    n = len(lines)
    skipped_h1 = False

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
            lang_css = _lang_css_class(lang) if lang else ""
            if lang.lower() == "mermaid":
                blocks.append(f'<pre class="src src-mermaid">{escaped_code}</pre>')
            elif lang:
                lang_attr = html.escape(lang, quote=True)
                blocks.append(
                    f'<pre class="src src-{lang_css}"><code class="language-{lang_attr}">{escaped_code}</code></pre>'
                )
            else:
                blocks.append(f'<pre class="src"><code>{escaped_code}</code></pre>')
            continue

        heading_match = ATX_HEADING_RE.match(line)
        if heading_match:
            level = len(heading_match[1])
            heading_text = (heading_match[2] or "").strip()
            heading_text = re.sub(r"[ \t]+#+$", "", heading_text).strip()
            if skip_first_h1 and not skipped_h1 and level == 1:
                skipped_h1 = True
                if tracker is not None:
                    tracker.next_id(heading_text)
                i += 1
                continue
            if tracker is not None:
                anchor, inner = tracker.record(level, heading_text, url_rewriter=url_rewriter)
                blocks.append(f'<h{level} id="{html.escape(anchor, quote=True)}">{inner}</h{level}>')
            else:
                blocks.append(f"<h{level}>{render_inline(heading_text, url_rewriter=url_rewriter)}</h{level}>")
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
            inner_html = render_blocks(quote_lines, url_rewriter=url_rewriter, tracker=None)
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
            ths = "".join(f"<th>{render_inline(cell, url_rewriter=url_rewriter)}</th>" for cell in headers)
            trs = "".join(
                "<tr>" + "".join(f"<td>{render_inline(cell, url_rewriter=url_rewriter)}</td>" for cell in row) + "</tr>"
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
                items.append(_render_list_item(item_lines, url_rewriter=url_rewriter))

            blocks.append(f"<{tag}>\n" + "\n".join(items) + f"\n</{tag}>")
            continue

        para_lines = [line.strip()]
        i += 1
        while i < n and not _is_block_starter(lines, i):
            para_lines.append(lines[i].strip())
            i += 1
        blocks.append(f"<p>{render_inline(' '.join(para_lines), url_rewriter=url_rewriter)}</p>")

    return "\n".join(blocks)


def _extract_h1_raw(lines: list[str]) -> str | None:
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
                return raw
    return None


def _extract_title(lines: list[str], fallback: str) -> str:
    raw = _extract_h1_raw(lines)
    if raw:
        return html.unescape(TAG_RE.sub("", render_inline(raw)))
    return fallback


def _collect_heading_ids(
    lines: list[str],
    *,
    reserved_ids: set[str] | None = None,
    collision_prefix: str = "",
) -> set[str]:
    """Collect all heading anchor IDs for a Markdown line list without full rendering."""
    tracker = _HeadingTracker(reserved_ids=reserved_ids, collision_prefix=collision_prefix)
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
        if heading_match:
            heading_text = (heading_match[2] or "").strip()
            heading_text = re.sub(r"[ \t]+#+$", "", heading_text).strip()
            tracker.next_id(heading_text)
    return tracker.used


def _split_leading_intro(
    lines: list[str],
    *,
    skip_first_h1: bool = False,
) -> tuple[list[str], list[str]]:
    """Split leading plain-prose paragraphs after the page H1 from the remaining body lines."""
    intro_lines: list[str] = []
    i = 0
    n = len(lines)
    skipped_h1 = False

    while i < n:
        line = lines[i]
        if not line.strip():
            intro_lines.append(line)
            i += 1
            continue
        heading_match = ATX_HEADING_RE.match(line)
        if heading_match:
            if skip_first_h1 and not skipped_h1 and len(heading_match[1]) == 1:
                skipped_h1 = True
                i += 1
                continue
            break
        if (
            FENCE_RE.match(line)
            or HR_RE.match(line)
            or BLOCKQUOTE_RE.match(line)
            or UL_ITEM_RE.match(line)
            or OL_ITEM_RE.match(line)
            or _is_table_start(lines, i)
        ):
            break
        intro_lines.append(line)
        i += 1

    return intro_lines, lines[i:]


def _strip_index_hero_preamble(lines: list[str]) -> list[str]:
    """Omit leading H1 and Pineroot subtitle lines when rendering the index hero banner."""
    out: list[str] = []
    saw_h1 = False
    before_h2 = True
    for line in lines:
        stripped = line.strip()
        if before_h2:
            heading_match = ATX_HEADING_RE.match(line)
            if heading_match:
                level = len(heading_match[1])
                if level == 1 and not saw_h1:
                    saw_h1 = True
                    continue
                if level >= 2:
                    before_h2 = False
            elif saw_h1 and (
                "LIBERTAS" in stripped
                or stripped.startswith("**Root access to your own identity.**")
            ):
                continue
        out.append(line)
    return out


def _extract_description(lines: list[str], fallback: str) -> str:
    """Extract a plain-text meta description (<= 180 chars) from the first prose paragraph."""
    fence = ""
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        fence_match = FENCE_RE.match(line)
        if fence:
            if (
                fence_match
                and fence_match[1][0] == fence[0]
                and len(fence_match[1]) >= len(fence)
                and not fence_match[2].strip()
            ):
                fence = ""
            i += 1
            continue
        if fence_match:
            fence = fence_match[1]
            i += 1
            continue
        if _is_block_starter(lines, i):
            if BLOCKQUOTE_RE.match(line):
                while i < n and BLOCKQUOTE_RE.match(lines[i]):
                    i += 1
            elif _is_table_start(lines, i):
                i += 2
                while i < n and lines[i].strip() and "|" in lines[i] and not FENCE_RE.match(lines[i]):
                    i += 1
            elif UL_ITEM_RE.match(line) or OL_ITEM_RE.match(line):
                item_re = OL_ITEM_RE if OL_ITEM_RE.match(line) else UL_ITEM_RE
                while i < n and (item_re.match(lines[i]) or lines[i].startswith(("  ", "\t"))):
                    i += 1
            else:
                i += 1
            continue

        para_lines = [line.strip()]
        i += 1
        while i < n and not _is_block_starter(lines, i):
            para_lines.append(lines[i].strip())
            i += 1

        plain = html.unescape(TAG_RE.sub("", render_inline(" ".join(para_lines))))
        plain = re.sub(r"\s+", " ", plain).strip()
        if plain:
            if len(plain) <= 180:
                return plain
            cut = plain[:177]
            if " " in cut:
                cut = cut.rsplit(" ", 1)[0]
            return cut.rstrip(".,;: ") + "..."
    return fallback[:180]


def _toc_ul_html(toc_entries: list[tuple[int, str, str]]) -> str:
    h2_groups: list[tuple[str, str, list[tuple[str, str]]]] = []
    for level, anchor, label_html in toc_entries:
        if level == 2:
            h2_groups.append((anchor, label_html, []))
        elif level == 3 and h2_groups:
            h2_groups[-1][2].append((anchor, label_html))

    if not h2_groups:
        return ""

    items_html: list[str] = []
    for anchor, label_html, children in h2_groups:
        href = html.escape(f"#{anchor}", quote=True)
        if children:
            sub_items = "".join(
                f'<li><a href="{html.escape(f"#{c_anchor}", quote=True)}">{c_label}</a></li>'
                for c_anchor, c_label in children
            )
            items_html.append(
                f'  <li><a href="{href}">{label_html}</a>\n'
                f"    <ul>{sub_items}</ul>\n"
                f"  </li>"
            )
        else:
            items_html.append(f'  <li><a href="{href}">{label_html}</a></li>')

    return "<ul>\n" + "\n".join(items_html) + "\n</ul>"


def _render_toc(toc_entries: list[tuple[int, str, str]], wordmark_html: str = "") -> str:
    """Build #table-of-contents HTML for H2 and nested H3 entries when at least one H2 exists."""
    ul_html = _toc_ul_html(toc_entries)
    if not ul_html:
        return ""

    return (
        '<nav id="table-of-contents" role="doc-toc">\n'
        "<h2>On this page</h2>\n"
        '<div id="text-table-of-contents" role="doc-toc">\n'
        f"{ul_html}\n"
        "</div>\n"
        + (f'<a class="toc-wordmark" href="index.html">{wordmark_html}</a>\n' if wordmark_html else "")
        + "</nav>"
    )


def _render_dual_toc(
    simple_toc: list[tuple[int, str, str]],
    tech_toc: list[tuple[int, str, str]],
    wordmark_html: str = "",
) -> str:
    """Build dual-mode #table-of-contents switching between Overview and Technical headings."""
    simple_ul = _toc_ul_html(simple_toc)
    tech_ul = _toc_ul_html(tech_toc)
    if not simple_ul and not tech_ul:
        return ""

    parts = [
        '<nav id="table-of-contents" role="doc-toc">',
        "<h2>On this page</h2>",
        '<div id="text-table-of-contents" role="doc-toc">',
    ]
    if simple_ul:
        parts.append(f'<div class="toc-simple">\n{simple_ul}\n</div>')
    if tech_ul:
        parts.append(f'<div class="toc-technical">\n{tech_ul}\n</div>')
    parts.append("</div>")
    if wordmark_html:
        parts.append(f'<a class="toc-wordmark" href="index.html">{wordmark_html}</a>')
    parts.append("</nav>")
    return "\n".join(parts)


def _render_reading_mode_bar() -> str:
    return (
        '<div class="reading-mode-bar" role="region" aria-label="Reading mode">\n'
        '  <input type="radio" name="pineroot-mode" id="mode-overview" value="overview" class="mode-radio" checked>\n'
        '  <input type="radio" name="pineroot-mode" id="mode-technical" value="technical" class="mode-radio">\n'
        '  <div class="mode-switch">\n'
        '    <label for="mode-overview" class="mode-tab mode-tab-overview">Overview</label>\n'
        '    <label for="mode-technical" class="mode-tab mode-tab-technical">Technical</label>\n'
        "  </div>\n"
        '  <p class="mode-caption mode-note-simple">Plain-English overview. Switch to Technical for full specifications and code.</p>\n'
        '  <p class="mode-caption mode-note-technical">Authoritative technical documentation. Switch to Overview for a plain-English guide.</p>\n'
        "</div>"
    )


def _render_layer_handoff() -> str:
    return (
        '<div class="layer-handoff">\n'
        "  <p>Looking for wire formats, architecture diagrams or command-line instructions on this page?</p>\n"
        '  <label for="mode-technical" class="button" data-set-mode="technical" data-scroll-top="1">Read technical details</label>\n'
        "</div>"
    )


def _render_preamble(current_stem: str | None, active_pages: list[tuple[str, str]]) -> str:
    nav_items = []
    for stem, label in active_pages:
        if stem == "index":
            continue
        current_attr = ' aria-current="page"' if stem == current_stem else ""
        nav_items.append(
            f'<li><a href="{html.escape(stem, quote=True)}.html"{current_attr}>{html.escape(label)}</a></li>'
        )
    nav_items.append(f'<li><a class="github" href="{html.escape(SITE_SOURCE, quote=True)}">GitHub</a></li>')
    return (
        '<div id="preamble" class="status">'
        '<nav class="site-nav"><div class="site-nav-inner">'
        '<a class="brand" href="index.html">'
        "<picture>"
        '<source media="(prefers-color-scheme: dark)" srcset="images/brand/logo-mark-pine-dark.svg">'
        '<img class="brand-mark" src="images/brand/logo-mark-pine.svg" alt="" width="20" height="25">'
        "</picture>Pineroot</a>"
        '<input type="checkbox" id="menu" class="menu-toggle">'
        '<label for="menu" class="menu-button" aria-label="Menu">&#9776;</label>'
        f'<ul class="pages">{"".join(nav_items)}</ul>'
        "</div></nav>"
        "</div>"
    )


def _render_postamble(
    current_stem: str | None,
    active_pages: list[tuple[str, str]],
    source_rel_path: str | None = None,
    seal_html: str = "",
) -> str:
    before_entry = None
    after_entry = None
    for idx, (stem, _) in enumerate(active_pages):
        if stem == current_stem:
            if idx > 0:
                before_entry = active_pages[idx - 1]
            if idx + 1 < len(active_pages):
                after_entry = active_pages[idx + 1]
            break

    before_html = (
        f'<a class="before" href="{html.escape(before_entry[0], quote=True)}.html">'
        f"<span>Back</span>{html.escape(before_entry[1])}</a>"
        if before_entry
        else "<span></span>"
    )
    after_html = (
        f'<a class="after" href="{html.escape(after_entry[0], quote=True)}.html">'
        f"<span>Next</span>{html.escape(after_entry[1])}</a>"
        if after_entry
        else "<span></span>"
    )
    all_pages_html = " &middot; ".join(
        f'<a href="{html.escape(stem, quote=True)}.html">{html.escape(label)}</a>'
        for stem, label in active_pages
    )
    md_path = source_rel_path or (f"docs/{current_stem}.md" if current_stem else "docs/index.md")
    md_url = f"{SITE_SOURCE}/blob/main/{md_path}"
    md_link_html = (
        f'<a href="{html.escape(md_url, quote=True)}">This page in Markdown</a> &middot; '
        if current_stem != "404"
        else ""
    )

    return (
        '<div id="postamble" class="status">'
        f'<nav class="page-turn">{before_html}{after_html}</nav>'
        '<div class="foot-forest" aria-hidden="true"></div>'
        '<footer class="site-foot">'
        + seal_html
        + f'<p class="all-pages">{all_pages_html}</p>'
        "<p><em>Root access to your own identity.</em> "
        + md_link_html
        + f'<a href="{html.escape(SITE_SOURCE, quote=True)}">Pineroot on GitHub</a> &middot; '
        f'<a href="{html.escape(SITE_ORG_URL, quote=True)}">The-Pineroot-Network</a>'
        "</p>"
        "</footer>"
        "</div>"
    )


def _load_image_manifest(repo_root: Path | None) -> dict[str, dict]:
    """Read images/manifest.json into a {path: entry} table; empty when it cannot be read."""
    if repo_root is None:
        return {}
    manifest_path = repo_root / "images" / "manifest.json"
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    files = data.get("files") if isinstance(data, dict) else None
    if not isinstance(files, list):
        return {}
    return {entry["path"]: entry for entry in files if isinstance(entry, dict) and isinstance(entry.get("path"), str)}


def _picture_html(
    manifest: dict[str, dict],
    light_path: str,
    *,
    css_class: str,
    loading: str = "lazy",
) -> str:
    """Render a light image with its dark twin through <picture>; empty when the manifest lacks it."""
    entry = manifest.get(light_path)
    if entry is None:
        return ""

    parts = [f'<picture class="{html.escape(css_class, quote=True)}">']
    dark_path = entry.get("dark_variant")
    if isinstance(dark_path, str) and dark_path in manifest:
        parts.append(
            f'<source media="(prefers-color-scheme: dark)" '
            f'srcset="{html.escape(f"images/{dark_path}", quote=True)}">'
        )
    size_attrs = ""
    if entry.get("width") is not None and entry.get("height") is not None:
        width = html.escape(str(entry["width"]), quote=True)
        height = html.escape(str(entry["height"]), quote=True)
        size_attrs = f' width="{width}" height="{height}"'
    parts.append(
        f'<img src="{html.escape(f"images/{light_path}", quote=True)}" '
        f'alt="{html.escape(str(entry.get("alt", "")), quote=True)}"{size_attrs} '
        f'loading="{html.escape(loading, quote=True)}" decoding="async">'
    )
    parts.append("</picture>")
    return "".join(parts)


def _render_pineroot_hero(
    image_manifest: dict[str, dict] | None = None,
    *,
    dual_mode: bool = False,
) -> str:
    art_html = _picture_html(image_manifest or {}, INDEX_HERO_ART, css_class="hero-art", loading="eager")
    tech_lede = (
        "The Pineroot Network is an invitation-only, noncommercial peer-to-peer digital commonwealth grounded in "
        "classical liberal principles. Members hold their own keys and connect directly with end-to-end encryption "
        "that no government, cloud host or founder can shut down."
    )
    if dual_mode:
        lede_html = (
            '    <p class="hero-lede hero-lede-simple">A private digital home for people who value liberty, '
            "community and independence. Own your identity, keep your conversations and work in your own hands "
            "and build together without a corporate landlord.</p>\n"
            f'    <p class="hero-lede hero-lede-technical">{tech_lede}</p>\n'
        )
    else:
        lede_html = f'    <p class="hero-lede">{tech_lede}</p>\n'
    return (
        '<header class="hero" id="the-pineroot-network">\n'
        '  <div class="hero-text">\n'
        '    <p class="hero-tag">Root access to your own identity.</p>\n'
        + lede_html
        + '    <p class="hero-actions">\n'
        '      <a class="button primary" href="foundation.html">Read our principles</a>\n'
        '      <a class="button" href="README.html">View active roadmap</a>\n'
        f'      <a class="hero-link" href="{html.escape(SITE_SOURCE, quote=True)}">Browse source on GitHub</a>\n'
        "    </p>\n"
        "  </div>\n"
        + (f"  {art_html}\n" if art_html else "")
        + "</header>"
    )


def rewrite_url(
    url: str,
    source_md_path: Path,
    src_dir: Path,
    repo_root: Path | None,
    valid_doc_stems: set[str],
) -> str:
    """Rewrite relative Markdown links to built HTML pages, static assets or GitHub blobs/trees."""
    if not url or url.startswith("#") or EXTERNAL_SCHEME_RE.match(url):
        return url

    if "#" in url:
        raw_path, frag = url.split("#", 1)
        fragment = f"#{frag}"
    else:
        raw_path, fragment = url, ""

    unquoted_path = unquote(raw_path)
    src_resolved = src_dir.resolve()

    candidate = source_md_path.parent / unquoted_path
    if not candidate.exists() and repo_root is not None:
        docs_index = repo_root / "docs" / "index.md"
        readme_link = repo_root / "README.md"
        is_root_index = False
        try:
            src_md_resolved = source_md_path.resolve()
            if docs_index.exists() and src_md_resolved == docs_index.resolve():
                is_root_index = True
            elif readme_link.exists() and src_md_resolved == readme_link.resolve():
                is_root_index = True
        except OSError:
            is_root_index = False
        if is_root_index:
            alt = repo_root / unquoted_path
            if alt.exists():
                candidate = alt

    resolved = None
    try:
        resolved = candidate.resolve(strict=True)
    except OSError:
        resolved = None

    if resolved is not None and resolved.is_relative_to(src_resolved) and resolved.suffix.lower() == ".md":
        if resolved.stem in valid_doc_stems:
            return f"{resolved.stem}.html{fragment}"

    sibling_match = SIBLING_MD_RE.match(unquoted_path)
    if sibling_match and sibling_match.group(1) in valid_doc_stems:
        return f"{sibling_match.group(1)}.html{fragment}"

    if repo_root is not None and resolved is not None:
        repo_resolved = repo_root.resolve()
        if resolved.is_relative_to(repo_resolved):
            images_dir = (repo_root / "images").resolve()
            if resolved.is_relative_to(images_dir) and resolved.suffix.lower() in STATIC_ASSET_EXTS:
                return f"images/{resolved.relative_to(images_dir).as_posix()}{fragment}"
            if resolved.is_relative_to(src_resolved) and resolved.suffix.lower() in STATIC_ASSET_EXTS:
                return f"{resolved.relative_to(src_resolved).as_posix()}{fragment}"
            rel_to_repo = resolved.relative_to(repo_resolved).as_posix()
            if resolved.is_dir():
                return f"{SITE_SOURCE}/tree/main/{rel_to_repo}{fragment}"
            return f"{SITE_SOURCE}/blob/main/{rel_to_repo}{fragment}"

    return url


def _verify_page_links(
    source_stem: str,
    links: list[str],
    page_heading_ids: dict[str, set[str]],
) -> None:
    """Ensure every internal fragment link resolves to an existing heading ID."""
    for target in links:
        if target.startswith("#"):
            frag = target[1:]
            if frag not in page_heading_ids.get(source_stem, set()):
                raise ValueError(
                    f"Broken heading anchor #{frag!r} in {source_stem}.md"
                )
        elif ".html#" in target and not EXTERNAL_SCHEME_RE.match(target):
            target_page, frag = target.split("#", 1)
            target_stem = target_page[:-5] if target_page.endswith(".html") else target_page
            if target_stem in page_heading_ids and frag not in page_heading_ids[target_stem]:
                raise ValueError(
                    f"Broken heading anchor {target!r} referenced from {source_stem}.md"
                )


def _render_themed_document(
    markdown: str,
    fallback_title: str,
    *,
    stem: str | None = None,
    active_pages: list[tuple[str, str]] | None = None,
    css_href: str = "site.css",
    js_href: str = "site-mode.js",
    url_rewriter=None,
    page_heading_ids: dict[str, set[str]] | None = None,
    source_rel_path: str | None = None,
    image_manifest: dict[str, dict] | None = None,
    base_href: str | None = None,
) -> str:
    manifest = image_manifest or {}
    site_md = _site_markdown(markdown)
    has_simple, simple_raw_md, tech_raw_md = split_dual_layers(site_md)

    cleaned_tech = _strip_html_comments_outside_fences(tech_raw_md)
    lines = cleaned_tech.splitlines()
    h1_text = _extract_title(lines, fallback_title)
    h1_raw = _extract_h1_raw(lines)
    use_pineroot_hero = stem == "index" and h1_text == SITE_NAME

    body_lines = _strip_index_hero_preamble(lines) if use_pineroot_hero else lines
    desc_lines = body_lines

    if stem == "index" and h1_text == SITE_NAME:
        page_title = f"{SITE_NAME}: root access to your own identity"
    else:
        page_title = f"{h1_text} \u00b7 {SITE_NAME}"

    social = PAGE_SOCIAL.get(stem or "")
    description = social[0] if social else _extract_description(desc_lines, page_title)
    social_card = social[1] if social else PAGE_SOCIAL["index"][1]
    canonical_url = SITE_URL if stem == "index" else f"{SITE_URL}{stem or 'index'}.html"

    recorded_links: list[str] = []

    def tracking_rewriter(raw_url: str, is_image: bool = False) -> str:
        rewritten = url_rewriter(raw_url, is_image=is_image) if url_rewriter is not None else raw_url
        if not is_image:
            recorded_links.append(rewritten)
        return rewritten

    tracker = _HeadingTracker()
    mode_bar_html = _render_reading_mode_bar() if has_simple else ""
    banner_art = (
        _picture_html(manifest, PAGE_ART[stem], css_class="page-banner-art", loading="eager")
        if not use_pineroot_hero and stem in PAGE_ART
        else ""
    )
    use_page_hero = bool(banner_art)
    h1_anchor = ""
    h1_inner = ""
    tech_intro_html = ""

    if use_pineroot_hero:
        tracker.next_id(h1_raw or h1_text)
        tech_body_html = render_blocks(
            body_lines,
            url_rewriter=tracking_rewriter,
            tracker=tracker,
            skip_first_h1=False,
        )
    else:
        if h1_raw is not None:
            h1_anchor = tracker.next_id(h1_raw)
            h1_inner = render_inline(h1_raw, url_rewriter=tracking_rewriter)
        else:
            h1_anchor = tracker.next_id(fallback_title)
            h1_inner = html.escape(fallback_title, quote=False)

        if use_page_hero:
            tech_intro_lines, tech_rest_lines = _split_leading_intro(
                body_lines,
                skip_first_h1=(h1_raw is not None),
            )
            tech_intro_html = render_blocks(
                tech_intro_lines,
                url_rewriter=tracking_rewriter,
                tracker=None,
                skip_first_h1=False,
            )
            tech_body_html = render_blocks(
                tech_rest_lines,
                url_rewriter=tracking_rewriter,
                tracker=tracker,
                skip_first_h1=False,
            )
        else:
            tech_body_html = render_blocks(
                body_lines,
                url_rewriter=tracking_rewriter,
                tracker=tracker,
                skip_first_h1=(h1_raw is not None),
            )

        if stem == "foundation":
            for heading_id, spot_path in FOUNDATION_SPOTS.items():
                spot_html = _picture_html(manifest, spot_path, css_class="spot")
                if spot_html:
                    tech_body_html = re.sub(
                        rf'(<h[23] id="{re.escape(heading_id)}"[^>]*>.*?</h[23]>)',
                        lambda m: m[1] + "\n" + spot_html,
                        tech_body_html,
                        count=1,
                    )

    wordmark_html = _picture_html(manifest, WORDMARK_ART, css_class="toc-wordmark-art")

    simple_intro_html = ""
    if has_simple:
        cleaned_simple = _strip_html_comments_outside_fences(simple_raw_md)
        simple_lines = (
            _strip_index_hero_preamble(cleaned_simple.splitlines())
            if use_pineroot_hero
            else cleaned_simple.splitlines()
        )
        simple_tracker = _HeadingTracker(reserved_ids=tracker.used, collision_prefix="overview-")
        simple_h1_raw = _extract_h1_raw(simple_lines) if not use_pineroot_hero else None
        if use_page_hero:
            if simple_h1_raw is not None:
                simple_tracker.next_id(simple_h1_raw)
            simple_intro_lines, simple_rest_lines = _split_leading_intro(
                simple_lines,
                skip_first_h1=(simple_h1_raw is not None),
            )
            simple_intro_html = render_blocks(
                simple_intro_lines,
                url_rewriter=tracking_rewriter,
                tracker=None,
                skip_first_h1=False,
            )
            simple_body_html = render_blocks(
                simple_rest_lines,
                url_rewriter=tracking_rewriter,
                tracker=simple_tracker,
                skip_first_h1=False,
            )
        else:
            simple_body_html = render_blocks(
                simple_lines,
                url_rewriter=tracking_rewriter,
                tracker=simple_tracker,
                skip_first_h1=(simple_h1_raw is not None),
            )
        handoff_html = _render_layer_handoff()
        if stem == "foundation":
            for heading_id, spot_path in FOUNDATION_SPOTS.items():
                spot_html = _picture_html(manifest, spot_path, css_class="spot")
                if spot_html:
                    simple_body_html = re.sub(
                        rf'(<h[23] id="{re.escape(heading_id)}"[^>]*>.*?</h[23]>)',
                        lambda m: m[1] + "\n" + spot_html,
                        simple_body_html,
                        count=1,
                    )
        simple_body_html = f"{simple_body_html}\n{handoff_html}"

        body_html = (
            f'<div class="doc-layer layer-simple">\n{simple_body_html}\n</div>\n'
            f'<div class="doc-layer layer-technical">\n{tech_body_html}\n</div>'
        )
        toc_html = _render_dual_toc(simple_tracker.toc, tracker.toc, wordmark_html)
        all_heading_ids = simple_tracker.used
    else:
        body_html = tech_body_html
        toc_html = _render_toc(tracker.toc, wordmark_html)
        all_heading_ids = tracker.used

    if use_pineroot_hero:
        hero_html = _render_pineroot_hero(manifest, dual_mode=has_simple)
        top_html = f"{mode_bar_html}\n{hero_html}" if mode_bar_html else hero_html
    elif use_page_hero:
        h1_tag = f'<h1 class="title" id="{html.escape(h1_anchor, quote=True)}">{h1_inner}</h1>'
        lede_parts: list[str] = []
        if has_simple:
            if simple_intro_html:
                lede_parts.append(f'    <div class="page-hero-lede page-lede-simple">\n{simple_intro_html}\n    </div>')
            if tech_intro_html:
                lede_parts.append(f'    <div class="page-hero-lede page-lede-technical">\n{tech_intro_html}\n    </div>')
        elif tech_intro_html:
            lede_parts.append(f'    <div class="page-hero-lede">\n{tech_intro_html}\n    </div>')
        lede_block = ("\n" + "\n".join(lede_parts)) if lede_parts else ""
        page_hero_html = (
            '<header class="page-hero">\n'
            '  <div class="page-hero-text">\n'
            f"    {h1_tag}{lede_block}\n"
            "  </div>\n"
            f'  <figure class="page-banner">{banner_art}</figure>\n'
            "</header>"
        )
        top_html = f"{mode_bar_html}\n{page_hero_html}" if mode_bar_html else page_hero_html
    else:
        top_parts = [f'<h1 class="title" id="{html.escape(h1_anchor, quote=True)}">{h1_inner}</h1>']
        if mode_bar_html:
            top_parts.append(mode_bar_html)
        top_html = "\n".join(top_parts)

    current_stem = stem or "page"
    heading_map = dict(page_heading_ids) if page_heading_ids is not None else {}
    heading_map[current_stem] = all_heading_ids
    _verify_page_links(current_stem, recorded_links, heading_map)

    pages_for_chrome = active_pages if active_pages is not None else SITE_PAGES
    preamble_html = _render_preamble(stem, pages_for_chrome)
    postamble_html = _render_postamble(
        stem,
        pages_for_chrome,
        source_rel_path=source_rel_path,
        seal_html=_picture_html(manifest, SEAL_ART, css_class="foot-seal"),
    )

    title_escaped = html.escape(page_title, quote=False)
    attr_title = html.escape(page_title, quote=True)
    attr_desc = html.escape(description, quote=True)
    attr_url = html.escape(canonical_url, quote=True)
    attr_css = html.escape(css_href, quote=True)
    attr_js = html.escape(js_href, quote=True)
    script_html = f'<script src="{attr_js}"></script>\n' if has_simple else ""
    attr_site_name = html.escape(SITE_NAME, quote=True)
    base_html = f'<base href="{html.escape(base_href, quote=True)}">\n' if base_href is not None else ""
    attr_social_card = html.escape(f"{SITE_URL}images/{social_card}", quote=True)
    card_alt = (manifest.get(social_card) or {}).get("alt") or f"{page_title}."
    attr_card_alt = html.escape(str(card_alt), quote=True)

    if toc_html:
        main_parts = [f'<div class="content-top">\n{top_html}\n</div>', toc_html]
        if body_html:
            main_parts.append(f'<div class="content-body">\n{body_html}\n</div>')
    else:
        main_parts = [top_html]
        if body_html:
            main_parts.append(body_html)

    return (
        "<!DOCTYPE html>\n"
        '<html lang="en">\n'
        "<head>\n"
        '<meta charset="utf-8">\n'
        + base_html
        + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>{title_escaped}</title>\n"
        f'<link rel="canonical" href="{attr_url}">\n'
        f'<link rel="stylesheet" href="{attr_css}">\n'
        + script_html
        + '<link rel="icon" href="images/brand/favicon/favicon.svg" type="image/svg+xml">\n'
        '<link rel="icon" href="images/brand/favicon/favicon.ico" sizes="48x48">\n'
        '<link rel="apple-touch-icon" href="images/brand/favicon/apple-touch-icon.png">\n'
        '<link rel="manifest" href="site.webmanifest">\n'
        '<meta name="color-scheme" content="light dark">\n'
        '<meta name="theme-color" content="#fefaf0" media="(prefers-color-scheme: light)">\n'
        '<meta name="theme-color" content="#2d3a33" media="(prefers-color-scheme: dark)">\n'
        f'<meta name="description" content="{attr_desc}">\n'
        f'<meta property="og:site_name" content="{attr_site_name}">\n'
        '<meta property="og:type" content="website">\n'
        '<meta property="og:locale" content="en_US">\n'
        f'<meta property="og:title" content="{attr_title}">\n'
        f'<meta property="og:description" content="{attr_desc}">\n'
        f'<meta property="og:url" content="{attr_url}">\n'
        f'<meta property="og:image" content="{attr_social_card}">\n'
        '<meta property="og:image:width" content="1200">\n'
        '<meta property="og:image:height" content="630">\n'
        f'<meta property="og:image:alt" content="{attr_card_alt}">\n'
        '<meta name="twitter:card" content="summary_large_image">\n'
        f'<meta name="twitter:title" content="{attr_title}">\n'
        f'<meta name="twitter:description" content="{attr_desc}">\n'
        f'<meta name="twitter:image" content="{attr_social_card}">\n'
        f'<meta name="twitter:image:alt" content="{attr_card_alt}">\n'
        "</head>\n"
        "<body>\n"
        f"{preamble_html}\n"
        '<main id="content" class="content">\n'
        + "\n".join(main_parts)
        + "\n</main>\n"
        f"{postamble_html}\n"
        "</body>\n"
        "</html>\n"
    )


def markdown_to_html_document(markdown: str, fallback_title: str) -> str:
    """Convert a Markdown document into a standalone themed HTML5 page."""
    return _render_themed_document(markdown, fallback_title)


def _discover_markdown_files(src_dir: Path) -> list[Path]:
    src_resolved = src_dir.resolve()
    files: list[Path] = []
    for path in sorted(src_dir.rglob("*.md")):
        if path.is_symlink():
            try:
                target = path.resolve(strict=True)
            except OSError:
                target = None
            if target is not None and target.is_relative_to(src_resolved) and target.suffix.lower() == ".md":
                continue
        if path.is_file():
            files.append(path)
    return files


def _copy_site_assets(src_dir: Path, out_dir: Path, repo_root: Path | None) -> str:
    """Copy site.css and any static image assets into out_dir; return versioned CSS href."""
    css_src = src_dir / "site.css"
    if not css_src.is_file() and repo_root is not None:
        fallback_css = repo_root / "docs" / "site.css"
        if fallback_css.is_file():
            css_src = fallback_css
    if not css_src.is_file():
        script_fallback = Path(__file__).resolve().parents[1] / "docs" / "site.css"
        if script_fallback.is_file():
            css_src = script_fallback

    if css_src.is_file():
        css_bytes = css_src.read_bytes()
        (out_dir / "site.css").write_bytes(css_bytes)
        css_ver = hashlib.sha256(css_bytes).hexdigest()[:8]
        css_href = f"site.css?v={css_ver}"
    else:
        css_href = "site.css"

    if repo_root is not None:
        images_dir = repo_root / "images"
        if images_dir.is_dir():
            for asset in sorted(images_dir.rglob("*")):
                if asset.is_file() and asset.suffix.lower() in STATIC_ASSET_EXTS:
                    dest = out_dir / "images" / asset.relative_to(images_dir)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(asset, dest)

    for asset in sorted(src_dir.rglob("*")):
        if asset.is_file() and asset.name != "site.css" and asset.suffix.lower() in STATIC_ASSET_EXTS:
            dest = out_dir / asset.relative_to(src_dir)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(asset, dest)

    return css_href


def _copy_mode_script(src_dir: Path, out_dir: Path, repo_root: Path | None) -> str:
    """Copy site-mode.js into out_dir; return versioned JS href."""
    js_src = src_dir / "site-mode.js"
    if not js_src.is_file() and repo_root is not None:
        fallback_js = repo_root / "docs" / "site-mode.js"
        if fallback_js.is_file():
            js_src = fallback_js
    if not js_src.is_file():
        script_fallback = Path(__file__).resolve().parents[1] / "docs" / "site-mode.js"
        if script_fallback.is_file():
            js_src = script_fallback

    if js_src.is_file():
        js_bytes = js_src.read_bytes()
        (out_dir / "site-mode.js").write_bytes(js_bytes)
        js_ver = hashlib.sha256(js_bytes).hexdigest()[:8]
        return f"site-mode.js?v={js_ver}"
    return "site-mode.js"


def build_site(src_dir: Path, out_dir: Path, repo_root: Path | None = None) -> list[Path]:
    """Render all non-symlink-duplicate Markdown files in src_dir into themed out_dir."""
    src_resolved = src_dir.resolve()
    if not src_resolved.is_dir():
        raise FileNotFoundError(f"Source directory does not exist: {src_dir}")

    if repo_root is None:
        repo_root = src_resolved.parent if src_resolved.parent != src_resolved else None

    md_files = _discover_markdown_files(src_dir)
    if not md_files:
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / ".nojekyll").write_text("", encoding="utf-8")
        return []

    out_dir.mkdir(parents=True, exist_ok=True)
    css_href = _copy_site_assets(src_dir, out_dir, repo_root)
    js_href = _copy_mode_script(src_dir, out_dir, repo_root)
    manifest = _load_image_manifest(repo_root)

    docs_by_stem: dict[str, tuple[Path, str, list[str], str]] = {}
    page_heading_ids: dict[str, set[str]] = {}

    for path in md_files:
        md_text = path.read_text(encoding="utf-8")
        site_md = _site_markdown(md_text)
        has_simple, simple_raw_md, tech_raw_md = split_dual_layers(site_md)
        cleaned_tech = _strip_html_comments_outside_fences(tech_raw_md)
        lines = cleaned_tech.splitlines()
        stem = path.stem
        h1_title = _extract_title(lines, stem)
        docs_by_stem[stem] = (path, md_text, lines, h1_title)
        tech_ids = _collect_heading_ids(lines)
        if has_simple:
            cleaned_simple = _strip_html_comments_outside_fences(simple_raw_md)
            page_heading_ids[stem] = _collect_heading_ids(
                cleaned_simple.splitlines(),
                reserved_ids=tech_ids,
                collision_prefix="overview-",
            )
        else:
            page_heading_ids[stem] = tech_ids

    active_pages: list[tuple[str, str]] = []
    known_stems = set()
    for stem, label in SITE_PAGES:
        if stem in docs_by_stem:
            active_pages.append((stem, label))
            known_stems.add(stem)

    for stem in sorted(docs_by_stem):
        if stem not in known_stems:
            active_pages.append((stem, docs_by_stem[stem][3]))

    valid_doc_stems = set(docs_by_stem.keys())
    rendered: list[Path] = []

    for path in md_files:
        stem = path.stem
        _, md_text, _, _ = docs_by_stem[stem]
        rel = path.relative_to(src_dir)
        dest = out_dir / rel.with_suffix(".html")
        dest.parent.mkdir(parents=True, exist_ok=True)

        source_rel_path: str | None = None
        if repo_root is not None:
            try:
                source_rel_path = path.resolve().relative_to(repo_root.resolve()).as_posix()
            except ValueError:
                source_rel_path = None

        def page_rewriter(raw_url: str, is_image: bool = False, _src=path) -> str:
            return rewrite_url(
                raw_url,
                source_md_path=_src,
                src_dir=src_dir,
                repo_root=repo_root,
                valid_doc_stems=valid_doc_stems,
            )

        html_doc = _render_themed_document(
            md_text,
            stem,
            stem=stem,
            active_pages=active_pages,
            css_href=css_href,
            js_href=js_href,
            url_rewriter=page_rewriter,
            page_heading_ids=page_heading_ids,
            source_rel_path=source_rel_path,
            image_manifest=manifest,
        )
        dest.write_text(html_doc, encoding="utf-8")
        rendered.append(dest)

    not_found_html = _render_themed_document(
        NOT_FOUND_MD,
        "Page not found",
        stem="404",
        active_pages=active_pages,
        css_href=css_href,
        image_manifest=manifest,
        base_href="/",
    )
    (out_dir / "404.html").write_text(not_found_html, encoding="utf-8")

    _write_root_icons(out_dir, repo_root)
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")
    return rendered


WEB_MANIFEST = {
    "name": "The Pineroot Network",
    "short_name": "Pineroot",
    "start_url": "/",
    "display": "browser",
    "background_color": "#fefaf0",
    "theme_color": "#265c3b",
    "icons": [
        {"src": "/images/brand/favicon/icon-192.png", "sizes": "192x192", "type": "image/png"},
        {"src": "/images/brand/favicon/icon-512.png", "sizes": "512x512", "type": "image/png"},
        {"src": "/images/brand/favicon/favicon.svg", "sizes": "any", "type": "image/svg+xml"},
    ],
}


def _write_root_icons(out_dir: Path, repo_root: Path | None) -> None:
    """Put favicon.ico at the site root, where browsers and crawlers look first, and write site.webmanifest."""
    if repo_root is not None:
        ico = repo_root / "images" / "brand" / "favicon" / "favicon.ico"
        if ico.is_file():
            shutil.copyfile(ico, out_dir / "favicon.ico")
    (out_dir / "site.webmanifest").write_text(json.dumps(WEB_MANIFEST, indent=2) + "\n", encoding="utf-8")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Build static HTML5 documentation pages.")
    parser.add_argument("--src", default="docs", help="Source directory containing Markdown files (default: docs)")
    parser.add_argument("--out", required=True, help="Output directory for generated HTML5 site")
    args = parser.parse_args(argv)

    try:
        rendered = build_site(Path(args.src), Path(args.out))
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1

    if not rendered:
        print(f"No Markdown files rendered from {args.src}.", file=sys.stderr)
        return 1

    print(f"Rendered {len(rendered)} HTML page(s) to {args.out}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
