#!/usr/bin/env python3
"""Generate a pull request impact map from git diff and import relationships."""

from __future__ import annotations

import argparse
import json
import os
import posixpath
import re
import subprocess
import sys
from collections import defaultdict, deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable


JS_EXTENSIONS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
PY_EXTENSIONS = (".py",)
GO_EXTENSIONS = (".go",)
RUST_EXTENSIONS = (".rs",)
PARSED_EXTENSIONS = JS_EXTENSIONS + PY_EXTENSIONS + GO_EXTENSIONS
SUPPORTED_EXTENSIONS = PARSED_EXTENSIONS + RUST_EXTENSIONS
COVERAGE_FULL_REPO_LIMIT = 8000
DOC_EXTENSIONS = (".md", ".mdx", ".rst", ".txt", ".adoc")
ASSET_EXTENSIONS = (
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".svg",
    ".webp",
    ".ico",
    ".mp4",
    ".mov",
    ".webm",
    ".mp3",
    ".wav",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
)
CONFIG_EXTENSIONS = (".json", ".yaml", ".yml", ".toml", ".ini", ".env")

SKIP_DIRS = {
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    ".next",
    "dist",
    "build",
    "coverage",
    "__pycache__",
    ".venv",
    "venv",
}

def path_segment_pattern(*segments: str) -> re.Pattern[str]:
    joined = "|".join(re.escape(segment) for segment in segments)
    return re.compile(rf"(^|/)({joined})(/|\.|$)", re.I)


BOUNDARY_PATTERNS = {
    "auth/security/permissions": path_segment_pattern("auth", "security", "permission", "permissions"),
    "billing/payment": path_segment_pattern("billing", "payment", "payments", "stripe", "invoice", "invoices", "checkout"),
    "database/schema/model": path_segment_pattern("db", "database", "migration", "migrations", "schema", "schemas", "model", "models"),
    "api/route/handler": path_segment_pattern("api", "apis", "route", "routes", "controller", "controllers", "handler", "handlers", "middleware", "middlewares"),
    "config/env": re.compile(r"(^|/)(config|env|\.env)(/|\.|$)|\.config\.", re.I),
    "package/dependencies": re.compile(r"(^|/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|requirements.*\.txt|poetry\.lock|pyproject\.toml|go\.mod|go\.sum)$", re.I),
    "ci/deployment": path_segment_pattern(".github", "vercel.json", "netlify.toml", "Dockerfile", "docker-compose", "deploy", "deployment", "deployments", "ci"),
    "public/shared/generated": path_segment_pattern("public", "shared", "common", "utils", "lib", "client", "generated", "__generated__", "feature-flag", "feature-flags", "flags"),
}

TEST_PATTERN = re.compile(r"(^|/)(tests?|__tests__|spec|e2e)/|(\.|_)(test|spec)\.(ts|tsx|js|jsx|py)$", re.I)
PROD_EXT_PATTERN = re.compile(r"\.(ts|tsx|js|jsx|mjs|cjs|py|go)$", re.I)
GENERATED_PATTERN = re.compile(r"(^|/)(generated|__generated__|gen|dist|build|coverage)/|(\.generated\.|\.gen\.)", re.I)
PUBLIC_INTERFACE_PATTERN = re.compile(r"(^|/)(index|main|mod)\.(ts|tsx|js|jsx|mjs|cjs|py|go)$|(^|/)__init__\.py$", re.I)
CI_CONFIG_PATTERN = re.compile(
    r"(^|/)(\.github|\.circleci|\.buildkite|\.gitlab-ci|Dockerfile|docker-compose|vercel\.json|netlify\.toml|turbo\.json|vite\.config|webpack\.config|rollup\.config|babel\.config|jest\.config|tsconfig|eslint|prettier|metro\.config|app\.config|eas\.json)",
    re.I,
)

JS_IMPORT_RE = re.compile(
    r"(?:import\s+(?:[^'\"\n]+\s+from\s+)?|export\s+(?:[^'\"\n]+\s+from\s+)|require\s*\(|import\s*\()\s*['\"]([^'\"]+)['\"]",
    re.M,
)
PY_FROM_RE = re.compile(r"^\s*from\s+([.\w]+)\s+import\s+", re.M)
PY_IMPORT_RE = re.compile(r"^\s*import\s+([.\w]+)", re.M)
GO_IMPORT_RE = re.compile(r"^\s*import\s+(?:\(\s*)?\"([^\"]+)\"", re.M)
GO_BLOCK_IMPORT_RE = re.compile(r"^\s*\"([^\"]+)\"", re.M)


@dataclass(frozen=True)
class Edge:
    source: str
    target: str
    kind: str
    inferred: bool = False


@dataclass
class ChangedFile:
    path: str
    status: str
    added: int = 0
    deleted: int = 0
    boundary_reasons: list[str] = field(default_factory=list)

    @property
    def changed_lines(self) -> int:
        return self.added + self.deleted


@dataclass
class ImpactResult:
    repo_files: list[str]
    source_files: list[str]
    changed: list[ChangedFile]
    edges: list[Edge]
    direct_dependencies: dict[str, set[str]]
    reverse_dependencies: dict[str, set[str]]
    dependent_counts: dict[str, int]
    impacted_by_depth: dict[str, int]
    risk_level: str
    risk_score: int
    risk_drivers: list[str]
    modules: dict[str, set[str]]
    organs: dict[str, set[str]]
    high_churn_files: set[str]
    changed_test_paths: set[str]
    diagram: str


@dataclass(frozen=True)
class JsPathMapping:
    pattern: str
    targets: tuple[str, ...]


@dataclass(frozen=True)
class JsConfig:
    path: str
    directory: str
    base_url: str
    mappings: tuple[JsPathMapping, ...]


@dataclass(frozen=True)
class JsWorkspaceExport:
    pattern: str
    targets: tuple[str, ...]


@dataclass(frozen=True)
class JsWorkspacePackage:
    name: str
    root: str
    root_entries: tuple[str, ...]
    exports: tuple[JsWorkspaceExport, ...]


@dataclass(frozen=True)
class JsResolverContext:
    configs: tuple[JsConfig, ...]
    workspace_packages: dict[str, JsWorkspacePackage]


