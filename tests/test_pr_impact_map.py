import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "pr-impact-map.py"
VIEWER_TEMPLATE = ROOT / "viewer" / "dist" / "pr-impact-organism.template.html"


def run(command, cwd):
    return subprocess.run(command, cwd=cwd, check=True, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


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
            self.assertTrue(payload["reviewPriorityDetails"])
            self.assertIn("organs", payload)
            self.assertEqual(payload["summary"]["repoFiles"], len(payload["nodes"]))
            self.assertGreaterEqual(payload["summary"]["repoFiles"], 11)
            self.assertEqual(
                {(edge["source"], edge["target"]) for edge in payload["edges"]},
                {("src/app.ts", "src/shared.ts")},
            )
            self.assertIn("Impact Organism", html)
            self.assertIn("InstancedMesh", html)
            self.assertIn("scope-toggle", html)
            self.assertIn("commit-form", html)
            self.assertIn("/api/analyze-commit", html)
            self.assertIn("Atlas", html)
            self.assertIn("Source", html)
            self.assertIn("src/shared.ts", html)


if __name__ == "__main__":
    unittest.main()
