import json
import subprocess
import sys
import tempfile
import unittest
from dataclasses import dataclass, field
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "pr-impact-map.py"


def run(command, cwd):
    return subprocess.run(command, cwd=cwd, check=True, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


@dataclass(frozen=True)
class EvalScenario:
    name: str
    base_files: dict[str, str]
    changed_files: dict[str, str]
    must_review: set[str]
    true_impacted: set[str] = field(default_factory=set)
    expected_risk_reasons: dict[str, set[str]] = field(default_factory=dict)
    first_critical_must_be_top_two: bool = False


class ReviewerUsefulnessEvalTest(unittest.TestCase):
    def test_review_graph_prioritizes_useful_review_targets(self):
        reports = [run_scenario(scenario) for scenario in scenarios()]
        suite = aggregate_metrics(reports)

        self.assertGreaterEqual(suite["critical_recall_at_5"], 0.9, suite)
        self.assertLessEqual(suite["noise_rate_at_5"], 0.25, suite)
        self.assertGreaterEqual(suite["impact_recall"], 0.85, suite)
        self.assertGreaterEqual(suite["risk_reason_accuracy"], 0.9, suite)

        for report in reports:
            if report["scenario"].first_critical_must_be_top_two:
                self.assertLessEqual(report["first_critical_rank"], 2, report)


def scenarios():
    return [
        EvalScenario(
            name="isolated_leaf_change",
            base_files={
                "src/leaf.ts": "export const leaf = 1;\n",
                "src/unrelated.ts": "export const unrelated = 1;\n",
                "src/leaf.test.ts": "import { leaf } from './leaf';\ntest('leaf', () => expect(leaf).toBe(1));\n",
            },
            changed_files={"src/leaf.ts": "export const leaf = 2;\n"},
            must_review={"src/leaf.ts"},
            expected_risk_reasons={"src/leaf.ts": {"changed-file"}},
        ),
        EvalScenario(
            name="shared_utility_change_with_downstream_dependents",
            base_files={
                "src/shared/format.ts": "export const format = (value) => String(value);\n",
                "src/features/billing/view.ts": "import { format } from '../../shared/format';\nexport const view = format(1);\n",
                "src/features/profile/view.ts": "import { format } from '../../shared/format';\nexport const profile = format(2);\n",
                "src/shared/format.test.ts": "import { format } from './format';\ntest('format', () => expect(format(1)).toBe('1'));\n",
            },
            changed_files={"src/shared/format.ts": "export const format = (value) => Number(value).toFixed(2);\n"},
            must_review={"src/shared/format.ts"},
            true_impacted={"src/features/billing/view.ts", "src/features/profile/view.ts"},
            expected_risk_reasons={"src/shared/format.ts": {"public/shared/generated"}},
            first_critical_must_be_top_two=True,
        ),
        EvalScenario(
            name="api_auth_boundary_change",
            base_files={
                "src/auth/session.ts": "export const requireSession = () => true;\n",
                "src/api/handler.ts": "import { requireSession } from '../auth/session';\nexport const handler = () => requireSession();\n",
                "src/api/handler.test.ts": "import { handler } from './handler';\ntest('handler', () => expect(handler()).toBe(true));\n",
            },
            changed_files={"src/auth/session.ts": "export const requireSession = () => false;\n"},
            must_review={"src/auth/session.ts"},
            true_impacted={"src/api/handler.ts"},
            expected_risk_reasons={"src/auth/session.ts": {"auth/security/permissions"}},
            first_critical_must_be_top_two=True,
        ),
        EvalScenario(
            name="missing_test_risky_source_change",
            base_files={
                "src/risk/calculate.ts": "export const calculate = (value) => value + 1;\n",
                "src/risk/consumer.ts": "import { calculate } from './calculate';\nexport const result = calculate(1);\n",
            },
            changed_files={"src/risk/calculate.ts": "export const calculate = (value) => value * 2;\n"},
            must_review={"src/risk/calculate.ts"},
            true_impacted={"src/risk/consumer.ts"},
            expected_risk_reasons={"src/risk/calculate.ts": {"no-tests"}},
        ),
        EvalScenario(
            name="lockfile_package_change",
            base_files={
                "package.json": '{"dependencies":{"left-pad":"1.1.0"}}\n',
                "package-lock.json": '{"lockfileVersion":3,"packages":{}}\n',
                "src/app.ts": "export const app = true;\n",
            },
            changed_files={
                "package.json": '{"dependencies":{"left-pad":"1.3.0"}}\n',
                "package-lock.json": '{"lockfileVersion":3,"packages":{"node_modules/left-pad":{"version":"1.3.0"}}}\n',
            },
            must_review={"package.json", "package-lock.json"},
            expected_risk_reasons={
                "package.json": {"dependency-change", "package/dependencies"},
                "package-lock.json": {"dependency-change", "package/dependencies"},
            },
            first_critical_must_be_top_two=True,
        ),
        EvalScenario(
            name="cross_module_propagation",
            base_files={
                "packages/core/index.ts": "export const core = () => 'v1';\n",
                "apps/web/page.ts": "import { core } from '../../packages/core';\nexport const page = core();\n",
                "apps/admin/page.ts": "import { core } from '../../packages/core';\nexport const admin = core();\n",
                "worker/job.ts": "import { core } from '../packages/core';\nexport const job = core();\n",
                "packages/core/index.test.ts": "import { core } from './index';\ntest('core', () => expect(core()).toBe('v1'));\n",
            },
            changed_files={"packages/core/index.ts": "export const core = () => 'v2';\n"},
            must_review={"packages/core/index.ts"},
            true_impacted={"apps/web/page.ts", "apps/admin/page.ts", "worker/job.ts"},
            expected_risk_reasons={"packages/core/index.ts": {"public-interface"}},
            first_critical_must_be_top_two=True,
        ),
    ]


def run_scenario(scenario):
    with tempfile.TemporaryDirectory() as directory:
        repo = Path(directory)
        run(["git", "init", "-b", "main"], repo)
        run(["git", "config", "user.email", "test@example.com"], repo)
        run(["git", "config", "user.name", "Test User"], repo)

        write_files(repo, scenario.base_files)
        run(["git", "add", "."], repo)
        run(["git", "commit", "-m", "base"], repo)

        run(["git", "checkout", "-b", scenario.name], repo)
        write_files(repo, scenario.changed_files)
        run(["git", "add", "."], repo)
        run(["git", "commit", "-m", scenario.name], repo)

        data_path = repo / "pr-impact-map.json"
        run(
            [
                sys.executable,
                str(SCRIPT),
                "--base",
                "main",
                "--head",
                "HEAD",
                "--out",
                str(repo / "pr-impact-map.md"),
                "--json-out",
                str(data_path),
                "--max-depth",
                "2",
            ],
            repo,
        )
        payload = json.loads(data_path.read_text(encoding="utf-8"))
        return evaluate_payload(scenario, payload)


def write_files(repo, files):
    for path, text in files.items():
        target = repo / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")


def evaluate_payload(scenario, payload):
    nodes_by_path = {node["path"]: node for node in payload["nodes"]}
    top_five = payload["reviewPriority"][:5]
    critical_in_top_five = scenario.must_review & set(top_five)
    first_critical_rank = min((top_five.index(path) + 1 for path in scenario.must_review if path in top_five), default=999)
    noise_count = sum(1 for path in top_five if nodes_by_path[path]["role"] != "changed" and path not in scenario.must_review)
    impacted = {node["path"] for node in payload["nodes"] if node["role"] == "impacted"}
    matched_risk_reasons = risk_reason_matches(scenario.expected_risk_reasons, nodes_by_path, payload["reviewPriorityDetails"])

    for path in scenario.must_review:
        if nodes_by_path[path]["role"] != "changed":
            raise AssertionError(f"{scenario.name}: {path} should be directly changed")
    for path in scenario.true_impacted:
        if nodes_by_path[path]["role"] != "impacted":
            raise AssertionError(f"{scenario.name}: {path} should be graph-impacted")
        if nodes_by_path[path]["impactDepth"] is None:
            raise AssertionError(f"{scenario.name}: {path} should have impact depth")
    if payload["summary"]["dependencyEdges"] < len(scenario.true_impacted):
        raise AssertionError(f"{scenario.name}: expected dependency edges for true impacted files")

    return {
        "scenario": scenario,
        "critical_recall_at_5": len(critical_in_top_five) / len(scenario.must_review),
        "first_critical_rank": first_critical_rank,
        "noise_rate_at_5": noise_count / max(len(top_five), 1),
        "impact_recall": len(scenario.true_impacted & impacted) / max(len(scenario.true_impacted), 1),
        "impact_precision": len(scenario.true_impacted & impacted) / max(len(impacted), 1),
        "risk_reason_accuracy": matched_risk_reasons,
        "top_five": top_five,
        "impacted": impacted,
    }


def risk_reason_matches(expected_by_path, nodes_by_path, priority_details):
    expected = sum(len(reasons) for reasons in expected_by_path.values())
    if not expected:
        return 1.0

    priority_reasons = {detail["path"]: set(detail["reasons"]) for detail in priority_details}
    matched = 0
    for path, expected_reasons in expected_by_path.items():
        actual = set(nodes_by_path[path]["riskTraits"]) | priority_reasons.get(path, set())
        if "changed-file" in expected_reasons and nodes_by_path[path]["role"] == "changed":
            actual.add("changed-file")
        matched += len(expected_reasons & actual)
    return matched / expected


def aggregate_metrics(reports):
    return {
        "critical_recall_at_5": average(report["critical_recall_at_5"] for report in reports),
        "noise_rate_at_5": average(report["noise_rate_at_5"] for report in reports),
        "impact_recall": average(report["impact_recall"] for report in reports if report["scenario"].true_impacted),
        "impact_precision": average(report["impact_precision"] for report in reports if report["scenario"].true_impacted),
        "risk_reason_accuracy": average(report["risk_reason_accuracy"] for report in reports),
        "reports": reports,
    }


def average(values):
    values = list(values)
    return sum(values) / len(values)


if __name__ == "__main__":
    unittest.main()
