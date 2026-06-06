import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "pr-impact-map.py"
VIEWER_TEMPLATE = ROOT / "viewer" / "dist" / "pr-impact-organism.template.html"


def load_impact_module():
    spec = importlib.util.spec_from_file_location("pr_impact_map_under_test", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def run(command, cwd):
    return subprocess.run(command, cwd=cwd, check=True, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


class PrImpactMapUnitTest(unittest.TestCase):
    def test_dependency_graph_keeps_inferred_edges(self):
        impact = load_impact_module()
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            (repo / "src").mkdir()
            (repo / "src" / "app.ts").write_text("import { value } from './missing';\nconsole.log(value);\n", encoding="utf-8")

            edges = impact.build_dependency_graph(repo, ["src/app.ts"], {"src/app.ts"}, max_depth=1)
            self.assertEqual(edges, [impact.Edge("src/app.ts", "src/missing", "import", True)])
            self.assertIn("-.->", impact.make_mermaid({"src/app.ts"}, {"src/missing": 1}, edges))

    def test_js_imports_ignore_commented_imports(self):
        impact = load_impact_module()
        imports = list(
            impact.js_imports(
                "\n".join(
                    [
                        "// import { fake } from './commented-line';",
                        "/* export { fake } from './commented-block';",
                        "const blocked = require('./commented-require'); */",
                        "import { real } from './real';",
                        "const lazy = import('./lazy');",
                        'const required = require("./required");',
                    ]
                )
            )
        )

        self.assertEqual(imports, ["./real", "./lazy", "./required"])

    def test_dependency_graph_parses_changed_files_and_discovered_dependents(self):
        impact = load_impact_module()
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            run(["git", "init", "-b", "main"], repo)
            (repo / "src").mkdir()
            (repo / "src" / "shared.ts").write_text("export const value = 1;\n", encoding="utf-8")
            (repo / "src" / "app.ts").write_text("import { value } from './shared';\nconsole.log(value);\n", encoding="utf-8")
            (repo / "src" / "unrelated.ts").write_text("export const unrelated = true;\n", encoding="utf-8")
            run(["git", "add", "."], repo)

            read_paths = []
            original_read_text = impact.read_text

            def tracking_read_text(root, rel):
                read_paths.append(rel)
                return original_read_text(root, rel)

            impact.read_text = tracking_read_text
            try:
                edges = impact.build_dependency_graph(
                    repo,
                    ["src/shared.ts", "src/app.ts", "src/unrelated.ts"],
                    {"src/shared.ts"},
                    max_depth=1,
                )
            finally:
                impact.read_text = original_read_text

            self.assertIn(impact.Edge("src/app.ts", "src/shared.ts", "import", False), edges)
            self.assertEqual(set(read_paths), {"src/shared.ts", "src/app.ts"})

    def test_js_paths_alias_resolves_and_skips_external_imports(self):
        impact = load_impact_module()
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            (repo / "src").mkdir()
            (repo / "tsconfig.json").write_text(
                """
                {
                  // JSONC comments and trailing commas are accepted.
                  "compilerOptions": {
                    "baseUrl": ".",
                    "paths": {
                      "@/*": ["src/*"],
                    },
                  },
                }
                """,
                encoding="utf-8",
            )
            (repo / "src" / "shared.ts").write_text("export const value = 1;\n", encoding="utf-8")
            (repo / "src" / "app.ts").write_text(
                "\n".join(
                    [
                        "import React from 'react';",
                        "import { value } from '@/shared';",
                        "import { missing } from '@/missing';",
                        "export const app = value;",
                    ]
                ),
                encoding="utf-8",
            )

            edges = impact.build_dependency_graph(repo, ["src/shared.ts", "src/app.ts"])

            self.assertEqual(edges, [impact.Edge("src/app.ts", "src/shared.ts", "import", False)])

    def test_js_exact_alias_discovers_reverse_dependent_in_focused_graph(self):
        impact = load_impact_module()
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            run(["git", "init", "-b", "main"], repo)
            (repo / "src" / "features" / "feature").mkdir(parents=True)
            (repo / "tsconfig.json").write_text(
                '{"compilerOptions":{"baseUrl":".","paths":{"#feature":["src/features/feature"]}}}\n',
                encoding="utf-8",
            )
            (repo / "src" / "features" / "feature" / "index.ts").write_text("export const feature = true;\n", encoding="utf-8")
            (repo / "src" / "app.ts").write_text("import { feature } from '#feature';\nexport const app = feature;\n", encoding="utf-8")
            (repo / "src" / "unrelated.ts").write_text("export const unrelated = true;\n", encoding="utf-8")
            run(["git", "add", "."], repo)

            edges = impact.build_dependency_graph(
                repo,
                ["src/features/feature/index.ts", "src/app.ts", "src/unrelated.ts"],
                {"src/features/feature/index.ts"},
                max_depth=1,
            )

            self.assertIn(impact.Edge("src/app.ts", "src/features/feature/index.ts", "import", False), edges)

    def test_js_paths_alias_inherits_relative_extends(self):
        impact = load_impact_module()
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            (repo / "apps" / "web").mkdir(parents=True)
            (repo / "src" / "base").mkdir(parents=True)
            (repo / "tsconfig.base.json").write_text(
                '{"compilerOptions":{"baseUrl":".","paths":{"@base/*":["src/base/*"]}}}\n',
                encoding="utf-8",
            )
            (repo / "apps" / "web" / "tsconfig.json").write_text('{"extends":"../../tsconfig.base.json"}\n', encoding="utf-8")
            (repo / "src" / "base" / "shared.ts").write_text("export const shared = true;\n", encoding="utf-8")
            (repo / "apps" / "web" / "page.ts").write_text(
                "import { shared } from '@base/shared';\nexport const page = shared;\n",
                encoding="utf-8",
            )

            edges = impact.build_dependency_graph(repo, ["src/base/shared.ts", "apps/web/page.ts"])

            self.assertIn(impact.Edge("apps/web/page.ts", "src/base/shared.ts", "import", False), edges)

    def test_workspace_package_root_and_export_subpath_resolve_to_local_files(self):
        impact = load_impact_module()
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            (repo / "apps" / "web").mkdir(parents=True)
            (repo / "packages" / "ui" / "src").mkdir(parents=True)
            (repo / "package.json").write_text('{"private":true,"workspaces":["packages/*"]}\n', encoding="utf-8")
            (repo / "packages" / "ui" / "package.json").write_text(
                '{"name":"@repo/ui","source":"src/index.ts","exports":{"./button":"./src/button.ts"}}\n',
                encoding="utf-8",
            )
            (repo / "packages" / "ui" / "src" / "index.ts").write_text("export const ui = true;\n", encoding="utf-8")
            (repo / "packages" / "ui" / "src" / "button.ts").write_text("export const button = true;\n", encoding="utf-8")
            (repo / "apps" / "web" / "app.ts").write_text(
                "\n".join(
                    [
                        "import { ui } from '@repo/ui';",
                        "import { button } from '@repo/ui/button';",
                        "export const app = ui && button;",
                    ]
                ),
                encoding="utf-8",
            )

            edges = impact.build_dependency_graph(
                repo,
                ["packages/ui/src/index.ts", "packages/ui/src/button.ts", "apps/web/app.ts"],
            )

            self.assertEqual(
                set(edges),
                {
                    impact.Edge("apps/web/app.ts", "packages/ui/src/index.ts", "import", False),
                    impact.Edge("apps/web/app.ts", "packages/ui/src/button.ts", "import", False),
                },
            )

    def test_workspace_package_root_import_discovers_reverse_dependent_in_focused_graph(self):
        impact = load_impact_module()
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            run(["git", "init", "-b", "main"], repo)
            (repo / "apps" / "web").mkdir(parents=True)
            (repo / "packages" / "ui" / "src").mkdir(parents=True)
            (repo / "package.json").write_text('{"private":true,"workspaces":["packages/*"]}\n', encoding="utf-8")
            (repo / "packages" / "ui" / "package.json").write_text('{"name":"@repo/ui","source":"src/index.ts"}\n', encoding="utf-8")
            (repo / "packages" / "ui" / "src" / "index.ts").write_text("export const ui = true;\n", encoding="utf-8")
            (repo / "apps" / "web" / "app.ts").write_text("import { ui } from '@repo/ui';\nexport const app = ui;\n", encoding="utf-8")
            run(["git", "add", "."], repo)

            edges = impact.build_dependency_graph(
                repo,
                ["packages/ui/src/index.ts", "apps/web/app.ts"],
                {"packages/ui/src/index.ts"},
                max_depth=1,
            )

            self.assertIn(impact.Edge("apps/web/app.ts", "packages/ui/src/index.ts", "import", False), edges)

    def test_related_test_paths_require_source_token_boundaries(self):
        impact = load_impact_module()
        repo_files = [
            "src/app.ts",
            "src/app.test.ts",
            "src/app-utils.test.ts",
            "src/happy.test.ts",
            "src/features/auth/index.ts",
            "src/features/auth/auth.test.ts",
        ]

        app_tests = impact.related_test_paths("src/app.ts", repo_files)
        self.assertIn("src/app.test.ts", app_tests)
        self.assertIn("src/app-utils.test.ts", app_tests)
        self.assertNotIn("src/happy.test.ts", app_tests)

        index_tests = impact.related_test_paths("src/features/auth/index.ts", repo_files)
        self.assertIn("src/features/auth/auth.test.ts", index_tests)

    def test_boundary_patterns_require_path_segments(self):
        impact = load_impact_module()
        false_positive_paths = [
            "src/rapid.ts",
            "src/therapist.ts",
            "src/apiary.ts",
            "src/capital.ts",
            "src/author.ts",
            "src/authorize.ts",
            "src/remodel.ts",
            "src/modeling.ts",
            "src/viewmodel.ts",
            "src/libphonenumber.ts",
        ]
        for path in false_positive_paths:
            with self.subTest(path=path):
                self.assertEqual(impact.boundary_reasons(path), [])

        expected_reasons = {
            "src/api/handler.ts": {"api/route/handler"},
            "src/routes/user.ts": {"api/route/handler"},
            "src/auth/session.ts": {"auth/security/permissions"},
            "src/db/schema.ts": {"database/schema/model"},
            "src/models/user.ts": {"database/schema/model"},
            "src/shared/format.ts": {"public/shared/generated"},
            "src/lib/phone.ts": {"public/shared/generated"},
            "vite.config.ts": {"config/env"},
            ".github/workflows/ci.yml": {"ci/deployment"},
        }
        for path, reasons in expected_reasons.items():
            with self.subTest(path=path):
                self.assertEqual(set(impact.boundary_reasons(path)), reasons)

    def test_boundary_false_positives_do_not_inflate_risk_score(self):
        impact = load_impact_module()
        changed = [
            impact.ChangedFile(path=path, status="M", added=1, deleted=0, boundary_reasons=impact.boundary_reasons(path))
            for path in ["src/rapid.ts", "src/author.ts"]
        ]

        score, level, drivers = impact.score_risk(changed, impacted_count=0, high_churn=set())

        self.assertEqual(score, 2)
        self.assertEqual(level, "LOW")
        self.assertNotIn("touch", "\n".join(drivers))

    def test_historical_churn_uses_one_git_log(self):
        impact = load_impact_module()
        calls = []
        raw = "\n".join(["commit:a", "src/a.ts"] * 10 + ["commit:b", "src/b.ts"])
        original_run_git = impact.run_git

        def fake_run_git(args, cwd, check=True):
            calls.append(args)
            return raw

        impact.run_git = fake_run_git
        try:
            high_churn = impact.historical_churn(Path("/tmp/repo"), {"src/a.ts", "src/b.ts"})
        finally:
            impact.run_git = original_run_git

        self.assertEqual(high_churn, {"src/a.ts"})
        self.assertEqual(len(calls), 1)
        self.assertIn("--name-only", calls[0])


class PrImpactMapSmokeTest(unittest.TestCase):
    def test_reports_reverse_dependency_and_risk(self):
        if not VIEWER_TEMPLATE.exists():
            run(["npm", "run", "build:organism-viewer"], ROOT)

        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            run(["git", "init", "-b", "main"], repo)
            run(["git", "config", "user.email", "test@example.com"], repo)
            run(["git", "config", "user.name", "Test User"], repo)

            (repo / "src").mkdir()
            (repo / "src" / "features" / "auth").mkdir(parents=True)
            (repo / "packages" / "ui").mkdir(parents=True)
            (repo / "apps" / "mobile").mkdir(parents=True)
            (repo / "assets").mkdir()
            (repo / ".github" / "workflows").mkdir(parents=True)
            (repo / "src" / "shared.ts").write_text("export const value = 1;\n", encoding="utf-8")
            (repo / "src" / "app.ts").write_text("import { value } from './shared';\nconsole.log(value);\n", encoding="utf-8")
            (repo / "src" / "shared.test.ts").write_text("test('value exists', () => {});\n", encoding="utf-8")
            (repo / "src" / "far-shared.ts").write_text("export const far = 1;\n", encoding="utf-8")
            (repo / "src" / "far-consumer.ts").write_text("import { far } from './far-shared';\nexport const value = far;\n", encoding="utf-8")
            (repo / "src" / "untested.ts").write_text("export const untested = 1;\n", encoding="utf-8")
            (repo / "src" / "features" / "auth" / "index.ts").write_text("export const auth = true;\n", encoding="utf-8")
            (repo / "packages" / "ui" / "index.ts").write_text("export const Button = 'button';\n", encoding="utf-8")
            (repo / "apps" / "mobile" / "App.tsx").write_text("export function App() { return null; }\n", encoding="utf-8")
            (repo / "README.md").write_text("# Example\n", encoding="utf-8")
            (repo / "assets" / "logo.svg").write_text("<svg />\n", encoding="utf-8")
            (repo / ".github" / "workflows" / "ci.yml").write_text("name: ci\n", encoding="utf-8")
            (repo / "package.json").write_text('{"dependencies":{}}\n', encoding="utf-8")
            run(["git", "add", "."], repo)
            run(["git", "commit", "-m", "initial"], repo)

            run(["git", "checkout", "-b", "feature"], repo)
            (repo / "src" / "shared.ts").write_text("export const value = 2;\n", encoding="utf-8")
            (repo / "src" / "untested.ts").write_text("export const untested = 2;\n", encoding="utf-8")
            (repo / "README.md").write_text("# Example\n\nUpdated docs.\n", encoding="utf-8")
            (repo / "package.json").write_text('{"dependencies":{"left-pad":"1.3.0"}}\n', encoding="utf-8")
            run(["git", "add", "."], repo)
            run(["git", "commit", "-m", "change shared"], repo)

            report = repo / "pr-impact-map.md"
            data = repo / "pr-impact-map.json"
            organism = repo / "pr-impact-organism.html"
            run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--base",
                    "main",
                    "--head",
                    "HEAD",
                    "--out",
                    str(report),
                    "--json-out",
                    str(data),
                    "--organism-out",
                    str(organism),
                    "--organism-scope",
                    "full",
                    "--max-depth",
                    "2",
                ],
                repo,
            )

            markdown = report.read_text(encoding="utf-8")
            diagram = report.with_suffix(".mmd").read_text(encoding="utf-8")
            payload = json.loads(data.read_text(encoding="utf-8"))
            html = organism.read_text(encoding="utf-8")

            self.assertIn("`src/shared.ts`", markdown)
            self.assertIn("depth 1: `src/app.ts`", markdown)
            self.assertIn("**Risk:", markdown)
            self.assertIn("Three.js organism artifact", markdown)
            self.assertIn("Atlas cells:", markdown)
            self.assertIn("Atlas / Organism Model", markdown)
            self.assertIn("src/app.ts", diagram)
            self.assertIn("src/shared.ts", diagram)
            self.assertEqual(payload["summary"]["directlyChangedFiles"], 4)
            self.assertEqual(payload["meta"]["organismScope"], "full")
            nodes_by_path = {node["path"]: node for node in payload["nodes"]}
            self.assertIn("src/shared.ts", nodes_by_path)
            self.assertIn("src/app.ts", nodes_by_path)
            self.assertIn("README.md", nodes_by_path)
            self.assertIn("assets/logo.svg", nodes_by_path)
            self.assertIn(".github/workflows/ci.yml", nodes_by_path)
            self.assertEqual(nodes_by_path["README.md"]["fileRole"], "docs")
            self.assertEqual(nodes_by_path["assets/logo.svg"]["fileRole"], "asset")
            self.assertEqual(nodes_by_path["package.json"]["fileRole"], "dependency/lockfile")
            self.assertEqual(nodes_by_path[".github/workflows/ci.yml"]["fileRole"], "config/build/CI")
            self.assertEqual(nodes_by_path["src/shared.test.ts"]["fileRole"], "test")
            self.assertEqual(nodes_by_path["README.md"]["organ"], "root")
            self.assertEqual(nodes_by_path["packages/ui/index.ts"]["organ"], "packages/ui")
            self.assertEqual(nodes_by_path["apps/mobile/App.tsx"]["organ"], "apps/mobile")
            self.assertEqual(nodes_by_path["src/features/auth/index.ts"]["organ"], "src/features/auth")
            self.assertEqual(nodes_by_path["src/shared.ts"]["coverage"]["status"], "nearby")
            self.assertIn("src/shared.test.ts", nodes_by_path["src/shared.ts"]["coverage"]["relatedTests"])
            self.assertEqual(nodes_by_path["src/untested.ts"]["coverage"]["status"], "missing")
            self.assertIn("no-tests", nodes_by_path["src/untested.ts"]["riskTraits"])
            self.assertIn("dependency-change", nodes_by_path["package.json"]["riskTraits"])
            self.assertEqual(nodes_by_path["src/far-shared.ts"]["dependentCount"], 1)
            self.assertTrue(payload["reviewPriorityDetails"])
            self.assertIn("organs", payload)
            self.assertEqual(payload["summary"]["repoFiles"], len(payload["nodes"]))
            self.assertGreaterEqual(payload["summary"]["repoFiles"], 11)
            self.assertEqual(
                {(edge["source"], edge["target"]) for edge in payload["edges"]},
                {("src/app.ts", "src/shared.ts"), ("src/far-consumer.ts", "src/far-shared.ts")},
            )
            self.assertIn("Impact Organism", html)
            self.assertIn("InstancedMesh", html)
            self.assertIn("scope-toggle", html)
            self.assertIn("commit-form", html)
            self.assertIn("/api/analyze-commit", html)
            self.assertIn("Atlas", html)
            self.assertIn("Health", html)
            self.assertIn("History", html)
            self.assertIn("/api/analyze-history", html)
            self.assertIn("Local repository", html)
            self.assertIn("/api/analyze-local", html)
            self.assertIn("Visualization", html)
            self.assertIn("Protein Fold", html)
            self.assertIn("protein-fold", html)
            self.assertIn("contact bonds", html)
            self.assertIn("Selected cell", html)
            self.assertIn("Repo as organism", html)
            self.assertIn("Source", html)
            self.assertIn("src/shared.ts", html)


if __name__ == "__main__":
    unittest.main()
