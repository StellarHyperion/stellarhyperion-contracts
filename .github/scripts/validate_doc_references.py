#!/usr/bin/env python3
"""Validate referenced test artifacts, package scripts, and Foundry selectors in contributor docs."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
from pathlib import Path
import re
import sys


HEADING_RE = re.compile(r"^(#{1,6})\s+(.*\S)\s*$")
FENCE_RE = re.compile(r"^\s*(```|~~~)")
TESTDATA_PATH_RE = re.compile(r"(?<![A-Za-z0-9_.-])(testdata/[A-Za-z0-9_./\*-]+)")
NPM_RUN_RE = re.compile(
    r"(?:npm(?:\s+--prefix\s+(?P<prefix>[^\s`'\"]+))?\s+run\s+(?P<script>[A-Za-z0-9_:-]+))"
)
FORGE_FLAG_RE = re.compile(
    r"--match-(?P<kind>path|contract|test)(?:=|\s+)(?:'([^']+)'|\"([^\"]+)\"|([^\s`'\";|&]+))"
)
SOL_CONTRACT_RE = re.compile(r"^\s*(?:abstract\s+)?contract\s+([A-Za-z0-9_]+)\b", re.MULTILINE)
SOL_FUNCTION_RE = re.compile(r"^\s*function\s+([A-Za-z0-9_]+)\s*\(", re.MULTILINE)


@dataclass(frozen=True)
class StaleReference:
    doc_path: str
    heading: str
    category: str
    reference: str
    reason: str

    def format_line(self) -> str:
        return f"{self.doc_path} [{self.heading}]: {self.category} `{self.reference}` ({self.reason})"


def iter_contributor_docs(repo_root: Path) -> list[Path]:
    docs: list[Path] = []
    for candidate in (
        repo_root / "README.md",
        repo_root / ".github" / "CONTRIBUTING.md",
        repo_root / "packages" / "protocol" / "README.md",
    ):
        if candidate.is_file():
            docs.append(candidate)
    docs_dir = repo_root / "docs"
    if docs_dir.is_dir():
        docs.extend(sorted(p for p in docs_dir.glob("*.md") if p.is_file()))
    return docs


def load_package_scripts(package_json: Path) -> set[str]:
    if not package_json.is_file():
        return set()
    data = json.loads(package_json.read_text(encoding="utf-8"))
    scripts = data.get("scripts")
    if not isinstance(scripts, dict):
        return set()
    return {str(name) for name in scripts}


def index_foundry_targets(evm_root: Path) -> tuple[list[str], set[str], set[str]]:
    test_root = evm_root / "test"
    rel_paths: list[str] = []
    contracts: set[str] = set()
    functions: set[str] = set()
    if not test_root.is_dir():
        return rel_paths, contracts, functions

    for sol_file in sorted(test_root.rglob("*.sol")):
        rel_paths.append(sol_file.relative_to(evm_root).as_posix())
        content = sol_file.read_text(encoding="utf-8")
        contracts.update(SOL_CONTRACT_RE.findall(content))
        functions.update(SOL_FUNCTION_RE.findall(content))
    return rel_paths, contracts, functions


def _iter_doc_segments(text: str) -> list[tuple[str, str]]:
    """Return (heading, segment_text) pairs, joining wrapped lines per heading."""
    segments: list[tuple[str, list[str]]] = []
    current_heading = "(document root)"
    current_lines: list[str] = []
    in_fence = False

    for line in text.splitlines():
        if FENCE_RE.match(line):
            in_fence = not in_fence
            current_lines.append(line)
            continue
        if not in_fence:
            heading_match = HEADING_RE.match(line)
            if heading_match:
                if current_lines:
                    segments.append((current_heading, current_lines))
                current_heading = f"{heading_match.group(1)} {heading_match.group(2).strip()}"
                current_lines = []
                continue
        current_lines.append(line)

    if current_lines:
        segments.append((current_heading, current_lines))

    return [(heading, "\n".join(lines)) for heading, lines in segments]


def _resolve_npm_package(
    prefix: str | None,
    context_window: str,
    doc_rel: str,
    match_start: int | None = None,
    segment: str | None = None,
) -> str:
    if prefix:
        normalized = prefix.rstrip("/")
        if normalized.endswith("evm"):
            return "evm"
        if normalized.endswith("packages/protocol"):
            return "packages/protocol"
    # Prefer the nearest preceding `cd`/`from` directory so a later directory mention in the
    # same collapsed segment cannot hijack resolution of an earlier npm invocation.
    if segment is not None and match_start is not None:
        before = segment[:match_start]
        cd_matches = list(
            re.finditer(
                r"\b(?:cd|from)\s+[`'\"]?(?:\.\./)*(packages/protocol|evm)(?!/)\b",
                before,
            )
        )
        if cd_matches:
            last = cd_matches[-1].group(1)
            if last == "evm":
                return "evm"
            if last == "packages/protocol":
                return "packages/protocol"
    if re.search(r"\b(?:cd|from)\s+[`'\"]?(?:\.\./)*evm(?!/)\b", context_window) and not re.search(
        r"\b(?:cd|from)\s+[`'\"]?(?:\.\./)*packages/protocol(?!/)\b", context_window
    ):
        return "evm"
    if re.search(r"\b(?:cd|from)\s+[`'\"]?(?:\.\./)*packages/protocol(?!/)\b", context_window):
        return "packages/protocol"
    if re.search(r"\b(?:cd|from)\s+[`'\"]?(?:\.\./)*evm(?!/)\b", context_window):
        return "evm"
    if doc_rel == "packages/protocol/README.md":
        return "packages/protocol"
    if "solhint" in context_window:
        return "evm"
    return "packages/protocol"


def _matches_foundry_path(pattern: str, rel_paths: list[str]) -> bool:
    if any(p == pattern for p in rel_paths):
        return True
    try:
        compiled = re.compile(pattern)
    except re.error:
        return False
    return any(compiled.search(p) for p in rel_paths)


def _matches_foundry_symbol(pattern: str, symbols: set[str]) -> bool:
    if pattern in symbols:
        return True
    try:
        compiled = re.compile(pattern)
    except re.error:
        return False
    return any(compiled.search(sym) for sym in symbols)


def validate_repo_docs(repo_root: Path) -> list[StaleReference]:
    evm_root = repo_root / "evm"
    protocol_scripts = load_package_scripts(repo_root / "packages" / "protocol" / "package.json")
    evm_scripts = load_package_scripts(evm_root / "package.json")
    foundry_paths, foundry_contracts, foundry_functions = index_foundry_targets(evm_root)

    findings: list[StaleReference] = []
    seen: set[tuple[str, str, str, str]] = set()

    def add_finding(doc_rel: str, heading: str, category: str, ref: str, reason: str) -> None:
        key = (doc_rel, heading, category, ref)
        if key in seen:
            return
        seen.add(key)
        findings.append(
            StaleReference(
                doc_path=doc_rel,
                heading=heading,
                category=category,
                reference=ref,
                reason=reason,
            )
        )

    for doc_path in iter_contributor_docs(repo_root):
        doc_rel = doc_path.relative_to(repo_root).as_posix()
        text = doc_path.read_text(encoding="utf-8")
        for heading, segment in _iter_doc_segments(text):
            # 1. Pinned fixture paths under testdata/
            for match in TESTDATA_PATH_RE.finditer(segment):
                raw_path = match.group(1).rstrip(".,:;)`'\"")
                if "*" in raw_path or "?" in raw_path:
                    import glob as _glob
                    if not _glob.glob(str(repo_root / raw_path)):
                        add_finding(
                            doc_rel,
                            heading,
                            "fixture-path",
                            raw_path,
                            "glob matches no files in repository",
                        )
                    continue
                target = repo_root / raw_path
                if not target.exists():
                    add_finding(
                        doc_rel,
                        heading,
                        "fixture-path",
                        raw_path,
                        "path does not exist in repository",
                    )

            # 2. Package scripts (npm run <script>)
            for match in NPM_RUN_RE.finditer(segment):
                prefix = match.group("prefix")
                script = match.group("script")
                start = max(0, match.start() - 160)
                end = min(len(segment), match.end() + 80)
                window = segment[start:end]
                in_protocol = script in protocol_scripts
                in_evm = script in evm_scripts
                if in_protocol and not in_evm:
                    pkg = "packages/protocol"
                elif in_evm and not in_protocol:
                    pkg = "evm"
                else:
                    pkg = _resolve_npm_package(prefix, window, doc_rel, match.start(), segment)
                available = evm_scripts if pkg == "evm" else protocol_scripts
                if script not in available:
                    add_finding(
                        doc_rel,
                        heading,
                        "package-script",
                        f"{pkg}: npm run {script}",
                        f"script `{script}` not found in {pkg}/package.json",
                    )

            # 3. Example Foundry test names, contracts, and paths (including line-wrapped commands)
            collapsed = re.sub(r"\\\n\s*", " ", segment)
            collapsed = re.sub(r"\n(?!\n)", " ", collapsed)
            for match in FORGE_FLAG_RE.finditer(collapsed):
                kind = match.group("kind")
                pattern = match.group(2) or match.group(3) or match.group(4) or ""
                if not pattern:
                    continue
                if kind == "path":
                    if not _matches_foundry_path(pattern, foundry_paths):
                        add_finding(
                            doc_rel,
                            heading,
                            "foundry-path",
                            pattern,
                            "no Foundry test file under evm/test matches path",
                        )
                elif kind == "contract":
                    if not _matches_foundry_symbol(pattern, foundry_contracts):
                        add_finding(
                            doc_rel,
                            heading,
                            "foundry-contract",
                            pattern,
                            "no Foundry test contract under evm/test matches selector",
                        )
                elif kind == "test":
                    if not _matches_foundry_symbol(pattern, foundry_functions):
                        add_finding(
                            doc_rel,
                            heading,
                            "foundry-test",
                            pattern,
                            "no Foundry test function under evm/test matches selector",
                        )

    return findings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parents[2],
        help="Repository root directory",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit JSON output instead of human-readable lines",
    )
    args = parser.parse_args(argv)
    findings = validate_repo_docs(args.root.resolve())

    if args.json:
        payload = [
            {
                "doc_path": f.doc_path,
                "heading": f.heading,
                "category": f.category,
                "reference": f.reference,
                "reason": f.reason,
            }
            for f in findings
        ]
        print(json.dumps(payload, indent=2))
    elif findings:
        print(f"Found {len(findings)} stale contributor doc reference(s):", file=sys.stderr)
        for finding in findings:
            print(f"  - {finding.format_line()}", file=sys.stderr)
    else:
        print("All contributor doc fixture paths, package scripts, and Foundry selectors resolved.")

    return 1 if findings else 0


if __name__ == "__main__":
    raise SystemExit(main())
