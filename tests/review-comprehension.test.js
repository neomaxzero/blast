import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDomainReviewCoverage,
  buildReviewConfidence,
  buildReviewDecision,
  buildReviewFocus,
  buildReviewGates,
  buildReviewNextStep,
  buildReviewOutcome,
  buildReviewProgress,
  buildReviewQueue,
  buildReviewRoute,
} from "../viewer/src/reviewIntelligence.js";

test("review comprehension eval exposes actionable labels, traces, and next steps", () => {
  const reports = comprehensionScenarios().map(evaluateComprehensionScenario);
  const suite = {
    target_visibility: average(reports.map((report) => report.targetVisible)),
    action_accuracy: average(reports.map((report) => report.actionAccurate)),
    risk_label_accuracy: average(reports.map((report) => report.riskLabelAccurate)),
    trace_visibility: average(reports.filter((report) => report.traceExpected).map((report) => report.traceVisible)),
    next_step_visibility: average(reports.map((report) => report.nextStepVisible)),
    reports,
  };

  assert.equal(suite.target_visibility, 1, suite);
  assert.equal(suite.action_accuracy, 1, suite);
  assert.equal(suite.risk_label_accuracy, 1, suite);
  assert.equal(suite.trace_visibility, 1, suite);
  assert.equal(suite.next_step_visibility, 1, suite);
});

function comprehensionScenarios() {
  return [
    {
      name: "control surface explains blast radius",
      data: {
        nodes: [reviewNode("package-lock.json", "changed", { fileRole: "dependency/lockfile", riskTraits: ["dependency-change"] })],
        edges: [],
        reviewPriority: ["package-lock.json"],
      },
      target: "package-lock.json",
      action: "Check control blast radius",
      rankReason: "control surface",
      traceLabel: "Mutation origin",
      explanation: "control surface can alter behavior outside its folder",
    },
    {
      name: "weak tested impacted cell explains dependency path",
      data: {
        nodes: [
          reviewNode("src/mutation.ts", "changed"),
          reviewNode("src/shared.ts", "impacted", { dependentCount: 6, coverage: { status: "missing", relatedTests: [] } }),
        ],
        edges: [{ source: "src/shared.ts", target: "src/mutation.ts", kind: "import", inferred: false }],
        reviewPriority: ["src/shared.ts", "src/mutation.ts"],
      },
      target: "src/shared.ts",
      action: "Find or add test coverage",
      rankReason: "weak tests",
      traceLabel: "1 dependency step from mutation",
      explanation: "1-step dependency path from mutation",
    },
    {
      name: "high fanout cell tells reviewer to inspect callers",
      data: {
        nodes: [
          reviewNode("src/mutation.ts", "changed"),
          reviewNode("src/shared.ts", "impacted", { dependentCount: 8, coverage: { status: "nearby", relatedTests: ["src/shared.test.ts"] } }),
        ],
        edges: [{ source: "src/shared.ts", target: "src/mutation.ts", kind: "import", inferred: false }],
        reviewPriority: ["src/shared.ts", "src/mutation.ts"],
      },
      target: "src/shared.ts",
      action: "Inspect high-fanout callers",
      rankReason: "fanout",
      traceLabel: "1 dependency step from mutation",
      explanation: "8 dependents make it structurally central",
    },
    {
      name: "propagated behavior shows mutation trace",
      data: {
        nodes: [
          reviewNode("src/mutation.ts", "changed"),
          reviewNode("src/shared.ts", "impacted"),
          reviewNode("src/feature.ts", "impacted"),
        ],
        edges: [
          { source: "src/shared.ts", target: "src/mutation.ts", kind: "import", inferred: false },
          { source: "src/feature.ts", target: "src/shared.ts", kind: "import", inferred: false },
        ],
        reviewPriority: ["src/feature.ts", "src/mutation.ts"],
      },
      target: "src/feature.ts",
      action: "Follow dependency path",
      rankReason: "propagation D2",
      traceLabel: "2 dependency steps from mutation",
      explanation: "2-step dependency path from mutation",
    },
    {
      name: "changed mutation keeps the reviewer anchored at the diff",
      data: {
        nodes: [reviewNode("src/mutation.ts", "changed", { changedLines: 12, added: 8, deleted: 4 })],
        edges: [],
        reviewPriority: ["src/mutation.ts"],
      },
      target: "src/mutation.ts",
      action: "Review mutation diff first",
      rankReason: "mutation",
      traceLabel: "Mutation origin",
      explanation: "mutation starts here with +8/-4",
    },
  ];
}

function evaluateComprehensionScenario(scenario) {
  const queue = buildReviewQueue(scenario.data);
  const focus = buildReviewFocus(scenario.data, queue);
  const progress = buildReviewProgress(queue);
  const outcome = buildReviewOutcome(progress);
  const confidence = buildReviewConfidence(progress, focus);
  const domainCoverage = buildDomainReviewCoverage(focus.domainSlices);
  const gates = buildReviewGates(progress, focus, { nextPath: progress.nextPath });
  const route = buildReviewRoute({ data: scenario.data, queue, focus, progress });
  const nextItem = queue.find((item) => item.path === progress.nextPath) || null;
  const decision = buildReviewDecision({ progress, focus, outcome, confidence, nextItem });
  const nextStep = buildReviewNextStep({ decision, nextItem, gates, domainCoverage });
  const item = queue.find((candidate) => candidate.path === scenario.target);
  const visibleCopy = [
    item?.path,
    item?.action,
    item?.rankReason,
    item?.trace?.label,
    item?.structuralReason,
    ...(item?.checklist || []),
    nextStep.label,
    nextStep.action,
    nextStep.detail,
    ...nextStep.reasons,
    decision.label,
    decision.detail,
    decision.nextAction,
    ...route.flatMap((step) => [step.label, step.detail, step.samplePath]),
  ]
    .filter(Boolean)
    .join("\n");

  return {
    scenario: scenario.name,
    targetVisible: Number(Boolean(item) && visibleCopy.includes(scenario.target)),
    actionAccurate: Number(item?.action === scenario.action),
    riskLabelAccurate: Number(item?.rankReason === scenario.rankReason),
    traceExpected: Boolean(scenario.traceLabel),
    traceVisible: Number(visibleCopy.includes(scenario.traceLabel)),
    nextStepVisible: Number(visibleCopy.includes(scenario.action)),
    explanationVisible: Number(visibleCopy.includes(scenario.explanation)),
    visibleCopy,
  };
}

function reviewNode(path, role, overrides = {}) {
  return {
    path,
    role,
    fileRole: "source",
    module: path.split("/")[0] || "root",
    organ: path.split("/")[0] || "root",
    impactDepth: role === "impacted" ? 1 : null,
    dependentCount: 0,
    changedLines: role === "changed" ? 1 : 0,
    added: role === "changed" ? 1 : 0,
    deleted: 0,
    boundaryReasons: [],
    isBoundary: false,
    isTest: false,
    isSource: true,
    isPublicInterface: false,
    coverage: { status: "nearby", relatedTests: ["src/example.test.ts"] },
    riskTraits: [],
    ...overrides,
  };
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