def run_git(args: list[str], cwd: Path, check: bool = True) -> str:
    completed = subprocess.run(
        ["git", *args],
        cwd=cwd,
        check=False,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if check and completed.returncode != 0:
        raise RuntimeError(completed.stderr.strip() or f"git {' '.join(args)} failed")
    return completed.stdout


def repo_root() -> Path:
    try:
        return Path(run_git(["rev-parse", "--show-toplevel"], Path.cwd()).strip())
    except RuntimeError:
        return Path.cwd()


def parse_name_status(raw: str) -> dict[str, str]:
    changed: dict[str, str] = {}
    for line in raw.splitlines():
        parts = line.split("\t")
        if not parts:
            continue
        status = parts[0]
        if status.startswith("R") and len(parts) >= 3:
            changed[parts[2]] = status
        elif len(parts) >= 2:
            changed[parts[1]] = status
    return changed


def parse_numstat(raw: str) -> dict[str, tuple[int, int]]:
    stats: dict[str, tuple[int, int]] = {}
    for line in raw.splitlines():
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        added = 0 if parts[0] == "-" else int(parts[0])
        deleted = 0 if parts[1] == "-" else int(parts[1])
        path = parts[-1]
        if " => " in path:
            path = path.split(" => ", 1)[1].strip("{}")
        stats[path] = (added, deleted)
    return stats


def list_tracked_files(root: Path) -> list[str]:
    raw = run_git(["ls-files", "-z"], root, check=False)
    if raw:
        return sorted(path for path in raw.split("\0") if path)

    files: list[str] = []
    for current, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        current_path = Path(current)
        for name in names:
            path = current_path / name
            if path.is_file():
                files.append(path.relative_to(root).as_posix())
    return sorted(files)


def list_source_files(root: Path, repo_files: Iterable[str]) -> list[str]:
    return sorted(rel for rel in repo_files if (root / rel).suffix in SUPPORTED_EXTENSIONS)


def list_repo_files(root: Path) -> list[str]:
    files: list[str] = []
    for current, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        current_path = Path(current)
        for name in names:
            path = current_path / name
            rel = path.relative_to(root).as_posix()
            if path.suffix in SUPPORTED_EXTENSIONS:
                files.append(rel)
    return sorted(files)


def read_text(root: Path, rel: str) -> str:
    try:
        return (root / rel).read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return (root / rel).read_text(encoding="utf-8", errors="ignore")
    except FileNotFoundError:
        return ""


def strip_js_comments(text: str) -> str:
    stripped: list[str] = []
    index = 0
    state = "code"
    while index < len(text):
        char = text[index]
        next_char = text[index + 1] if index + 1 < len(text) else ""

        if state == "block_comment":
            if char == "*" and next_char == "/":
                stripped.extend((" ", " "))
                index += 2
                state = "code"
                continue
            stripped.append(char if char in "\r\n" else " ")
            index += 1
            continue

        if state != "code":
            stripped.append(char)
            if char == "\\" and index + 1 < len(text):
                stripped.append(text[index + 1])
                index += 2
                continue
            if char == state:
                state = "code"
            index += 1
            continue

        if char in {"'", '"', "`"}:
            stripped.append(char)
            state = char
            index += 1
        elif char == "/" and next_char == "/":
            stripped.extend((" ", " "))
            index += 2
            while index < len(text) and text[index] not in "\r\n":
                stripped.append(" ")
                index += 1
        elif char == "/" and next_char == "*":
            stripped.extend((" ", " "))
            index += 2
            state = "block_comment"
        else:
            stripped.append(char)
            index += 1
    return "".join(stripped)


def js_imports(text: str) -> Iterable[str]:
    for match in JS_IMPORT_RE.finditer(strip_js_comments(text)):
        yield match.group(1)


def py_imports(text: str) -> Iterable[str]:
    for match in PY_FROM_RE.finditer(text):
        yield match.group(1)
    for match in PY_IMPORT_RE.finditer(text):
        yield match.group(1).split(",", 1)[0].strip()


def go_imports(text: str) -> Iterable[str]:
    for match in GO_IMPORT_RE.finditer(text):
        yield match.group(1)
    for match in GO_BLOCK_IMPORT_RE.finditer(text):
        yield match.group(1)


def repo_parent(path: str) -> str:
    parent = Path(path).parent.as_posix()
    return "" if parent == "." else parent


def normalize_repo_path(path: str) -> str | None:
    cleaned = path.replace("\\", "/")
    if posixpath.isabs(cleaned):
        return None
    normalized = posixpath.normpath(cleaned)
    if normalized == ".":
        return ""
    if normalized == ".." or normalized.startswith("../"):
        return None
    return normalized


def join_repo_path(base: str, path: str) -> str | None:
    cleaned = path.replace("\\", "/")
    if posixpath.isabs(cleaned):
        return None
    return normalize_repo_path(posixpath.join(base, cleaned) if base else cleaned)


def unique_ordered(values: Iterable[str]) -> tuple[str, ...]:
    seen: set[str] = set()
    ordered: list[str] = []
    for value in values:
        if value not in seen:
            seen.add(value)
            ordered.append(value)
    return tuple(ordered)


def strip_json_trailing_commas(text: str) -> str:
    stripped: list[str] = []
    in_string = False
    escaped = False
    index = 0
    while index < len(text):
        char = text[index]
        if in_string:
            stripped.append(char)
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            index += 1
            continue

        if char == '"':
            in_string = True
            stripped.append(char)
        elif char == ",":
            next_index = index + 1
            while next_index < len(text) and text[next_index].isspace():
                next_index += 1
            if next_index >= len(text) or text[next_index] not in "}]":
                stripped.append(char)
        else:
            stripped.append(char)
        index += 1
    return "".join(stripped)


def read_jsonc_object(root: Path, rel: str) -> dict[str, Any] | None:
    text = read_text(root, rel)
    if not text.strip():
        return None
    try:
        parsed = json.loads(strip_json_trailing_commas(strip_js_comments(text)))
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def js_candidate_paths(base: str) -> list[str]:
    normalized_base = normalize_repo_path(base)
    if normalized_base is None:
        return []
    candidates: list[str] = []
    if not normalized_base:
        candidates.extend(f"index{ext}" for ext in JS_EXTENSIONS)
    elif Path(normalized_base).suffix:
        candidates.append(normalized_base)
    else:
        candidates.extend(normalized_base + ext for ext in JS_EXTENSIONS)
        candidates.extend(f"{normalized_base}/index{ext}" for ext in JS_EXTENSIONS)
    return [candidate for candidate in candidates if normalize_repo_path(candidate) is not None]


def resolve_js_candidate(base: str, file_set: set[str]) -> str | None:
    for candidate in js_candidate_paths(base):
        normalized = normalize_repo_path(candidate)
        if normalized and normalized in file_set and Path(normalized).suffix in JS_EXTENSIONS:
            return normalized
    return None


def resolve_unique_js_candidate(bases: Iterable[str], file_set: set[str]) -> str | None:
    resolved = {target for base in bases if (target := resolve_js_candidate(base, file_set))}
    if len(resolved) == 1:
        return next(iter(resolved))
    return None


def resolve_first_js_candidate(bases: Iterable[str], file_set: set[str]) -> str | None:
    for base in bases:
        target = resolve_js_candidate(base, file_set)
        if target:
            return target
    return None


def match_single_star_pattern(pattern: str, value: str) -> str | None:
    if pattern.count("*") > 1:
        return None
    if "*" not in pattern:
        return "" if pattern == value else None
    prefix, suffix = pattern.split("*", 1)
    if not value.startswith(prefix) or (suffix and not value.endswith(suffix)):
        return None
    end = len(value) - len(suffix) if suffix else len(value)
    if end < len(prefix):
        return None
    return value[len(prefix) : end]


def substitute_single_star(pattern: str, replacement: str) -> str | None:
    if pattern.count("*") > 1:
        return None
    if "*" not in pattern:
        return pattern
    return pattern.replace("*", replacement, 1)


def js_module_path_variants(path: str) -> set[str]:
    normalized = normalize_repo_path(path)
    if normalized is None:
        return set()
    variants = {normalized}
    without_extension = normalized
    for extension in JS_EXTENSIONS:
        if normalized.endswith(extension):
            without_extension = normalized[: -len(extension)]
            variants.add(without_extension)
            break
    parsed = Path(without_extension)
    if parsed.name == "index":
        parent = parsed.parent.as_posix()
        if parent != ".":
            variants.add(parent)
    return {variant for variant in variants if variant}


def path_is_under(path: str, directory: str) -> bool:
    if not directory:
        return True
    return path == directory or path.startswith(f"{directory}/")


def resolve_js_config_extends(config_path: str, extends_value: Any, tracked_files: set[str]) -> str | None:
    if not isinstance(extends_value, str) or not extends_value.startswith("."):
        return None
    base = join_repo_path(repo_parent(config_path), extends_value)
    if base is None:
        return None
    candidates = [base] if Path(base).suffix else [base, f"{base}.json", f"{base}/tsconfig.json", f"{base}/jsconfig.json"]
    for candidate in candidates:
        if candidate in tracked_files:
            return candidate
    return None


def build_js_path_mappings(paths: Any, base_url: str) -> tuple[JsPathMapping, ...]:
    if not isinstance(paths, dict):
        return ()
    mappings: list[JsPathMapping] = []
    for pattern, target_values in sorted(paths.items()):
        if not isinstance(pattern, str) or pattern.count("*") > 1 or not isinstance(target_values, list):
            continue
        targets: list[str] = []
        for target_value in target_values:
            if not isinstance(target_value, str) or target_value.count("*") > 1:
                continue
            target = join_repo_path(base_url, target_value)
            if target is not None:
                targets.append(target)
        if targets:
            mappings.append(JsPathMapping(pattern, unique_ordered(targets)))
    return tuple(mappings)


def resolve_js_config(
    root: Path,
    rel: str,
    tracked_files: set[str],
    cache: dict[str, JsConfig | None],
    resolving: set[str],
) -> JsConfig | None:
    if rel in cache:
        return cache[rel]
    if rel in resolving:
        return None

    data = read_jsonc_object(root, rel)
    if data is None:
        cache[rel] = None
        return None

    resolving.add(rel)
    base_config = None
    extends_path = resolve_js_config_extends(rel, data.get("extends"), tracked_files)
    if extends_path:
        base_config = resolve_js_config(root, extends_path, tracked_files, cache, resolving)
    resolving.remove(rel)

    directory = repo_parent(rel)
    base_url = base_config.base_url if base_config else directory
    mappings = base_config.mappings if base_config else ()
    compiler_options = data.get("compilerOptions")
    if isinstance(compiler_options, dict):
        configured_base_url = compiler_options.get("baseUrl")
        if isinstance(configured_base_url, str):
            resolved_base_url = join_repo_path(directory, configured_base_url)
            if resolved_base_url is not None:
                base_url = resolved_base_url
        if "paths" in compiler_options:
            mappings = build_js_path_mappings(compiler_options.get("paths"), base_url)

    config = JsConfig(path=rel, directory=directory, base_url=base_url, mappings=mappings)
    cache[rel] = config
    return config


def collect_workspace_patterns(root_package: dict[str, Any]) -> list[str]:
    workspaces = root_package.get("workspaces")
    if isinstance(workspaces, list):
        return [pattern for pattern in workspaces if isinstance(pattern, str) and pattern and not pattern.startswith("!")]
    if isinstance(workspaces, dict) and isinstance(workspaces.get("packages"), list):
        return [pattern for pattern in workspaces["packages"] if isinstance(pattern, str) and pattern and not pattern.startswith("!")]
    return []


def workspace_glob_matches(pattern: str, path: str) -> bool:
    normalized_pattern = pattern.strip("/")
    normalized_path = path.strip("/")
    regex_parts: list[str] = []
    index = 0
    while index < len(normalized_pattern):
        char = normalized_pattern[index]
        if char == "*":
            if index + 1 < len(normalized_pattern) and normalized_pattern[index + 1] == "*":
                regex_parts.append(".*")
                index += 2
            else:
                regex_parts.append("[^/]*")
                index += 1
        elif char == "?":
            regex_parts.append("[^/]")
            index += 1
        else:
            regex_parts.append(re.escape(char))
            index += 1
    return bool(re.match(f"^{''.join(regex_parts)}$", normalized_path))


def workspace_target_path(package_root: str, target: str, *, allow_bare_relative: bool) -> str | None:
    if not isinstance(target, str) or target.count("*") > 1:
        return None
    if not target.startswith(".") and not allow_bare_relative:
        return None
    return join_repo_path(package_root, target)


def collect_export_targets(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if not isinstance(value, dict):
        return []
    targets: list[str] = []
    for key in ("source", "import", "module", "default", "types", "typings", "require"):
        if key in value:
            targets.extend(collect_export_targets(value[key]))
    return targets


def build_workspace_exports(package_data: dict[str, Any], package_root: str) -> tuple[JsWorkspaceExport, ...]:
    exports_value = package_data.get("exports")
    exports: list[JsWorkspaceExport] = []
    if isinstance(exports_value, str):
        target = workspace_target_path(package_root, exports_value, allow_bare_relative=False)
        if target:
            exports.append(JsWorkspaceExport(".", (target,)))
    elif isinstance(exports_value, dict):
        has_subpath_keys = any(isinstance(key, str) and key.startswith(".") for key in exports_value)
        export_items = exports_value.items() if has_subpath_keys else [(".", exports_value)]
        for pattern, value in export_items:
            if not isinstance(pattern, str) or not pattern.startswith(".") or pattern.count("*") > 1:
                continue
            targets = [
                target
                for target_value in collect_export_targets(value)
                if (target := workspace_target_path(package_root, target_value, allow_bare_relative=False))
            ]
            if targets:
                exports.append(JsWorkspaceExport(pattern, unique_ordered(targets)))
    return tuple(exports)


def build_workspace_root_entries(package_data: dict[str, Any], package_root: str, exports: tuple[JsWorkspaceExport, ...]) -> tuple[str, ...]:
    entries: list[str] = []
    for export in exports:
        if export.pattern == ".":
            entries.extend(export.targets)
    for field_name in ("source", "module", "main", "types", "typings"):
        field_value = package_data.get(field_name)
        if isinstance(field_value, str):
            entry = workspace_target_path(package_root, field_value, allow_bare_relative=True)
            if entry:
                entries.append(entry)
    entries.append(package_root)
    return unique_ordered(entries)


def discover_workspace_packages(root: Path, tracked_files: set[str]) -> dict[str, JsWorkspacePackage]:
    if "package.json" not in tracked_files:
        return {}
    root_package = read_jsonc_object(root, "package.json")
    if root_package is None:
        return {}
    patterns = collect_workspace_patterns(root_package)
    if not patterns:
        return {}

    packages_by_name: dict[str, JsWorkspacePackage] = {}
    duplicate_names: set[str] = set()
    package_json_paths = sorted(path for path in tracked_files if path.endswith("/package.json"))
    for package_json_path in package_json_paths:
        package_root = repo_parent(package_json_path)
        if not any(workspace_glob_matches(pattern, package_root) for pattern in patterns):
            continue
        package_data = read_jsonc_object(root, package_json_path)
        if package_data is None:
            continue
        package_name = package_data.get("name")
        if not isinstance(package_name, str) or not package_name:
            continue
        exports = build_workspace_exports(package_data, package_root)
        package = JsWorkspacePackage(
            name=package_name,
            root=package_root,
            root_entries=build_workspace_root_entries(package_data, package_root, exports),
            exports=exports,
        )
        if package_name in packages_by_name:
            duplicate_names.add(package_name)
        packages_by_name[package_name] = package

    return {name: package for name, package in packages_by_name.items() if name not in duplicate_names}


def build_js_resolver_context(root: Path, file_set: set[str]) -> JsResolverContext:
    tracked_files = set(list_tracked_files(root)) | file_set
    config_paths = sorted(path for path in tracked_files if Path(path).name in {"tsconfig.json", "jsconfig.json"})
    cache: dict[str, JsConfig | None] = {}
    configs = [
        config
        for config_path in config_paths
        if (config := resolve_js_config(root, config_path, tracked_files, cache, set())) is not None
    ]
    return JsResolverContext(configs=tuple(configs), workspace_packages=discover_workspace_packages(root, tracked_files))


def nearest_js_config(importer: str, context: JsResolverContext) -> JsConfig | None:
    importer_dir = repo_parent(importer)
    candidates = [config for config in context.configs if path_is_under(importer_dir, config.directory)]
    if not candidates:
        return None
    return max(candidates, key=lambda config: len(config.directory))


def resolve_js_alias_import(import_path: str, importer: str, file_set: set[str], context: JsResolverContext) -> str | None:
    config = nearest_js_config(importer, context)
    if not config:
        return None
    bases: list[str] = []
    for mapping in config.mappings:
        replacement = match_single_star_pattern(mapping.pattern, import_path)
        if replacement is None:
            continue
        for target_pattern in mapping.targets:
            target = substitute_single_star(target_pattern, replacement)
            if target is not None:
                bases.append(target)
    return resolve_unique_js_candidate(bases, file_set)


def split_package_import(import_path: str) -> tuple[str, str]:
    parts = import_path.split("/")
    if import_path.startswith("@"):
        if len(parts) < 2:
            return import_path, ""
        return "/".join(parts[:2]), "/".join(parts[2:])
    return parts[0], "/".join(parts[1:])


def matching_workspace_export_bases(package: JsWorkspacePackage, subpath: str) -> list[str]:
    requested = "." if not subpath else f"./{subpath}"
    bases: list[str] = []
    for export in package.exports:
        replacement = match_single_star_pattern(export.pattern, requested)
        if replacement is None:
            continue
        for target_pattern in export.targets:
            target = substitute_single_star(target_pattern, replacement)
            if target is not None:
                bases.append(target)
    return bases


def resolve_js_workspace_import(import_path: str, file_set: set[str], context: JsResolverContext) -> str | None:
    package_name, subpath = split_package_import(import_path)
    package = context.workspace_packages.get(package_name)
    if not package:
        return None
    if not subpath:
        return resolve_first_js_candidate(package.root_entries, file_set)

    export_bases = matching_workspace_export_bases(package, subpath)
    if export_bases:
        return resolve_unique_js_candidate(export_bases, file_set)

    fallback = join_repo_path(package.root, subpath)
    return resolve_js_candidate(fallback, file_set) if fallback else None


def js_alias_search_terms_for_target(target: str, context: JsResolverContext) -> set[str]:
    terms: set[str] = set()
    target_variants = js_module_path_variants(target)
    for config in context.configs:
        for mapping in config.mappings:
            for target_pattern in mapping.targets:
                for target_variant in target_variants:
                    replacement = match_single_star_pattern(target_pattern, target_variant)
                    if replacement is None:
                        continue
                    import_path = substitute_single_star(mapping.pattern, replacement)
                    if import_path:
                        terms.add(import_path)
    return terms


def js_workspace_search_terms_for_target(target: str, context: JsResolverContext) -> set[str]:
    terms: set[str] = set()
    for package in context.workspace_packages.values():
        if not path_is_under(target, package.root):
            continue
        if any(target in js_candidate_paths(entry) for entry in package.root_entries):
            terms.add(package.name)

        relative_target = target[len(package.root) :].lstrip("/") if package.root else target
        for variant in js_module_path_variants(relative_target):
            terms.add(f"{package.name}/{variant}")

        target_variants = js_module_path_variants(target)
        for export in package.exports:
            if export.pattern == ".":
                continue
            for target_pattern in export.targets:
                for target_variant in target_variants:
                    replacement = match_single_star_pattern(target_pattern, target_variant)
                    if replacement is None:
                        continue
                    requested = substitute_single_star(export.pattern, replacement)
                    if not requested:
                        continue
                    subpath = requested[2:] if requested.startswith("./") else requested
                    if subpath and subpath != ".":
                        terms.add(f"{package.name}/{subpath}")
    return terms


def js_local_import_search_terms(target: str, context: JsResolverContext) -> set[str]:
    if Path(target).suffix not in JS_EXTENSIONS:
        return set()
    return js_alias_search_terms_for_target(target, context) | js_workspace_search_terms_for_target(target, context)


def resolve_js_import(import_path: str, importer: str, file_set: set[str], context: JsResolverContext | None = None) -> tuple[str | None, bool]:
    if not import_path.startswith("."):
        if context:
            target = resolve_js_alias_import(import_path, importer, file_set, context)
            if target:
                return target, False
            target = resolve_js_workspace_import(import_path, file_set, context)
            if target:
                return target, False
        return None, True
    base = posixpath.normpath((Path(importer).parent / import_path).as_posix())
    target = resolve_js_candidate(base, file_set)
    if target:
        return target, False
    return posixpath.normpath(base), True


def module_to_path(module: str, importer: str, file_set: set[str]) -> tuple[str | None, bool]:
    if module.startswith("."):
        dots = len(module) - len(module.lstrip("."))
        remainder = module[dots:].replace(".", "/")
        base_dir = Path(importer).parent
        for _ in range(max(dots - 1, 0)):
            base_dir = base_dir.parent
        base = (base_dir / remainder).as_posix() if remainder else base_dir.as_posix()
    else:
        base = module.replace(".", "/")
    base = posixpath.normpath(base)

    candidates = [f"{base}.py", f"{base}/__init__.py"]
    for candidate in candidates:
        normalized = posixpath.normpath(Path(candidate).as_posix())
        if normalized in file_set:
            return normalized, False
    return posixpath.normpath(base), True


def resolve_go_import(import_path: str, importer: str, file_set: set[str]) -> tuple[str | None, bool]:
    if import_path.startswith("."):
        base = posixpath.normpath((Path(importer).parent / import_path).as_posix())
    else:
        base = import_path
    candidates = [file for file in file_set if file.endswith(".go") and Path(file).parent.as_posix().endswith(base)]
    if len(candidates) == 1:
        return candidates[0], False
    if candidates:
        return candidates[0], True
    return None, True


def python_module_has_local_root(module_path: str, file_set: set[str]) -> bool:
    root = module_path.split("/", 1)[0]
    return any(file == f"{root}.py" or file.startswith(f"{root}/") for file in file_set)


def import_edges_for_file(root: Path, rel: str, file_set: set[str], js_context: JsResolverContext | None = None) -> list[Edge]:
    suffix = Path(rel).suffix
    if suffix not in PARSED_EXTENSIONS:
        return []

    edges: list[Edge] = []
    text = read_text(root, rel)
    if suffix in JS_EXTENSIONS:
        for imported in js_imports(text):
            target, inferred = resolve_js_import(imported, rel, file_set, js_context)
            if target:
                edges.append(Edge(rel, target, "import", inferred))
    elif suffix in PY_EXTENSIONS:
        for imported in py_imports(text):
            target, inferred = module_to_path(imported, rel, file_set)
            if target and (not inferred or imported.startswith(".") or python_module_has_local_root(target, file_set)):
                edges.append(Edge(rel, target, "import", inferred))
    elif suffix in GO_EXTENSIONS:
        for imported in go_imports(text):
            target, inferred = resolve_go_import(imported, rel, file_set)
            if target:
                edges.append(Edge(rel, target, "import", inferred))
    return edges


def reverse_dependency_search_terms(path: str) -> set[str]:
    parsed = Path(path)
    stem = parsed.stem
    terms = {stem} if stem else set()
    if stem in {"index", "__init__", "main", "mod"} and parsed.parent.name:
        terms.add(parsed.parent.name)
    return {term for term in terms if term and term != "."}


def candidate_reverse_dependency_paths(
    root: Path,
    targets: Iterable[str],
    parsed_source_files: set[str],
    js_context: JsResolverContext | None = None,
) -> set[str]:
    terms = {
        term
        for target in targets
        for term in (
            reverse_dependency_search_terms(target)
            | (js_local_import_search_terms(target, js_context) if js_context else set())
        )
    }
    sorted_terms = sorted(terms)
    if not sorted_terms:
        return set()

    candidates: set[str] = set()
    pathspecs = [f"*{extension}" for extension in PARSED_EXTENSIONS]
    for start in range(0, len(sorted_terms), 50):
        chunk = sorted_terms[start : start + 50]
        joined = "|".join(re.escape(term) for term in chunk)
        boundary = r"(^|[./_[:space:]'\":-])"
        pattern = rf"{boundary}({joined})($|[./_[:space:]'\":-])"
        raw = run_git(["grep", "-l", "-E", "-e", pattern, "--", *pathspecs], root, check=False)
        for line in raw.splitlines():
            if line in parsed_source_files:
                candidates.add(line)
    return candidates


def build_dependency_graph(root: Path, source_files: list[str], seed_paths: Iterable[str] | None = None, max_depth: int = 1) -> list[Edge]:
    file_set = set(source_files)
    parsed_source_files = {rel for rel in source_files if Path(rel).suffix in PARSED_EXTENSIONS}
    js_context = build_js_resolver_context(root, file_set)
    edges: list[Edge] = []
    seen_edges: set[Edge] = set()
    source_edges: dict[str, list[Edge]] = {}

    def add_edge(edge: Edge) -> None:
        if edge not in seen_edges:
            seen_edges.add(edge)
            edges.append(edge)

    def parse_source(rel: str) -> list[Edge]:
        if rel not in parsed_source_files:
            return []
        if rel not in source_edges:
            source_edges[rel] = import_edges_for_file(root, rel, file_set, js_context)
            for edge in source_edges[rel]:
                add_edge(edge)
        return source_edges[rel]

    if seed_paths is None:
        for rel in sorted(parsed_source_files):
            parse_source(rel)
        return edges

    frontier = {path for path in seed_paths if path in parsed_source_files}
    seen_paths = set(frontier)
    for rel in sorted(frontier):
        parse_source(rel)

    for _ in range(max_depth):
        candidates = candidate_reverse_dependency_paths(root, frontier, parsed_source_files, js_context) - seen_paths
        if not candidates:
            break
        next_frontier: set[str] = set()
        for rel in sorted(candidates):
            candidate_edges = parse_source(rel)
            if any(edge.target in frontier for edge in candidate_edges):
                next_frontier.add(rel)
        if not next_frontier:
            break
        seen_paths.update(next_frontier)
        frontier = next_frontier
    return edges


def boundary_reasons(path: str) -> list[str]:
    return [name for name, pattern in BOUNDARY_PATTERNS.items() if pattern.search(path)]


def is_test_file(path: str) -> bool:
    return bool(TEST_PATTERN.search(path))


def is_source_file(path: str) -> bool:
    return Path(path).suffix in SUPPORTED_EXTENSIONS


def file_role(path: str) -> str:
    suffix = Path(path).suffix.lower()
    name = Path(path).name.lower()
    if BOUNDARY_PATTERNS["package/dependencies"].search(path):
        return "dependency/lockfile"
    if GENERATED_PATTERN.search(path):
        return "generated"
    if is_test_file(path):
        return "test"
    if CI_CONFIG_PATTERN.search(path) or suffix in CONFIG_EXTENSIONS or name.startswith(".env"):
        return "config/build/CI"
    if suffix in DOC_EXTENSIONS or path.lower() in {"readme", "license", "changelog", "contributing"}:
        return "docs"
    if suffix in ASSET_EXTENSIONS:
        return "asset"
    if is_source_file(path):
        return "source"
    return "unknown"


def module_name(path: str) -> str:
    parts = path.split("/")
    if len(parts) == 1:
        return "root"
    if parts[0] in {"packages", "apps"} and len(parts) > 1:
        return "/".join(parts[:2])
    if len(parts) > 2 and parts[0] == "src" and parts[1] == "features":
        return "/".join(parts[:3])
    return parts[0]


def historical_churn(root: Path, files: Iterable[str]) -> set[str]:
    file_set = set(files)
    if not file_set:
        return set()

    raw = run_git(["log", "--since=90 days ago", "--format=commit:%H", "--name-only", "--", *sorted(file_set)], root, check=False)
    churn_counts: dict[str, int] = defaultdict(int)
    current_commit_files: set[str] = set()

    def flush_commit() -> None:
        for rel in current_commit_files:
            churn_counts[rel] += 1
        current_commit_files.clear()

    for line in raw.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("commit:"):
            flush_commit()
        elif stripped in file_set:
            current_commit_files.add(stripped)
    flush_commit()

    return {rel for rel, count in churn_counts.items() if count >= 10}


def test_subject_matches_source(source_identifiers: set[str], test_stem: str) -> bool:
    subject = re.sub(r"([._-](test|spec))+$", "", test_stem, flags=re.I)
    for identifier in source_identifiers:
        if re.search(rf"(^|[._-]){re.escape(identifier)}($|[._-])", subject, re.I):
            return True
    return False


def related_test_paths(path: str, repo_files: Iterable[str]) -> list[str]:
    if not is_source_file(path) or is_test_file(path):
        return []

    source = Path(path)
    source_stem = source.stem
    source_identifiers = {source_stem}
    if source_stem in {"index", "__init__", "main", "mod"} and source.parent.name:
        source_identifiers.add(source.parent.name)
    module = module_name(path)
    candidates: list[tuple[int, str]] = []
    for rel in repo_files:
        if not is_test_file(rel):
            continue
        test = Path(rel)
        score = 0
        if test_subject_matches_source(source_identifiers, test.stem):
            score += 4
        if not score:
            continue
        if module_name(rel) == module:
            score += 3
        if test.parent == source.parent:
            score += 2
        if "__tests__" in test.parts and source.parent.as_posix() in test.parent.as_posix():
            score += 1
        candidates.append((score, rel))
    return [rel for _, rel in sorted(candidates, key=lambda item: (-item[0], item[1]))[:5]]


def coverage_signal(path: str, repo_files: Iterable[str], changed_test_paths: set[str], *, scan_related: bool = True) -> dict:
    if is_test_file(path):
        return {"status": "test", "relatedTests": [path], "reason": "test file"}
    if not is_source_file(path):
        return {"status": "not-applicable", "relatedTests": [], "reason": "non-source file"}
    if not scan_related:
        return {"status": "not-applicable", "relatedTests": [], "reason": "coverage skipped for passive large-repo file"}

    related = related_test_paths(path, repo_files)
    changed_related = sorted(set(related) & changed_test_paths)
    if changed_related:
        return {"status": "changed", "relatedTests": changed_related, "reason": "related test changed"}
    if related:
        return {"status": "nearby", "relatedTests": related, "reason": "related test exists"}
    return {"status": "missing", "relatedTests": [], "reason": "no nearby test detected"}


def risk_traits(path: str, changed: ChangedFile | None, dependent_count: int, high_churn_files: set[str], changed_test_paths: set[str], coverage: dict) -> list[str]:
    traits: list[str] = []
    if changed and changed.changed_lines >= 100:
        traits.append("large-diff")
    if dependent_count >= 5:
        traits.append("many-dependents")
    reasons = changed.boundary_reasons if changed else boundary_reasons(path)
    if any(reason in {"config/env", "ci/deployment"} for reason in reasons):
        traits.append("config-ci")
    if "package/dependencies" in reasons:
        traits.append("dependency-change")
    if PUBLIC_INTERFACE_PATTERN.search(path):
        traits.append("public-interface")
    if changed and is_source_file(path) and not is_test_file(path) and not changed_test_paths and coverage.get("status") == "missing":
        traits.append("no-tests")
    if path in high_churn_files:
        traits.append("high-churn")
    return traits


def expand_reverse_dependencies(changed_paths: set[str], reverse: dict[str, set[str]], max_depth: int) -> dict[str, int]:
    impacted: dict[str, int] = {}
    queue: deque[tuple[str, int]] = deque((path, 0) for path in changed_paths)
    seen = set(changed_paths)
    while queue:
        current, depth = queue.popleft()
        if depth >= max_depth:
            continue
        for dependent in sorted(reverse.get(current, set())):
            if dependent in seen:
                continue
            next_depth = depth + 1
            impacted[dependent] = next_depth
            seen.add(dependent)
            queue.append((dependent, next_depth))
    return impacted


def score_risk(changed: list[ChangedFile], impacted_count: int, high_churn: set[str]) -> tuple[int, str, list[str]]:
    score = 0
    drivers: list[str] = []
    prod_changed = [file for file in changed if PROD_EXT_PATTERN.search(file.path) and not TEST_PATTERN.search(file.path)]
    tests_changed = [file for file in changed if TEST_PATTERN.search(file.path)]
    total_lines = sum(file.changed_lines for file in changed)

    if prod_changed:
        score += len(prod_changed)
        drivers.append(f"{len(prod_changed)} directly changed production file(s)")
    if total_lines:
        line_points = total_lines // 100
        score += line_points
        if line_points:
            drivers.append(f"{total_lines} changed line(s)")

    reason_counts: dict[str, int] = defaultdict(int)
    for file in changed:
        for reason in file.boundary_reasons:
            reason_counts[reason] += 1

    weighted_reasons = {
        "api/route/handler": 2,
        "database/schema/model": 2,
        "auth/security/permissions": 2,
        "package/dependencies": 1,
        "ci/deployment": 2,
        "config/env": 2,
        "billing/payment": 2,
        "public/shared/generated": 1,
    }
    for reason, count in sorted(reason_counts.items()):
        points = weighted_reasons.get(reason, 1)
        score += points
        drivers.append(f"{count} changed file(s) touch {reason}")

    indirect_points = impacted_count // 5
    score += indirect_points
    if indirect_points:
        drivers.append(f"{impacted_count} indirectly impacted file(s)")

    if len(prod_changed) >= 3 and not tests_changed:
        score += 2
        drivers.append("multiple production files changed without test files")

    churn_hits = sorted(set(file.path for file in changed) & high_churn)
    if churn_hits:
        score += 1
        drivers.append(f"high-churn file(s) touched: {', '.join(churn_hits[:3])}")

    if score >= 8:
        level = "HIGH"
    elif score >= 4:
        level = "MEDIUM"
    else:
        level = "LOW"
    return score, level, drivers or ["small diff with limited dependency impact"]


def make_mermaid(changed_paths: set[str], impacted: dict[str, int], edges: list[Edge]) -> str:
    included = changed_paths | set(impacted)
    relevant_edges = [edge for edge in edges if edge.source in included and edge.target in included]

    def node_id(path: str) -> str:
        return "n" + re.sub(r"[^A-Za-z0-9_]", "_", path)

    lines = ["flowchart LR"]
    if not included:
        lines.append('  empty["No changed files detected"]')
        return "\n".join(lines)

    for path in sorted(included):
        label = path.replace('"', '\\"')
        css_class = "changed" if path in changed_paths else "impacted"
        lines.append(f'  {node_id(path)}["{label}"]:::{css_class}')

    for edge in relevant_edges[:120]:
        arrow = "-.->" if edge.inferred else "-->"
        lines.append(f"  {node_id(edge.source)} {arrow} {node_id(edge.target)}")

    lines.extend(
        [
            "  classDef changed fill:#fee2e2,stroke:#dc2626,color:#111827",
            "  classDef impacted fill:#e0f2fe,stroke:#0284c7,color:#111827",
        ]
    )
    return "\n".join(lines)


def analyze(root: Path, base: str, head: str, max_depth: int, *, include_full_graph: bool = False) -> ImpactResult:
    range_ref = f"{base}...{head}"
    statuses = parse_name_status(run_git(["diff", "--name-status", range_ref], root))
    stats = parse_numstat(run_git(["diff", "--numstat", range_ref], root))
    changed = [
        ChangedFile(path=path, status=statuses[path], added=stats.get(path, (0, 0))[0], deleted=stats.get(path, (0, 0))[1], boundary_reasons=boundary_reasons(path))
        for path in sorted(statuses)
    ]

    repo_files = list_tracked_files(root)
    source_files = list_source_files(root, repo_files)
    changed_paths = {file.path for file in changed}
    parsed_changed_paths = {path for path in changed_paths if Path(path).suffix in PARSED_EXTENSIONS}
    if include_full_graph:
        edges = build_dependency_graph(root, source_files)
    else:
        edges = build_dependency_graph(root, source_files, parsed_changed_paths, max_depth) if parsed_changed_paths else []
    direct: dict[str, set[str]] = defaultdict(set)
    reverse: dict[str, set[str]] = defaultdict(set)
    for edge in edges:
        direct[edge.source].add(edge.target)
        reverse[edge.target].add(edge.source)

    impacted = expand_reverse_dependencies(changed_paths, reverse, max_depth)
    high_churn = historical_churn(root, changed_paths)
    score, level, drivers = score_risk(changed, len(impacted), high_churn)
    changed_test_paths = {file.path for file in changed if is_test_file(file.path)}

    modules: dict[str, set[str]] = defaultdict(set)
    for path in changed_paths | set(impacted):
        modules[module_name(path)].add(path)
    organs: dict[str, set[str]] = defaultdict(set)
    for path in set(repo_files) | changed_paths | set(impacted):
        organs[module_name(path)].add(path)

    return ImpactResult(
        repo_files=repo_files,
        source_files=source_files,
        changed=changed,
        edges=edges,
        direct_dependencies={path: set(direct.get(path, set())) for path in changed_paths},
        reverse_dependencies={path: set(reverse.get(path, set())) for path in changed_paths},
        dependent_counts={path: len(reverse.get(path, set())) for path in set(repo_files) | changed_paths | set(impacted)},
        impacted_by_depth=impacted,
        risk_level=level,
        risk_score=score,
        risk_drivers=drivers,
        modules=modules,
        organs=organs,
        high_churn_files=high_churn,
        changed_test_paths=changed_test_paths,
        diagram=make_mermaid(changed_paths, impacted, edges),
    )


def status_label(status: str) -> str:
    if status.startswith("R"):
        return "renamed"
    return {
        "A": "added",
        "C": "copied",
        "D": "deleted",
        "M": "modified",
        "T": "type changed",
        "U": "unmerged",
        "X": "unknown",
    }.get(status, status)


def reviewer_priority(result: ImpactResult) -> list[ChangedFile]:
    return sorted(
        result.changed,
        key=lambda file: (
            0 if file.boundary_reasons else 1,
            -result.dependent_counts.get(file.path, 0),
            0 if file.path in result.high_churn_files else 1,
            -file.changed_lines,
            file.path,
        ),
    )


def display_path(path: Path, root: Path) -> str:
    try:
        return path.relative_to(root).as_posix()
    except ValueError:
        return path.as_posix()


def render_markdown(
    result: ImpactResult,
    base: str,
    head: str,
    max_depth: int,
    diagram_path: str,
    json_path: str | None = None,
    organism_path: str | None = None,
    organism_scope: str = "impact",
) -> str:
    changed_count = len(result.changed)
    impacted_count = len(result.impacted_by_depth)
    lines = [
        "# PR Impact Map",
        "",
        f"Compared `{base}`...`{head}` with reverse dependency depth `{max_depth}`.",
        "",
        f"**Risk: {result.risk_level}** (score: {result.risk_score})",
        "",
        "## Summary",
        "",
        f"- Directly changed files: {changed_count}",
        f"- Indirectly impacted files: {impacted_count}",
        f"- Touched modules/areas: {len(result.modules)}",
        f"- Atlas cells: {len(result.repo_files)} tracked file(s)",
        f"- Mermaid diagram: `{diagram_path}`",
    ]
    if json_path:
        lines.append(f"- Structured data: `{json_path}`")
    if organism_path:
        lines.append(f"- Three.js organism artifact: `{organism_path}` ({organism_scope} scope)")
    lines.extend(["", "## Top Risk Drivers", ""])
    lines.extend(f"- {driver}" for driver in result.risk_drivers)

    lines.extend(["", "## Reviewer Starting Points", ""])
    priority_files = reviewer_priority(result)
    if priority_files:
        for file in priority_files[:10]:
            reason = f" ({', '.join(file.boundary_reasons)})" if file.boundary_reasons else ""
            lines.append(f"- `{file.path}` - {status_label(file.status)}, +{file.added}/-{file.deleted}{reason}")
    else:
        lines.append("- No changed files detected.")

    lines.extend(["", "## Directly Changed Files", ""])
    for file in result.changed:
        reasons = ", ".join(file.boundary_reasons) if file.boundary_reasons else "-"
        lines.append(f"- `{file.path}` - {status_label(file.status)}, +{file.added}/-{file.deleted}, boundary: {reasons}")

    lines.extend(["", "## Touched Modules / Areas", ""])
    for name, files in sorted(result.modules.items()):
        lines.append(f"- `{name}` ({len(files)} file(s))")

    lines.extend(["", "## Indirect Impact", ""])
    if result.impacted_by_depth:
        for path, depth in sorted(result.impacted_by_depth.items(), key=lambda item: (item[1], item[0])):
            lines.append(f"- depth {depth}: `{path}`")
    else:
        lines.append("- No reverse dependencies found within the selected depth.")

    lines.extend(["", "## Changed File Dependencies", ""])
    changed_paths = {file.path for file in result.changed}
    for path in sorted(changed_paths):
        deps = sorted(result.direct_dependencies.get(path, set()))
        dependents = sorted(result.reverse_dependencies.get(path, set()))
        lines.append(f"### `{path}`")
        lines.append("")
        lines.append("Imports/dependencies:")
        lines.extend(f"- `{dep}`" for dep in deps[:20]) if deps else lines.append("- none detected")
        lines.append("")
        lines.append("Imported by / reverse dependencies:")
        lines.extend(f"- `{dep}`" for dep in dependents[:20]) if dependents else lines.append("- none detected")
        lines.append("")

    graph_paths = changed_paths | set(result.impacted_by_depth)
    inferred_edges = [edge for edge in result.edges if edge.inferred and edge.source in graph_paths and edge.target in graph_paths]
    lines.extend(["## Impact Graph", "", "```mermaid", result.diagram, "```", ""])
    if inferred_edges:
        lines.extend(
            [
                "Dashed graph edges are inferred or unresolved best-effort matches.",
                "",
            ]
        )

    lines.extend(
        [
            "## Scoring Model",
            "",
            "- +1 per directly changed production file",
            "- +1 per 100 changed lines",
            "- +2 for API, route, handler, database, auth, security, permissions, config, CI, or deployment boundaries",
            "- +1 for dependency/package files and shared/public/generated utility boundaries",
            "- +1 per 5 indirectly impacted files",
            "- +2 when 3+ production files changed and no tests changed",
            "- +1 when a changed file has 10+ commits in the last 90 days",
            "",
            "## Atlas / Organism Model",
            "",
            "- Atlas cells come from `git ls-files`, so unsupported files are visible even when dependency edges cannot be inferred.",
            "- JSON and organism artifacts include every confidently resolved local dependency edge in supported JS/TS, Python, and Go files.",
            "- Dashed dependency arteries are inferred local best-effort matches.",
            "- File roles are generic: source, test, config/build/CI, docs, asset, dependency/lockfile, generated, or unknown.",
            "- Coverage aura is heuristic: changed source files look for nearby or matching test files and changed related tests.",
            "",
        ]
    )
    return "\n".join(lines)


def impact_payload(
    result: ImpactResult,
    base: str,
    head: str,
    max_depth: int,
    diagram_path: str,
    json_path: str | None,
    organism_path: str | None,
    organism_scope: str,
) -> dict:
    changed_by_path = {file.path: file for file in result.changed}
    impacted_paths = set(result.impacted_by_depth)
    priority_files = reviewer_priority(result)[:10]
    review_paths = [file.path for file in priority_files]
    all_paths = set(result.repo_files) | set(changed_by_path) | impacted_paths
    scan_all_coverage = len(result.repo_files) <= COVERAGE_FULL_REPO_LIMIT

    nodes = []
    for path in sorted(all_paths):
        changed = changed_by_path.get(path)
        role = "changed" if changed else "impacted" if path in impacted_paths else "unchanged"
        changed_lines = changed.changed_lines if changed else 0
        reasons = changed.boundary_reasons if changed else boundary_reasons(path)
        scan_related_coverage = scan_all_coverage or role != "unchanged"
        coverage = coverage_signal(path, result.repo_files, result.changed_test_paths, scan_related=scan_related_coverage)
        traits = risk_traits(path, changed, result.dependent_counts.get(path, 0), result.high_churn_files, result.changed_test_paths, coverage)
        nodes.append(
            {
                "path": path,
                "module": module_name(path),
                "organ": module_name(path),
                "fileRole": file_role(path),
                "role": role,
                "status": changed.status if changed else None,
                "statusLabel": status_label(changed.status) if changed else None,
                "added": changed.added if changed else 0,
                "deleted": changed.deleted if changed else 0,
                "changedLines": changed_lines,
                "impactDepth": result.impacted_by_depth.get(path),
                "dependentCount": result.dependent_counts.get(path, 0),
                "boundaryReasons": reasons,
                "isBoundary": bool(reasons),
                "isTest": is_test_file(path),
                "isSource": is_source_file(path),
                "isPublicInterface": bool(PUBLIC_INTERFACE_PATTERN.search(path)),
                "isHighChurn": path in result.high_churn_files,
                "coverage": coverage,
                "riskTraits": traits,
                "reviewPriority": review_paths.index(path) + 1 if path in review_paths else None,
            }
        )

    visible_paths = {node["path"] for node in nodes}
    edges = [
        {
            "source": edge.source,
            "target": edge.target,
            "kind": edge.kind,
            "inferred": edge.inferred,
        }
        for edge in result.edges
        if edge.source in visible_paths and edge.target in visible_paths
    ]

    return {
        "meta": {
            "base": base,
            "head": head,
            "maxDepth": max_depth,
            "diagramPath": diagram_path,
            "jsonPath": json_path,
            "organismPath": organism_path,
            "organismScope": organism_scope,
            "generator": "scripts/pr-impact-map.py",
        },
        "risk": {
            "level": result.risk_level,
            "score": result.risk_score,
            "drivers": result.risk_drivers,
        },
        "summary": {
            "directlyChangedFiles": len(result.changed),
            "indirectlyImpactedFiles": len(result.impacted_by_depth),
            "touchedModules": len(result.modules),
            "repoFiles": len(result.repo_files),
            "repoSourceFiles": len(result.source_files),
            "repoOrgans": len(result.organs),
            "dependencyEdges": len(result.edges),
            "fileRoles": dict(sorted({role: sum(1 for node in nodes if node["fileRole"] == role) for role in {node["fileRole"] for node in nodes}}.items())),
        },
        "reviewPriority": review_paths,
        "reviewPriorityDetails": [
            {
                "path": file.path,
                "rank": index + 1,
                "reasons": [
                    *file.boundary_reasons,
                    *(["large-diff"] if file.changed_lines >= 100 else []),
                    *(["many-dependents"] if result.dependent_counts.get(file.path, 0) >= 5 else []),
                    *(["high-churn"] if file.path in result.high_churn_files else []),
                ]
                or ["changed file"],
            }
            for index, file in enumerate(priority_files)
        ],
        "modules": [
            {
                "name": name,
                "files": sorted(files),
            }
            for name, files in sorted(result.modules.items())
        ],
        "organs": [
            {
                "name": name,
                "files": sorted(files),
                "fileCount": len(files),
            }
            for name, files in sorted(result.organs.items())
        ],
        "nodes": nodes,
        "edges": edges,
    }


def render_organism_html(payload: dict) -> str:
    template_path = Path(__file__).resolve().parents[1] / "viewer" / "dist" / "pr-impact-organism.template.html"
    if not template_path.exists():
        raise RuntimeError(
            "Organism viewer template not found. Run `npm ci && npm run build:organism-viewer` "
            "before using --organism-out."
        )

    template = template_path.read_text(encoding="utf-8")
    data_json = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).replace("</", "<\\/")
    rendered, replacements = re.subn(
        r'(<script id="impact-data" type="application/json">).*?(</script>)',
        rf"\1{data_json}\2",
        template,
        count=1,
        flags=re.S,
    )
    if replacements != 1:
        raise RuntimeError("Organism viewer template is missing the impact-data script tag")
    return rendered


def write_outputs(result: ImpactResult, out: Path, markdown: str, diagram_out: Path | None) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(markdown, encoding="utf-8")
    diagram_path = diagram_out or out.with_suffix(".mmd")
    diagram_path.parent.mkdir(parents=True, exist_ok=True)
    diagram_path.write_text(result.diagram + "\n", encoding="utf-8")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate a Markdown pull request impact map.")
    parser.add_argument("--base", required=True, help="Base git ref, for example origin/main")
    parser.add_argument("--head", default="HEAD", help="Head git ref, defaults to HEAD")
    parser.add_argument("--out", required=True, help="Markdown output path")
    parser.add_argument("--format", default="markdown", choices=["markdown"], help="Output format")
    parser.add_argument("--max-depth", type=int, default=2, help="Reverse dependency traversal depth")
    parser.add_argument("--diagram-out", help="Optional Mermaid diagram output path")
    parser.add_argument("--json-out", help="Optional structured impact data output path")
    parser.add_argument("--organism-out", help="Optional standalone Three.js organism HTML output path")
    parser.add_argument(
        "--organism-scope",
        default="impact",
        choices=["impact", "full"],
        help="Organism view scope: impact focuses the blast radius, full shows the whole repo as passive atlas cells",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    root = repo_root().resolve()
    out = Path(args.out)
    if not out.is_absolute():
        out = root / out
    out = out.resolve()
    diagram_out = Path(args.diagram_out) if args.diagram_out else None
    if diagram_out and not diagram_out.is_absolute():
        diagram_out = root / diagram_out
    diagram_out = diagram_out.resolve() if diagram_out else None
    json_out = Path(args.json_out) if args.json_out else None
    if json_out and not json_out.is_absolute():
        json_out = root / json_out
    json_out = json_out.resolve() if json_out else None
    organism_out = Path(args.organism_out) if args.organism_out else None
    if organism_out and not organism_out.is_absolute():
        organism_out = root / organism_out
    organism_out = organism_out.resolve() if organism_out else None

    try:
        result = analyze(root, args.base, args.head, args.max_depth, include_full_graph=bool(json_out or organism_out))
        diagram_path = diagram_out or out.with_suffix(".mmd")
        diagram_display = display_path(diagram_path, root)
        json_display = display_path(json_out, root) if json_out else None
        organism_display = display_path(organism_out, root) if organism_out else None
        payload = impact_payload(
            result,
            args.base,
            args.head,
            args.max_depth,
            diagram_display,
            json_display,
            organism_display,
            args.organism_scope,
        )
        markdown = render_markdown(
            result,
            args.base,
            args.head,
            args.max_depth,
            diagram_display,
            json_display,
            organism_display,
            args.organism_scope,
        )
        write_outputs(result, out, markdown, diagram_out)
        if json_out:
            json_out.parent.mkdir(parents=True, exist_ok=True)
            json_out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        if organism_out:
            organism_out.parent.mkdir(parents=True, exist_ok=True)
            organism_out.write_text(render_organism_html(payload), encoding="utf-8")
    except RuntimeError as error:
        print(f"pr-impact-map: {error}", file=sys.stderr)
        return 1

    print(f"Wrote {out}")
    print(f"Wrote {diagram_out or out.with_suffix('.mmd')}")
    if json_out:
        print(f"Wrote {json_out}")
    if organism_out:
        print(f"Wrote {organism_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
