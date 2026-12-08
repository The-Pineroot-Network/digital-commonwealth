#!/usr/bin/env python3
"""Phase 3 public launch validator and reproducible multi-finalist packager.

Uses Python 3 standard library modules only. Validates the self-contained static
website in ``site/``, validates the 8-capability draft contract specification in
``specs/capabilities-v0.json`` and builds deterministic SHA-256-manifested
distribution layouts for all three approved finalists (Freenet, Pear / Hypercore
and Urbit).
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import lzma
import re
import shutil
import sys
import tarfile
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

EXPECTED_SITE_FILES = (
    "index.html",
    "charter.html",
    "finalists.html",
    "builders.html",
    "operators.html",
    "style.css",
)

EXPECTED_CAPABILITY_IDS = (
    "identity",
    "authorization",
    "storage",
    "communications",
    "publishing",
    "federation",
    "event",
    "application_discovery",
)

HTML5_VOID_ELEMENTS = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)

EXTERNAL_URL_PREFIXES = ("http://", "https://", "//")
EXTERNAL_CSS_PATTERN = re.compile(r"@import\b|https?://|url\(\s*['\"]?//", re.IGNORECASE)
OPEN_SCOPE_NOTICE_PATTERN = re.compile(
    r"no\s+hosting\s+provider,\s+legal\s+structure\s+or\s+permanent\s+member\s+application\s+has\s+been\s+selected",
    re.IGNORECASE,
)
UNSELECTED_FOUNDATION_PATTERN = OPEN_SCOPE_NOTICE_PATTERN


class ValidationError(Exception):
    """Raised when HTML, capability spec or packaging validation fails."""


@dataclass(frozen=True)
class ParsedHtmlSummary:
    """Structured observations collected while parsing one HTML5 file."""

    title: str
    text: str
    relative_links: tuple[tuple[str, int, str], ...]


class _StrictSiteHtmlParser(HTMLParser):
    """HTML5 structural and zero-external-asset validator built on stdlib HTMLParser."""

    def __init__(self, source_name: str) -> None:
        super().__init__(convert_charrefs=True)
        self.source_name = source_name
        self.errors: list[str] = []
        self.has_doctype = False
        self.seen_tags: set[str] = set()
        self.stack: list[tuple[str, int]] = []
        self.in_title = False
        self.in_style = False
        self.title_chunks: list[str] = []
        self.style_chunks: list[str] = []
        self.text_chunks: list[str] = []
        self.relative_links: list[tuple[str, int, str]] = []

    def handle_decl(self, decl: str) -> None:
        if decl.strip().lower() == "doctype html":
            self.has_doctype = True

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        line, _ = self.getpos()
        self.seen_tags.add(tag_l)
        if tag_l not in HTML5_VOID_ELEMENTS:
            self.stack.append((tag_l, line))

        if tag_l == "title":
            self.in_title = True
        elif tag_l == "style":
            self.in_style = True

        attr_map = {k.lower(): (v or "") for k, v in attrs}
        self._inspect_attributes(tag_l, line, attr_map)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        line, _ = self.getpos()
        self.seen_tags.add(tag_l)
        if tag_l not in HTML5_VOID_ELEMENTS:
            self.errors.append(
                f"{self.source_name}:{line}: self-closing syntax not allowed on non-void <{tag_l}>"
            )
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        self._inspect_attributes(tag_l, line, attr_map)

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        line, _ = self.getpos()
        if tag_l in HTML5_VOID_ELEMENTS:
            self.errors.append(f"{self.source_name}:{line}: void element <{tag_l}> must not have </{tag_l}>")
            return
        if tag_l == "title":
            self.in_title = False
        elif tag_l == "style":
            self.in_style = False

        if not self.stack:
            self.errors.append(f"{self.source_name}:{line}: unexpected closing tag </{tag_l}>")
            return
        open_tag, open_line = self.stack.pop()
        if open_tag != tag_l:
            self.errors.append(
                f"{self.source_name}:{line}: mismatched closing tag </{tag_l}> for <{open_tag}> opened at line {open_line}"
            )

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title_chunks.append(data)
        if self.in_style:
            self.style_chunks.append(data)
        else:
            self.text_chunks.append(data)

    def _inspect_attributes(self, tag_l: str, line: int, attrs: dict[str, str]) -> None:
        style_val = attrs.get("style", "")
        if style_val and EXTERNAL_CSS_PATTERN.search(style_val):
            self.errors.append(
                f"{self.source_name}:{line}: external URL forbidden in inline style on <{tag_l}>"
            )

        asset_attrs: list[tuple[str, str]] = []
        if tag_l in {"script", "img", "source", "iframe", "video", "audio", "embed", "track"} and "src" in attrs:
            asset_attrs.append(("src", attrs["src"]))
        if tag_l in {"img", "source"} and "srcset" in attrs:
            for item in attrs["srcset"].split(","):
                candidate = item.strip().split()[0] if item.strip() else ""
                if candidate:
                    asset_attrs.append(("srcset", candidate))
        if tag_l in {"link", "a", "area", "base"} and "href" in attrs:
            asset_attrs.append(("href", attrs["href"]))
        if tag_l == "object" and "data" in attrs:
            asset_attrs.append(("data", attrs["data"]))

        for attr_name, value in asset_attrs:
            stripped = value.strip()
            if not stripped:
                self.errors.append(f"{self.source_name}:{line}: empty {attr_name} on <{tag_l}>")
                continue
            lowered = stripped.lower()
            if lowered.startswith(EXTERNAL_URL_PREFIXES):
                self.errors.append(
                    f"{self.source_name}:{line}: external dependency forbidden in <{tag_l} {attr_name}={stripped!r}>"
                )
                continue
            if tag_l in {"a", "link", "script", "img", "source", "iframe", "video", "audio", "embed", "track", "area", "base", "object"}:
                if not lowered.startswith(("data:", "mailto:", "#")):
                    self.relative_links.append((tag_l, line, stripped))

    def finalize(self) -> ParsedHtmlSummary:
        if not self.has_doctype:
            self.errors.append(f"{self.source_name}: missing <!DOCTYPE html> declaration")
        for required in ("html", "head", "title", "body"):
            if required not in self.seen_tags:
                self.errors.append(f"{self.source_name}: missing required <{required}> element")
        for open_tag, open_line in self.stack:
            self.errors.append(f"{self.source_name}:{open_line}: unclosed <{open_tag}> element")

        title = " ".join("".join(self.title_chunks).split())
        if not title:
            self.errors.append(f"{self.source_name}: <title> must not be empty")

        style_text = "\n".join(self.style_chunks)
        if style_text and EXTERNAL_CSS_PATTERN.search(style_text):
            self.errors.append(f"{self.source_name}: external URL or @import forbidden inside <style>")

        text = " ".join("".join(self.text_chunks).split())
        if not OPEN_SCOPE_NOTICE_PATTERN.search(text):
            self.errors.append(
                f"{self.source_name}: missing explicit notice that no hosting provider, legal structure or permanent member application has been selected"
            )

        return ParsedHtmlSummary(
            title=title,
            text=text,
            relative_links=tuple(self.relative_links),
        )


def validate_html_file(html_path: Path, site_dir: Path) -> ParsedHtmlSummary:
    """Validate one HTML5 file for structure, offline purity, links and selection notice."""
    content = html_path.read_text(encoding="utf-8")
    rel_name = html_path.relative_to(site_dir).as_posix()
    parser = _StrictSiteHtmlParser(rel_name)
    parser.feed(content)
    parser.close()
    summary = parser.finalize()

    site_root = site_dir.resolve()
    for tag_l, line, target in summary.relative_links:
        parsed = urlsplit(target)
        if parsed.scheme or parsed.netloc:
            parser.errors.append(f"{rel_name}:{line}: non-relative URL {target!r} on <{tag_l}>")
            continue
        if parsed.path.startswith("/"):
            parser.errors.append(f"{rel_name}:{line}: root-relative URL {target!r} breaks offline mirrors")
            continue
        if not parsed.path:
            continue
        resolved = (html_path.parent / parsed.path).resolve()
        if not resolved.is_relative_to(site_root) or not resolved.exists():
            parser.errors.append(
                f"{rel_name}:{line}: unresolved relative path {target!r} on <{tag_l}>"
            )

    if parser.errors:
        raise ValidationError("\n".join(parser.errors))
    return summary


def validate_site(site_dir: Path) -> dict[str, Any]:
    """Validate the complete static website directory for Phase 3 launch readiness."""
    if not site_dir.is_dir():
        raise ValidationError(f"site directory does not exist: {site_dir}")

    errors: list[str] = []
    for filename in EXPECTED_SITE_FILES:
        if not (site_dir / filename).is_file():
            errors.append(f"missing required site file: {filename}")

    css_path = site_dir / "style.css"
    if css_path.is_file():
        css_text = css_path.read_text(encoding="utf-8")
        if EXTERNAL_CSS_PATTERN.search(css_text):
            errors.append("style.css: external @import or http(s) URL is forbidden")

    html_files = sorted(site_dir.rglob("*.html"))
    if not html_files:
        errors.append(f"no HTML files found in {site_dir}")

    page_titles: dict[str, str] = {}
    for html_path in html_files:
        try:
            summary = validate_html_file(html_path, site_dir)
            page_titles[html_path.relative_to(site_dir).as_posix()] = summary.title
        except ValidationError as exc:
            errors.append(str(exc))

    if errors:
        raise ValidationError("\n".join(errors))

    return {
        "site_dir": str(site_dir),
        "html_pages": sorted(page_titles),
        "titles": page_titles,
    }


def validate_capabilities_spec(spec_path: Path) -> dict[str, Any]:
    """Validate specs/capabilities-v0.json completeness against 02 §VI."""
    if not spec_path.is_file():
        raise ValidationError(f"capabilities spec not found: {spec_path}")

    try:
        spec = json.loads(spec_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ValidationError(f"invalid JSON in {spec_path}: {exc}") from exc

    errors: list[str] = []
    if spec.get("spec_version") != "0.1.0-draft":
        errors.append("spec_version must be '0.1.0-draft'")
    if spec.get("status") != "ratified-foundation-contract":
        errors.append("status must be 'ratified-foundation-contract'")
    if spec.get("foundation_selected") != "pear-hypercore":
        errors.append("foundation_selected must be 'pear-hypercore' under ADR 0001")
    if set(spec.get("companion_bridges", [])) != {"urbit", "nostr"}:
        errors.append("companion_bridges must list urbit and nostr")
    if set(spec.get("approved_finalists", [])) != {"freenet", "pear-hypercore", "urbit"}:
        errors.append("approved_finalists must list freenet, pear-hypercore and urbit")

    envelope = spec.get("envelope", {})
    for key in ("request_envelope", "response_envelope"):
        if not isinstance(envelope.get(key), dict) or not envelope[key].get("required_fields"):
            errors.append(f"envelope.{key} must define required_fields")

    proof_schemes = spec.get("cryptographic_proofs", {}).get("schemes", {})
    if not isinstance(proof_schemes, dict) or not proof_schemes:
        errors.append("cryptographic_proofs.schemes must be non-empty")

    defined_errors = spec.get("error_codes", {})
    if not isinstance(defined_errors, dict) or not defined_errors:
        errors.append("error_codes must be non-empty")

    defined_scopes = set(spec.get("permission_scopes", {}).get("defined_scopes", []))
    if not defined_scopes:
        errors.append("permission_scopes.defined_scopes must be non-empty")

    capabilities = spec.get("capabilities", [])
    if not isinstance(capabilities, list):
        errors.append("capabilities must be a list")
        capabilities = []

    seen_ids: list[str] = []
    for cap in capabilities:
        cap_id = cap.get("id")
        if not cap_id:
            errors.append("capability entry missing id")
            continue
        seen_ids.append(cap_id)
        for field in (
            "name",
            "foundational_tier",
            "summary",
            "permission_scopes",
            "isolation_and_export_invariants",
            "finalist_mapping_notes",
            "operations",
        ):
            if not cap.get(field):
                errors.append(f"capability {cap_id!r} missing non-empty field {field!r}")
        for scope in cap.get("permission_scopes", []):
            if scope not in defined_scopes:
                errors.append(f"capability {cap_id!r} references undefined scope {scope!r}")
        for op in cap.get("operations", []):
            op_name = op.get("name", "<unnamed>")
            for op_field in (
                "name",
                "description",
                "required_scopes",
                "proof_requirements",
                "request_schema",
                "response_schema",
                "error_codes",
            ):
                if not op.get(op_field):
                    errors.append(f"capability {cap_id!r} operation {op_name!r} missing {op_field!r}")
            for req_scope in op.get("required_scopes", []):
                if req_scope not in defined_scopes:
                    errors.append(f"operation {cap_id}.{op_name} references undefined scope {req_scope!r}")
            for proof_name in op.get("proof_requirements", []):
                if proof_name not in proof_schemes:
                    errors.append(f"operation {cap_id}.{op_name} references undefined proof {proof_name!r}")
            for err_code in op.get("error_codes", []):
                if err_code not in defined_errors:
                    errors.append(f"operation {cap_id}.{op_name} references undefined error {err_code!r}")

    missing_caps = [cid for cid in EXPECTED_CAPABILITY_IDS if cid not in seen_ids]
    if missing_caps:
        errors.append(f"missing required Shared Application Capabilities: {', '.join(missing_caps)}")
    if len(seen_ids) != len(set(seen_ids)):
        errors.append("duplicate capability ids found")

    if errors:
        raise ValidationError("\n".join(errors))

    return {
        "spec_version": spec["spec_version"],
        "capability_count": len(seen_ids),
        "capabilities": seen_ids,
        "error_code_count": len(defined_errors),
        "scope_count": len(defined_scopes),
    }


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, indent=2, sort_keys=True) + "\n"
    path.write_text(text, encoding="utf-8")


def _copy_payload_tree(site_dir: Path, spec_path: Path, target_web_dir: Path) -> None:
    target_web_dir.mkdir(parents=True, exist_ok=True)
    for src in sorted(site_dir.rglob("*")):
        rel = src.relative_to(site_dir)
        dst = target_web_dir / rel
        if src.is_dir():
            dst.mkdir(parents=True, exist_ok=True)
        else:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)
    spec_dst = target_web_dir / "specs" / spec_path.name
    spec_dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(spec_path, spec_dst)


def _write_deterministic_tar_xz(source_dir: Path, archive_path: Path) -> None:
    """Create a reproducible XZ-compressed tar archive with zeroed metadata."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tf:
        for item in sorted(source_dir.rglob("*")):
            rel = item.relative_to(source_dir).as_posix()
            info = tarfile.TarInfo(name=rel)
            info.uid = 0
            info.gid = 0
            info.uname = ""
            info.gname = ""
            info.mtime = 0
            if item.is_dir():
                info.type = tarfile.DIRTYPE
                info.mode = 0o755
                tf.addfile(info)
            else:
                payload = item.read_bytes()
                info.type = tarfile.REGTYPE
                info.mode = 0o644
                info.size = len(payload)
                tf.addfile(info, io.BytesIO(payload))
    compressed = lzma.compress(buf.getvalue(), format=lzma.FORMAT_XZ, preset=6)
    archive_path.write_bytes(compressed)


