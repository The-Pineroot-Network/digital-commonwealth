#!/usr/bin/env python3
"""Phase 3 public launch validator and reproducible multi-finalist packager.

Uses Python 3 standard library modules only. Validates the canonical Markdown
launch documents at the repository root (README.md, docs/ and adr/), validates
the 8-capability draft contract specification in specs/capabilities-v0.json and
builds deterministic SHA-256-manifested distribution layouts for Freenet,
Pear / Hypercore and Urbit.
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
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

EXPECTED_LAUNCH_DOCS = (
    "README.md",
    "adr/README.md",
    "adr/0001-foundational-architecture-decision.md",
    "docs/digital-commonwealth-foundation.md",
    "docs/digital-commonwealth-platform-requirements.md",
    "docs/digital-commonwealth-threat-model.md",
    "docs/digital-commonwealth-reference-deployment.md",
    "docs/digital-commonwealth-services-roadmap.md",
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

FENCE_PATTERN = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
INLINE_CODE_PATTERN = re.compile(r"(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)")
H1_PATTERN = re.compile(r"^#\s+(.+?)\s*$")
DESTINATION = r"(?:<(?P<angled>[^<>\n]+)>|(?P<plain>(?:\\[^\n]|[^\s()\\<>]|\([^\s()]*\))+))"
INLINE_LINK_PATTERN = re.compile(r"(?<!\\)\[[^\]\n]*\]\(\s*" + DESTINATION + r"(?=[\s)])")
REFERENCE_LINK_PATTERN = re.compile(r"^ {0,3}\[[^\]\n]+\]:\s*" + DESTINATION)
HTML_COMMENT_PATTERN = re.compile(r"<!--.*?(?:-->|\Z)", re.DOTALL)
ESCAPE_PATTERN = re.compile(r"\\([^\w\s])")

FORBIDDEN_HTML_PATTERNS = (
    re.compile(r"<(?:script|iframe|object|embed)\b", re.IGNORECASE),
    re.compile(r"<link\b[^>]*\bhref\s*=\s*[\"']https?://", re.IGNORECASE),
    re.compile(r"<img\b[^>]*\bsrc\s*=\s*[\"']https?://", re.IGNORECASE),
)

OPEN_SCOPE_NOTICE_PATTERN = re.compile(
    r"\b(?:remain(?:s)? open|no (?:exclusive |permanent )?(?:hosting provider|legal structure|permanent member application)[^.\n]*has been selected)\b",
    re.IGNORECASE,
)


class ValidationError(Exception):
    """Raised when Markdown, capability spec or packaging validation fails."""


@dataclass(frozen=True)
class ParsedMarkdownSummary:
    """Structured observations collected while parsing one Markdown file."""

    title: str
    relative_links: tuple[tuple[int, str], ...]


def _collect_launch_doc_relpaths(docs_root: Path) -> list[str]:
    """Return expected launch Markdown relative paths plus any additional adr/*.md."""
    relpaths = list(EXPECTED_LAUNCH_DOCS)
    seen = set(relpaths)
    adr_dir = docs_root / "adr"
    if adr_dir.is_dir():
        for extra in sorted(adr_dir.glob("*.md")):
            rel = f"adr/{extra.name}"
            if rel not in seen:
                relpaths.append(rel)
                seen.add(rel)
    return relpaths


def validate_markdown_file(
    md_path: Path,
    docs_root: Path,
    *,
    require_open_scope_notice: bool = False,
) -> ParsedMarkdownSummary:
    """Validate one Markdown file for UTF-8, H1 title, offline purity and relative links."""
    rel_name = md_path.relative_to(docs_root).as_posix()
    try:
        content = md_path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise ValidationError(f"{rel_name}: invalid UTF-8 encoding: {exc}") from exc

    if not content.strip():
        raise ValidationError(f"{rel_name}: Markdown document must not be empty")

    errors: list[str] = []
    title = ""
    relative_links: list[tuple[int, str]] = []

    sanitized = HTML_COMMENT_PATTERN.sub(
        lambda match: re.sub(r"[^\n]", " ", match.group(0)),
        content,
    )

    fence = ""
    for lineno, raw_line in enumerate(sanitized.splitlines(), start=1):
        fence_match = FENCE_PATTERN.match(raw_line)
        if fence:
            if fence_match and fence_match.group(1).startswith(fence) and not fence_match.group(2).strip():
                fence = ""
            continue
        if fence_match:
            fence = fence_match.group(1)
            continue

        if not title:
            h1_match = H1_PATTERN.match(raw_line)
            if h1_match:
                title = h1_match.group(1).strip()

        line = INLINE_CODE_PATTERN.sub(lambda match: " " * len(match.group(0)), raw_line)

        for forbidden_pattern in FORBIDDEN_HTML_PATTERNS:
            if forbidden_pattern.search(line):
                errors.append(
                    f"{rel_name}:{lineno}: external dependency or active HTML tag forbidden"
                )
                break

        if raw_line.startswith(("    ", "\t")):
            continue

        ref_match = REFERENCE_LINK_PATTERN.match(line)
        matches = (ref_match,) if ref_match else INLINE_LINK_PATTERN.finditer(line)
        for match in matches:
            raw_dest = match.group("angled") or match.group("plain")
            dest = ESCAPE_PATTERN.sub(r"\1", raw_dest)
            relative_links.append((lineno, dest))

    if not title:
        errors.append(f"{rel_name}: missing '# ' H1 title")

    docs_root_resolved = docs_root.resolve()
    for lineno, target in relative_links:
        parsed = urlsplit(target)
        scheme = parsed.scheme.lower()
        if scheme in ("http", "https", "mailto"):
            continue
        path = unquote(parsed.path)
        if not path and not scheme:
            continue
        if path.startswith("/"):
            errors.append(f"{rel_name}:{lineno}: root-relative URL {target!r} breaks offline mirrors")
            continue
        if scheme or parsed.netloc:
            errors.append(f"{rel_name}:{lineno}: non-relative URL {target!r}")
            continue
        try:
            resolved = (md_path.parent / path).resolve()
            if not resolved.is_relative_to(docs_root_resolved) or not resolved.exists():
                errors.append(f"{rel_name}:{lineno}: unresolved relative path {target!r}")
        except (OSError, RuntimeError, ValueError):
            errors.append(f"{rel_name}:{lineno}: unresolved relative path {target!r}")

    if require_open_scope_notice and not OPEN_SCOPE_NOTICE_PATTERN.search(content):
        errors.append(
            f"{rel_name}: missing explicit notice that hosting providers, legal structure and permanent member applications remain open"
        )

    if errors:
        raise ValidationError("\n".join(errors))

    return ParsedMarkdownSummary(title=title, relative_links=tuple(relative_links))


def validate_launch_docs(docs_root: Path) -> dict[str, Any]:
    """Validate canonical Markdown launch documents for Phase 3 readiness."""
    if not docs_root.is_dir():
        raise ValidationError(f"launch docs root does not exist: {docs_root}")

    errors: list[str] = []
    for rel_path in EXPECTED_LAUNCH_DOCS:
        if not (docs_root / rel_path).is_file():
            errors.append(f"missing required launch document: {rel_path}")

    titles: dict[str, str] = {}
    for rel_path in _collect_launch_doc_relpaths(docs_root):
        md_path = docs_root / rel_path
        if not md_path.is_file():
            continue
        try:
            summary = validate_markdown_file(
                md_path,
                docs_root,
                require_open_scope_notice=(rel_path == "README.md"),
            )
            titles[rel_path] = summary.title
        except ValidationError as exc:
            errors.append(str(exc))

    if errors:
        raise ValidationError("\n".join(errors))

    return {
        "docs_root": str(docs_root),
        "markdown_docs": sorted(titles),
        "titles": titles,
    }


validate_site = validate_launch_docs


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


def _copy_payload_tree(
    docs_root: Path,
    spec_path: Path,
    rel_paths: list[str],
    target_dir: Path,
) -> None:
    target_dir.mkdir(parents=True, exist_ok=True)
    for rel in sorted(rel_paths):
        src = docs_root / rel
        dst = target_dir / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
    spec_dst = target_dir / "specs" / spec_path.name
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


def _build_freenet_bundle(
    docs_root: Path,
    spec_path: Path,
    rel_paths: list[str],
    bundle_dir: Path,
) -> dict[str, Any]:
    web_dir = bundle_dir / "web"
    _copy_payload_tree(docs_root, spec_path, rel_paths, web_dir)
    freenet_toml = "\n".join(
        [
            'name = "digital-commonwealth-launch"',
            'version = "0.1.0-draft"',
            'entrypoint = "README.md"',
            'foundation_selected = "pear-hypercore"',
            'archive = "website-archive.tar.xz"',
            'specs_entrypoint = "specs/capabilities-v0.json"',
            "",
        ]
    )
    (bundle_dir / "freenet.toml").write_text(freenet_toml, encoding="utf-8")
    _write_deterministic_tar_xz(web_dir, bundle_dir / "website-archive.tar.xz")
    return _write_bundle_manifest(bundle_dir, "freenet", "freenet-website-contract")


def _build_pear_bundle(
    docs_root: Path,
    spec_path: Path,
    rel_paths: list[str],
    bundle_dir: Path,
) -> dict[str, Any]:
    assets_dir = bundle_dir / "assets"
    _copy_payload_tree(docs_root, spec_path, rel_paths, assets_dir)
    package_json = {
        "name": "digital-commonwealth-launch",
        "version": "0.1.0-draft",
        "description": "Self-contained Digital Commonwealth Phase 3 Markdown launch bundle (ADR 0001 ratified Pear / Hypercore foundation).",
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
            "entrypoint": "assets/README.md",
            "capabilities_spec": "assets/specs/capabilities-v0.json"
        }
    }
    _write_json(bundle_dir / "package.json", package_json)

    index_js = """'use strict'
// Offline loopback Markdown and JSON asset server for Bare / Node.js Pear bundles.
// Serves local assets/ strictly on 127.0.0.1 with zero external network calls.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const ASSETS_ROOT = path.resolve(__dirname, 'assets')
const MIME = {
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
}

function startStaticServer (port = 0) {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0].split('#')[0]
    const rel = cleanPath === '/' ? 'README.md' : cleanPath.replace(/^\\/+/, '')
    const target = path.resolve(ASSETS_ROOT, rel)
    if (!target.startsWith(ASSETS_ROOT + path.sep) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const ext = path.extname(target)
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; script-src 'none'; connect-src 'none'"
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


def _build_urbit_bundle(
    docs_root: Path,
    spec_path: Path,
    rel_paths: list[str],
    bundle_dir: Path,
) -> dict[str, Any]:
    web_dir = bundle_dir / "web"
    _copy_payload_tree(docs_root, spec_path, rel_paths, web_dir)
    # Standard static Clay desk markers without committing a foundation-specific Gall app.
    (bundle_dir / "desk.bill").write_text("~\n", encoding="utf-8")
    (bundle_dir / "sys.kelvin").write_text("[%zuse 412]\n", encoding="utf-8")
    return _write_bundle_manifest(bundle_dir, "urbit", "urbit-clay-web-desk")


def build_all_bundles(
    docs_root: Path,
    spec_path: Path,
    output_dir: Path,
) -> dict[str, Any]:
    """Validate Phase 3 inputs and build reproducible packages for all 3 finalists."""
    docs_report = validate_launch_docs(docs_root)
    spec_report = validate_capabilities_spec(spec_path)
    rel_paths = docs_report["markdown_docs"]

    if output_dir.exists():
        shutil.rmtree(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    freenet_manifest = _build_freenet_bundle(docs_root, spec_path, rel_paths, output_dir / "freenet-website")
    pear_manifest = _build_pear_bundle(docs_root, spec_path, rel_paths, output_dir / "pear-bare")
    urbit_manifest = _build_urbit_bundle(docs_root, spec_path, rel_paths, output_dir / "urbit-clay-desk")

    source_digests = {
        rel: _sha256_file(docs_root / rel)
        for rel in sorted(rel_paths)
    }
    source_digests[f"specs/{spec_path.name}"] = _sha256_file(spec_path)

    release_manifest = {
        "phase": "phase3-public-launch",
        "spec_version": spec_report["spec_version"],
        "foundation_selected": "pear-hypercore",
        "approved_finalists": ["freenet", "pear-hypercore", "urbit"],
        "docs_validation": docs_report,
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
    return repo_root, phase_dir / "specs" / "capabilities-v0.json"


def main(argv: list[str] | None = None) -> int:
    default_docs_root, default_spec = _default_paths()
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)

    val_p = subparsers.add_parser("validate", help="Validate Markdown launch docs and specs/capabilities-v0.json")
    val_p.add_argument("--docs-root", "--site-dir", dest="docs_root", type=Path, default=default_docs_root)
    val_p.add_argument("--spec-path", type=Path, default=default_spec)
    val_p.add_argument("--json", action="store_true")

    build_p = subparsers.add_parser("build", help="Validate and build 3-finalist distribution bundles")
    build_p.add_argument("--docs-root", "--site-dir", dest="docs_root", type=Path, default=default_docs_root)
    build_p.add_argument("--spec-path", type=Path, default=default_spec)
    build_p.add_argument("--output-dir", type=Path, required=True)
    build_p.add_argument("--json", action="store_true")

    args = parser.parse_args(argv)
    try:
        if args.command == "validate":
            result = {
                "docs": validate_launch_docs(args.docs_root),
                "capabilities": validate_capabilities_spec(args.spec_path),
            }
        else:
            result = build_all_bundles(args.docs_root, args.spec_path, args.output_dir)
    except ValidationError as exc:
        print(f"VALIDATION FAILED:\n{exc}", file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(result, indent=2, sort_keys=True))
    else:
        if args.command == "validate":
            print(
                f"Validated {len(result['docs']['markdown_docs'])} Markdown launch docs and "
                f"{result['capabilities']['capability_count']} capabilities ({result['capabilities']['spec_version']})."
            )
        else:
            print(f"Built reproducible Phase 3 bundles in {args.output_dir}:")
            for name, meta in result["bundles"].items():
                print(f"  - {name} ({meta['layout']}): {meta['file_count']} files, sha256={meta['bundle_sha256']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