def _write_bundle_manifest(bundle_dir: Path, finalist_id: str, layout: str) -> dict[str, Any]:
    files_map: dict[str, dict[str, Any]] = {}
    for path in sorted(bundle_dir.rglob("*")):
        if not path.is_file() or path.name == "manifest.json":
            continue
        rel = path.relative_to(bundle_dir).as_posix()
        files_map[rel] = {
            "sha256": _sha256_file(path),
            "size_bytes": path.stat().st_size,
        }

    canonical_files = json.dumps(files_map, sort_keys=True, separators=(",", ":")).encode("utf-8")
    manifest = {
        "bundle_format_version": "0.1.0-draft",
        "finalist": finalist_id,
        "layout": layout,
        "foundation_selected": "pear-hypercore",
        "file_count": len(files_map),
        "bundle_sha256": _sha256_bytes(canonical_files),
        "files": files_map,
    }
    _write_json(bundle_dir / "manifest.json", manifest)
    return manifest


def _build_freenet_bundle(site_dir: Path, spec_path: Path, bundle_dir: Path) -> dict[str, Any]:
    web_dir = bundle_dir / "web"
    _copy_payload_tree(site_dir, spec_path, web_dir)
    freenet_toml = "\n".join(
        [
            'name = "digital-commonwealth-launch"',
            'version = "0.1.0-draft"',
            'entrypoint = "index.html"',
            'foundation_selected = "pear-hypercore"',
            'archive = "website-archive.tar.xz"',
            'specs_entrypoint = "specs/capabilities-v0.json"',
            "",
        ]
    )
    (bundle_dir / "freenet.toml").write_text(freenet_toml, encoding="utf-8")
    _write_deterministic_tar_xz(web_dir, bundle_dir / "website-archive.tar.xz")
    return _write_bundle_manifest(bundle_dir, "freenet", "freenet-website-contract")


def _build_pear_bundle(site_dir: Path, spec_path: Path, bundle_dir: Path) -> dict[str, Any]:
    assets_dir = bundle_dir / "assets"
    _copy_payload_tree(site_dir, spec_path, assets_dir)
    package_json = {
        "name": "digital-commonwealth-launch",
        "version": "0.1.0-draft",
        "description": "Self-contained Digital Commonwealth Phase 3 public launch portal (ADR 0001 ratified Pear / Hypercore foundation).",
        "license": "CC0-1.0",
        "main": "index.js",
        "pear": {
            "name": "digital-commonwealth-launch",
            "type": "terminal",
            "stage": {
                "ignore": [
                    "manifest.json"
                ]
            }
        },
        "commonwealth": {
            "foundation_selected": "pear-hypercore",
            "assets_dir": "assets",
            "entrypoint": "assets/index.html",
            "capabilities_spec": "assets/specs/capabilities-v0.json"
        }
    }
    _write_json(bundle_dir / "package.json", package_json)

    index_js = """'use strict'
// Offline static asset launcher for Bare / Node.js compatible Pear bundles.
// Serves local assets/ strictly on 127.0.0.1 with zero external network calls.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const ASSETS_ROOT = path.resolve(__dirname, 'assets')
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
}

function startStaticServer (port = 0) {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0].split('#')[0]
    const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\\/+/, '')
    const target = path.resolve(ASSETS_ROOT, rel)
    if (!target.startsWith(ASSETS_ROOT + path.sep) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const ext = path.extname(target)
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; style-src 'self'; img-src 'self'; script-src 'none'; connect-src 'none'"
    })
    fs.createReadStream(target).pipe(res)
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)))
}

if (require.main === module) {
  startStaticServer(Number(process.env.PORT || 8787)).then((server) => {
    const addr = server.address()
    console.log(JSON.stringify({ status: 'listening', host: '127.0.0.1', port: addr.port, foundation_selected: 'pear-hypercore' }))
  })
}

module.exports = { startStaticServer, ASSETS_ROOT }
"""
    (bundle_dir / "index.js").write_text(index_js, encoding="utf-8")
    return _write_bundle_manifest(bundle_dir, "pear-hypercore", "pear-bare-static-bundle")


def _build_urbit_bundle(site_dir: Path, spec_path: Path, bundle_dir: Path) -> dict[str, Any]:
    web_dir = bundle_dir / "web"
    _copy_payload_tree(site_dir, spec_path, web_dir)
    # Standard static Clay desk markers without committing a foundation-specific Gall app.
    (bundle_dir / "desk.bill").write_text("~\n", encoding="utf-8")
    (bundle_dir / "sys.kelvin").write_text("[%zuse 412]\n", encoding="utf-8")
    return _write_bundle_manifest(bundle_dir, "urbit", "urbit-clay-web-desk")


def build_all_bundles(
    site_dir: Path,
    spec_path: Path,
    output_dir: Path,
) -> dict[str, Any]:
    """Validate Phase 3 inputs and build reproducible packages for all 3 finalists."""
    site_report = validate_site(site_dir)
    spec_report = validate_capabilities_spec(spec_path)

    if output_dir.exists():
        shutil.rmtree(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    freenet_manifest = _build_freenet_bundle(site_dir, spec_path, output_dir / "freenet-website")
    pear_manifest = _build_pear_bundle(site_dir, spec_path, output_dir / "pear-bare")
    urbit_manifest = _build_urbit_bundle(site_dir, spec_path, output_dir / "urbit-clay-desk")

    source_digests = {
        f"site/{p.relative_to(site_dir).as_posix()}": _sha256_file(p)
        for p in sorted(site_dir.rglob("*"))
        if p.is_file()
    }
    source_digests[f"specs/{spec_path.name}"] = _sha256_file(spec_path)

    release_manifest = {
        "phase": "phase3-public-launch",
        "spec_version": spec_report["spec_version"],
        "foundation_selected": "pear-hypercore",
        "approved_finalists": ["freenet", "pear-hypercore", "urbit"],
        "site_validation": site_report,
        "capabilities_validation": spec_report,
        "source_digests": source_digests,
        "bundles": {
            "freenet-website": {
                "finalist": freenet_manifest["finalist"],
                "layout": freenet_manifest["layout"],
                "file_count": freenet_manifest["file_count"],
                "bundle_sha256": freenet_manifest["bundle_sha256"],
            },
            "pear-bare": {
                "finalist": pear_manifest["finalist"],
                "layout": pear_manifest["layout"],
                "file_count": pear_manifest["file_count"],
                "bundle_sha256": pear_manifest["bundle_sha256"],
            },
            "urbit-clay-desk": {
                "finalist": urbit_manifest["finalist"],
                "layout": urbit_manifest["layout"],
                "file_count": urbit_manifest["file_count"],
                "bundle_sha256": urbit_manifest["bundle_sha256"],
            },
        },
    }
    _write_json(output_dir / "release-manifest.json", release_manifest)
    return release_manifest


def _default_paths() -> tuple[Path, Path]:
    phase_dir = Path(__file__).resolve().parent
    repo_root = phase_dir.parents[1]
    return repo_root / "site", phase_dir / "specs" / "capabilities-v0.json"


def main(argv: list[str] | None = None) -> int:
    default_site, default_spec = _default_paths()
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)

    val_p = subparsers.add_parser("validate", help="Validate site/ HTML and specs/capabilities-v0.json")
    val_p.add_argument("--site-dir", type=Path, default=default_site)
    val_p.add_argument("--spec-path", type=Path, default=default_spec)
    val_p.add_argument("--json", action="store_true")

    build_p = subparsers.add_parser("build", help="Validate and build 3-finalist distribution bundles")
    build_p.add_argument("--site-dir", type=Path, default=default_site)
    build_p.add_argument("--spec-path", type=Path, default=default_spec)
    build_p.add_argument("--output-dir", type=Path, required=True)
    build_p.add_argument("--json", action="store_true")

    args = parser.parse_args(argv)
    try:
        if args.command == "validate":
            result = {
                "site": validate_site(args.site_dir),
                "capabilities": validate_capabilities_spec(args.spec_path),
            }
        else:
            result = build_all_bundles(args.site_dir, args.spec_path, args.output_dir)
    except ValidationError as exc:
        print(f"VALIDATION FAILED:\n{exc}", file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(result, indent=2, sort_keys=True))
    else:
        if args.command == "validate":
            print(
                f"Validated {len(result['site']['html_pages'])} HTML pages and "
                f"{result['capabilities']['capability_count']} capabilities ({result['capabilities']['spec_version']})."
            )
        else:
            print(f"Built reproducible Phase 3 bundles in {args.output_dir}:")
            for name, meta in result["bundles"].items():
                print(f"  - {name} ({meta['layout']}): {meta['file_count']} files, sha256={meta['bundle_sha256']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
