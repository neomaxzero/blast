import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import test from "node:test";
import { join } from "node:path";
import { analyzeLocalRepository, browseLocalDirectories, createAppServer, listLocalRepositoryRefs, normalizeBranchRef, normalizeHistoryCommits, normalizeLocalRef, parseGitHubCommitUrl, repositoryCacheDir, validateLocalRepository } from "../scripts/pr-impact-map-server.js";
import { atlasCellColor, buildPositionMapForData, cameraDistanceBounds, cellScale, diffChangeDirection, nodeHealthState, normalizeUnitSeparation } from "../viewer/src/organismScene.js";
import { createProteinFoldLayout, summarizeProteinFoldDomains } from "../viewer/src/proteinFoldLayout.js";
import { buildApprovalReadout, buildApprovalReadoutNote, buildAttentionList, buildBlastRadiusSignal, buildCellReviewNote, buildDomainReviewCoverage, buildFilteredQueueBrief, buildInspectionTrailNote, buildResolvedList, buildReviewCompass, buildReviewCompletionAction, buildReviewConfidence, buildReviewDecision, buildReviewDecisionNote, buildReviewFocus, buildReviewGateNote, buildReviewGates, buildReviewHandoff, buildReviewHandoffPacket, buildReviewNextStep, buildReviewOutcome, buildReviewProgress, buildReviewProof, buildReviewProofNote, buildReviewQueue, buildReviewRoute, buildReviewRouteNote, buildReviewSessionSummary, buildReviewVerdict, buildReviewVerdictNote, buildStructuralReviewReason, buildTimelineFrameNote, buildTimelineShift, completeReviewItems, completeReviewQueue, filterReviewItemsByRankReason, filterReviewQueue, githubFileLinks, githubFileUrl, hasReviewSession, rankReasonGroup, reviewAction, reviewBadges, reviewChecklist, reviewRankReason, timelineCellSignal, traceMutationPath } from "../viewer/src/reviewIntelligence.js";
import { DEFAULT_VISUALIZATION_ALGORITHM, getVisualizationAlgorithm, isVisualizationAlgorithm } from "../viewer/src/visualizationAlgorithms.js";

test("parses GitHub commit URLs", () => {
  const parsed = parseGitHubCommitUrl("https://github.com/facebook/react/commit/b91823e21434ac665450e67ddc6f816710255938");

  assert.equal(parsed.owner, "facebook");
  assert.equal(parsed.repo, "react");
  assert.equal(parsed.sha, "b91823e21434ac665450e67ddc6f816710255938");
  assert.equal(parsed.repositoryUrl, "https://github.com/facebook/react.git");
  assert.equal(parsed.inputType, "commit");
});

test("parses GitHub repository URLs as latest default-branch commit input", () => {
  const parsed = parseGitHubCommitUrl("https://github.com/facebook/react");

  assert.equal(parsed.owner, "facebook");
  assert.equal(parsed.repo, "react");
  assert.equal(parsed.sha, null);
  assert.equal(parsed.repositoryUrl, "https://github.com/facebook/react.git");
  assert.equal(parsed.commitUrl, null);
  assert.equal(parsed.inputType, "repository");
});

test("parses GitHub repository URLs with .git suffix", () => {
  const parsed = parseGitHubCommitUrl("https://github.com/facebook/react.git");

  assert.equal(parsed.owner, "facebook");
  assert.equal(parsed.repo, "react");
  assert.equal(parsed.repositoryUrl, "https://github.com/facebook/react.git");
});

test("rejects unsupported GitHub URLs", () => {
  assert.throws(() => parseGitHubCommitUrl("https://github.com/facebook/react/pull/1"), /owner\/repo/);
});

test("rejects non-GitHub URLs", () => {
  assert.throws(() => parseGitHubCommitUrl("https://example.com/facebook/react/commit/b91823e"), /github.com/);
});

test("builds stable repository cache paths", () => {
  const parsed = parseGitHubCommitUrl("https://github.com/facebook/react/commit/b91823e21434ac665450e67ddc6f816710255938");

  assert.equal(repositoryCacheDir(parsed, "/tmp/pr-impact-map-cache"), join("/tmp/pr-impact-map-cache", "facebook", "react"));
});

test("normalizes bounded branch history inputs", () => {
  assert.equal(normalizeHistoryCommits(1), 2);
  assert.equal(normalizeHistoryCommits(8), 8);
  assert.equal(normalizeHistoryCommits(200), 20);
  assert.equal(normalizeBranchRef("origin/main"), "main");
  assert.equal(normalizeBranchRef("feature/organism-history"), "feature/organism-history");
  assert.throws(() => normalizeBranchRef("../main"), /unsupported/);
});

test("normalizes local refs without allowing traversal-like ref syntax", () => {
  assert.equal(normalizeLocalRef("HEAD~1"), "HEAD~1");
  assert.equal(normalizeLocalRef("feature/local-picker"), "feature/local-picker");
  assert.throws(() => normalizeLocalRef("../main"), /unsupported/);
  assert.throws(() => normalizeLocalRef("@{upstream}"), /unsupported/);
});

test("browses local directories inside the configured root only", () => {
  withTempBrowseRoot((root) => {
    const repo = join(root, "repo");
    const folder = join(root, "folder");
    mkdirSync(repo);
    mkdirSync(folder);
    git(["init", "-b", "main"], repo);

    const listing = browseLocalDirectories(root);
    assert.equal(listing.root, root);
    assert.equal(listing.parent, null);
    assert.deepEqual(
      listing.entries.map((entry) => [entry.name, entry.isGitRepo]),
      [
        ["repo", true],
        ["folder", false],
      ],
    );
    assert.throws(() => browseLocalDirectories(join(root, "..")), /browse root/);
  });
});

test("validates a local git repository from a nested folder", () => {
  withTempBrowseRoot((root) => {
    const repo = createLocalImpactRepo(root);
    const nested = join(repo, "src");

    const resolved = validateLocalRepository(nested);

    assert.equal(resolved.path, repo);
    assert.equal(resolved.name, "impact-repo");
    assert.equal(resolved.currentBranch, "feature/local-impact");
    assert.ok(resolved.head);
  });
});

test("discovers local refs and defaults base/head for local repositories", () => {
  withTempBrowseRoot((root) => {
    const repo = createLocalImpactRepo(root);

    const refs = listLocalRepositoryRefs(repo);

    assert.equal(refs.defaults.base, "main");
    assert.equal(refs.defaults.head, "feature/local-impact");
    assert.ok(refs.refs.branches.some((branch) => branch.name === "main"));
    assert.ok(refs.refs.branches.some((branch) => branch.name === "feature/local-impact"));
    assert.ok(refs.refs.commits.length >= 2);
  });
});

test("analyzes a local repository through the local analyzer path", () => {
  withTempBrowseRoot((root) => {
    const repo = createLocalImpactRepo(root);

    const result = analyzeLocalRepository({ repoPath: repo, base: "main", head: "feature/local-impact", maxDepth: 2, scope: "impact" });

    assert.equal(result.data.meta.sourceType, "local");
    assert.equal(result.data.meta.repository, "impact-repo");
    assert.equal(result.data.meta.repoPath, repo);
    assert.equal(result.data.summary.directlyChangedFiles, 1);
    assert.ok(result.data.edges.some((edge) => edge.source === "src/app.ts" && edge.target === "src/shared.ts"));
    assert.match(result.markdown, /PR Impact Map/);
  });
});

test("serves local analysis through /api/analyze-local", async () => {
  await withTempBrowseRootAsync(async (root) => {
    const repo = createLocalImpactRepo(root);
    const server = createAppServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/analyze-local`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repoPath: repo, base: "main", head: "feature/local-impact", maxDepth: 2, scope: "impact" }),
      });
      const payload = await response.json();

      assert.equal(response.status, 200);
      assert.equal(payload.data.meta.sourceType, "local");
      assert.match(payload.markdown, /Directly changed files/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

test("allows large atlas views to zoom out far enough to frame dense repos", () => {
  const smallAtlas = cameraDistanceBounds(true, 300, 30, 20);
  const reactScaleAtlas = cameraDistanceBounds(true, 8000, 140, 900);

  assert.equal(cameraDistanceBounds(false, 8000, 140, 900).max, 180);
  assert.ok(reactScaleAtlas.max > smallAtlas.max);
  assert.ok(reactScaleAtlas.max >= 650);
  assert.ok(reactScaleAtlas.initial < reactScaleAtlas.max);
});

test("normalizes unit separation controls to the supported layout range", () => {
  assert.equal(normalizeUnitSeparation(undefined), 1);
  assert.equal(normalizeUnitSeparation("1.35"), 1.35);
  assert.equal(normalizeUnitSeparation(0.2), 0.75);
  assert.equal(normalizeUnitSeparation(9), 2.5);
  assert.equal(normalizeUnitSeparation(Number.NaN), 1);
});

test("unit separation spreads layout positions without changing cell scale", () => {
  const data = {
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("docs/readme.md", "unchanged", "docs"),
      proteinNode("packages/ui/button.ts", "impacted"),
    ],
    edges: [{ source: "packages/ui/button.ts", target: "src/a.ts", kind: "import", inferred: false }],
    reviewPriority: ["src/a.ts"],
  };
  const organismAlgorithm = getVisualizationAlgorithm("organism");
  const compactPositions = buildPositionMapForData(data, "full", organismAlgorithm, true, false, false, 1);
  const spreadPositions = buildPositionMapForData(data, "full", organismAlgorithm, true, false, false, 2);
  const targetPath = "packages/ui/button.ts";
  const targetNode = data.nodes.find((node) => node.path === targetPath);

  assert.ok(originDistance(spreadPositions.get(targetPath)) > originDistance(compactPositions.get(targetPath)));
  assert.equal(cellScale(targetNode), cellScale({ ...targetNode }));

  const proteinFoldAlgorithm = getVisualizationAlgorithm("protein-fold");
  const compactFold = buildPositionMapForData(data, "impact", proteinFoldAlgorithm, false, false, true, 1);
  const spreadFold = buildPositionMapForData(data, "impact", proteinFoldAlgorithm, false, false, true, 2);
  assert.ok(originDistance(spreadFold.get("src/a.ts")) > originDistance(compactFold.get("src/a.ts")));
});

test("uses visible colors for passive atlas cells", () => {
  const sourceColor = atlasCellColor({ path: "packages/react/src/React.js", module: "packages/react", fileRole: "source", role: "unchanged" });
  const docsColor = atlasCellColor({ path: "docs/reference.md", module: "docs", fileRole: "docs", role: "unchanged" });

  assert.notEqual(sourceColor, docsColor);
  assert.ok(sourceColor > 0x303030);
  assert.ok(docsColor > 0x303030);
});

test("classifies changed files by diff direction", () => {
  assert.equal(diffChangeDirection({ role: "changed", status: "D", added: 0, deleted: 12 }), "reduction");
  assert.equal(diffChangeDirection({ role: "changed", status: "M", added: 2, deleted: 20 }), "reduction");
  assert.equal(diffChangeDirection({ role: "changed", status: "A", added: 12, deleted: 0 }), "growth");
  assert.equal(diffChangeDirection({ role: "changed", status: "M", added: 8, deleted: 7 }), "mixed");
  assert.equal(diffChangeDirection({ role: "impacted", added: 0, deleted: 10 }), "none");
});

test("classifies client-side health states from existing analyzer data", () => {
  assert.equal(nodeHealthState({ fileRole: "dependency/lockfile", role: "changed" }), "control-risk");
  assert.equal(nodeHealthState({ fileRole: "source", role: "impacted" }), "inflamed");
  assert.equal(nodeHealthState({ fileRole: "source", role: "unchanged", dependentCount: 5, coverage: { status: "nearby" } }), "fragile");
  assert.equal(nodeHealthState({ fileRole: "test", role: "unchanged", isTest: true }), "healthy");
  assert.equal(nodeHealthState({ fileRole: "generated", role: "unchanged" }), "scar-tissue");
  assert.equal(nodeHealthState({ fileRole: "docs", role: "unchanged" }), "unknown");
});

test("selects visualization algorithms from a stable registry", () => {
  assert.equal(DEFAULT_VISUALIZATION_ALGORITHM, "organism");
  assert.equal(getVisualizationAlgorithm("genome").id, "genome");
  assert.equal(getVisualizationAlgorithm("fold").id, "protein-fold");
  assert.equal(getVisualizationAlgorithm("protein-fold").id, "protein-fold");
  assert.equal(getVisualizationAlgorithm("missing").id, "organism");
  assert.equal(isVisualizationAlgorithm("protein-fold"), true);
  assert.equal(isVisualizationAlgorithm("missing"), false);
});

test("protein fold layout is deterministic and pulls import contacts closer", () => {
  const nodes = [
    proteinNode("src/a.ts", "changed"),
    proteinNode("src/b.ts", "impacted"),
    proteinNode("src/c.ts", "unchanged"),
    proteinNode("docs/readme.md", "unchanged", "docs"),
  ];
  const edges = [{ source: "src/b.ts", target: "src/a.ts", kind: "import", inferred: false }];
  const first = createProteinFoldLayout({ nodes, edges, reviewPriority: ["src/a.ts"] });
  const second = createProteinFoldLayout({ nodes, edges, reviewPriority: ["src/a.ts"] });

  assert.deepEqual(first.debugByPath.get("src/a.ts"), second.debugByPath.get("src/a.ts"));
  assert.equal(first.debugByPath.get("src/a.ts").sequenceIndex, 1);
  assert.equal(first.debugByPath.get("src/a.ts").layoutMode, "protein-fold");
  assert.ok(first.debugByPath.get("src/a.ts").contactEdgeCount > 0);
  assert.ok(distance(first.positionByPath.get("src/a.ts"), first.positionByPath.get("src/b.ts")) < distance(first.positionByPath.get("src/a.ts"), first.positionByPath.get("docs/readme.md")));
});

test("protein fold exposes stable domain membranes for top-level packages", () => {
  const nodes = [
    proteinNode("api/index.ts", "changed"),
    proteinNode("api/routes.ts", "impacted"),
    proteinNode("ui/App.tsx", "unchanged"),
    proteinNode("ui/Button.tsx", "impacted"),
    proteinNode("worker/job.ts", "unchanged"),
  ];
  const layout = createProteinFoldLayout({
    nodes,
    edges: [
      { source: "api/routes.ts", target: "api/index.ts", kind: "import", inferred: false },
      { source: "ui/App.tsx", target: "ui/Button.tsx", kind: "import", inferred: false },
    ],
    reviewPriority: ["api/index.ts", "ui/Button.tsx"],
  });

  const first = summarizeProteinFoldDomains(nodes, layout.positionByPath);
  const second = summarizeProteinFoldDomains([...nodes].reverse(), layout.positionByPath);

  assert.deepEqual(first, second);
  assert.deepEqual(first.map((domain) => [domain.id, domain.count]), [
    ["api", 2],
    ["ui", 2],
    ["worker", 1],
  ]);
  assert.ok(first.every((domain) => domain.radius >= 4.5));
  assert.ok(distance(first[0].center, first[1].center) > 8);
});

test("traces a deterministic mutation path through imports", () => {
  const data = {
    nodes: [
      proteinNode("src/mutation.ts", "changed"),
      proteinNode("src/shared.ts", "impacted"),
      proteinNode("src/feature.ts", "impacted"),
      proteinNode("src/unrelated.ts", "unchanged"),
    ],
    edges: [
      { source: "src/shared.ts", target: "src/mutation.ts", kind: "import", inferred: false },
      { source: "src/feature.ts", target: "src/shared.ts", kind: "import", inferred: false },
    ],
  };

  const trace = traceMutationPath("src/feature.ts", data);

  assert.equal(trace.status, "connected");
  assert.equal(trace.label, "2 dependency steps from mutation");
  assert.deepEqual(trace.nodes, ["src/mutation.ts", "src/shared.ts", "src/feature.ts"]);
  assert.deepEqual(
    trace.steps.map((step) => step.relation),
    ["mutation source", "imported by", "imported by"],
  );
});

test("returns a clear trace state for mutation origins and disconnected files", () => {
  const data = {
    nodes: [proteinNode("src/mutation.ts", "changed"), proteinNode("src/unrelated.ts", "unchanged")],
    edges: [],
  };

  assert.equal(traceMutationPath("src/mutation.ts", data).label, "Mutation origin");
  assert.equal(traceMutationPath("src/unrelated.ts", data).label, "No import path to mutation");
});

test("builds review queue items with mutation distance and health signals", () => {
  const data = {
    meta: { sourceUrl: "https://github.com/example/repo/commit/abc1234" },
    nodes: [
      proteinNode("src/mutation.ts", "changed"),
      { ...proteinNode("src/shared.ts", "impacted"), dependentCount: 6, coverage: { status: "missing", relatedTests: [] } },
      proteinNode("src/feature.ts", "impacted"),
    ],
    edges: [
      { source: "src/shared.ts", target: "src/mutation.ts", kind: "import", inferred: false },
      { source: "src/feature.ts", target: "src/shared.ts", kind: "import", inferred: false },
    ],
    reviewPriority: ["src/shared.ts", "src/mutation.ts", "missing.ts"],
  };

  const queue = buildReviewQueue(data);

  assert.equal(queue.length, 2);
  assert.equal(queue[0].sourceUrl, "https://github.com/example/repo/blob/abc1234/src/shared.ts");
  assert.equal(queue[0].rankReason, "weak tests");
  assert.deepEqual(queue[0].badges, ["affected", "weak tests", "fanout", "D1"]);
  assert.deepEqual(queue[0].checklist.slice(0, 2), ["Find the missing test surface before approving.", "Sample callers: 6 dependents make this shared tissue."]);
  assert.equal(queue[0].structuralReason, "1-step dependency path from mutation through src/shared.ts; 6 dependents make it structurally central; no nearby test stabilizer.");
  assert.deepEqual(
    queue.map((item) => [item.rank, item.path, item.traceLabel, item.health, item.action]),
    [
      [1, "src/shared.ts", "D1", "weak tests", "Find or add test coverage"],
      [2, "src/mutation.ts", "origin", "changed", "Review mutation diff first"],
    ],
  );
});

test("chooses concise ranked-review reasons with deterministic precedence", () => {
  assert.equal(reviewRankReason(proteinNode("package-lock.json", "changed", "dependency/lockfile")), "control surface");
  assert.equal(reviewRankReason({ ...proteinNode("src/a.ts", "impacted"), coverage: { status: "missing", relatedTests: [] }, dependentCount: 8 }, { status: "connected", edges: [{}] }), "weak tests");
  assert.equal(reviewRankReason({ ...proteinNode("src/shared.ts", "impacted"), dependentCount: 8 }), "fanout");
  assert.equal(reviewRankReason(proteinNode("src/mutation.ts", "changed")), "mutation");
  assert.equal(reviewRankReason(proteinNode("src/feature.ts", "impacted"), { status: "connected", edges: [{}, {}] }), "propagation D2");
  assert.equal(reviewRankReason(proteinNode("src/affected.ts", "impacted")), "affected");
  assert.equal(reviewRankReason(proteinNode("docs/readme.md", "unchanged", "docs")), "structural");
});

test("explains why a cell is structurally relevant to review", () => {
  const data = {
    nodes: [
      proteinNode("src/mutation.ts", "changed"),
      { ...proteinNode("src/shared.ts", "impacted"), dependentCount: 2, coverage: { status: "nearby", relatedTests: ["src/shared.test.ts"] } },
      proteinNode("src/feature.ts", "impacted"),
    ],
    edges: [
      { source: "src/shared.ts", target: "src/mutation.ts", kind: "import", inferred: false },
      { source: "src/feature.ts", target: "src/shared.ts", kind: "import", inferred: false },
    ],
  };
  const trace = traceMutationPath("src/feature.ts", data);

  assert.equal(
    buildStructuralReviewReason(data.nodes[2], trace, data),
    "2-step dependency path from mutation through src/shared.ts -> src/feature.ts; 1 import defines its local coupling.",
  );
  assert.equal(
    buildStructuralReviewReason({ ...proteinNode("package-lock.json", "changed", "dependency/lockfile"), changedLines: 20, added: 12, deleted: 8 }, null, data),
    "mutation starts here with +12/-8; control surface can alter behavior outside its folder.",
  );
});

test("builds deterministic review focus from spread and risk signals", () => {
  const data = {
    summary: { repoFiles: 12 },
    nodes: [
      proteinNode("src/mutation.ts", "changed"),
      proteinNode("package-lock.json", "changed", "dependency/lockfile"),
      { ...proteinNode("src/shared.ts", "impacted"), dependentCount: 8, coverage: { status: "missing", relatedTests: [] } },
      proteinNode("api/route.ts", "impacted"),
    ],
    edges: [{ source: "src/shared.ts", target: "src/mutation.ts", kind: "import", inferred: false }],
    reviewPriority: ["package-lock.json", "src/shared.ts"],
  };

  const focus = buildReviewFocus(data);

  assert.equal(focus.spread, "Regional");
  assert.equal(focus.primary.label, "Control surface");
  assert.equal(focus.counts.control, 1);
  assert.equal(focus.counts.weakTests, 1);
  assert.equal(focus.counts.highFanout, 1);
  assert.equal(focus.guidance.label, "Control review");
  assert.match(focus.guidance.detail, /blast radius/);
  assert.deepEqual(focus.samples, {
    control: "package-lock.json",
    weakTests: "src/shared.ts",
    highFanout: "src/shared.ts",
    scope: "src/shared.ts",
  });
  assert.deepEqual(
    focus.domainSlices.map((slice) => [slice.domain, slice.changed, slice.impacted, slice.signal, slice.samplePath]),
    [
      ["src", 1, 1, "weak tests", "src/shared.ts"],
      ["package-lock.json", 1, 0, "control", "package-lock.json"],
      ["api", 0, 1, "affected", "api/route.ts"],
    ],
  );
  assert.match(focus.spreadDetail, /2 mutations -> 2 affected across 3 domains/);
});

test("summarizes blast radius as deterministic local, regional, and systemic signals", () => {
  const local = buildBlastRadiusSignal({
    summary: { repoFiles: 10 },
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("src/b.ts", "unchanged"),
      proteinNode("api/a.ts", "unchanged"),
    ],
  });
  const regional = buildBlastRadiusSignal({
    summary: { repoFiles: 20 },
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("src/b.ts", "impacted"),
      proteinNode("api/a.ts", "impacted"),
      proteinNode("docs/readme.md", "unchanged", "docs"),
    ],
  });
  const systemic = buildBlastRadiusSignal({
    summary: { repoFiles: 20 },
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("src/b.ts", "impacted"),
      proteinNode("src/c.ts", "impacted"),
      proteinNode("api/a.ts", "impacted"),
      proteinNode("worker/a.ts", "impacted"),
      proteinNode("docs/readme.md", "unchanged", "docs"),
    ],
  });

  assert.deepEqual([local.spread, local.label, local.score, local.detail], ["local", "Local pocket", 22, "1 active cell across 1/2 domains."]);
  assert.deepEqual([regional.spread, regional.label, regional.score, regional.activeDomains, regional.totalDomains], ["regional", "Regional spread", 40, 2, 3]);
  assert.deepEqual([systemic.spread, systemic.label, systemic.score, systemic.affectedPerMutation], ["systemic", "Systemic dye", 57, 4]);
});

test("tracks affected-domain sampling coverage from review state", () => {
  const slices = [
    { domain: "src", samplePath: "src/a.ts" },
    { domain: "api", samplePath: "api/route.ts" },
    { domain: "docs", samplePath: null },
  ];

  assert.deepEqual(buildDomainReviewCoverage(slices, new Set(), new Set()), {
    status: "pending",
    label: "Sample domains",
    detail: "0/2 domain samples checked. Next src.",
    sampled: 0,
    total: 2,
    flagged: 0,
    sampledDomains: [],
    flaggedDomains: [],
    remainingDomains: ["api", "src"],
    nextDomain: "src",
    nextSamplePath: "src/a.ts",
  });
  assert.deepEqual(buildDomainReviewCoverage(slices, new Set(["src/a.ts"]), new Set()), {
    status: "pending",
    label: "Sample domains",
    detail: "1/2 domain samples checked. Next api.",
    sampled: 1,
    total: 2,
    flagged: 0,
    sampledDomains: ["src"],
    flaggedDomains: [],
    remainingDomains: ["api"],
    nextDomain: "api",
    nextSamplePath: "api/route.ts",
  });
  assert.deepEqual(buildDomainReviewCoverage(slices, new Set(["src/a.ts", "api/route.ts"]), new Set(["api/route.ts"])), {
    status: "blocked",
    label: "Domain concern",
    detail: "1 sampled domain needs follow-up.",
    sampled: 2,
    total: 2,
    flagged: 1,
    sampledDomains: ["api", "src"],
    flaggedDomains: ["api"],
    remainingDomains: [],
    nextDomain: null,
    nextSamplePath: null,
  });
  assert.equal(buildDomainReviewCoverage([{ domain: "docs", samplePath: null }]).status, "empty");
});

test("uses the highest-priority ranked file as each domain sample", () => {
  const focus = buildReviewFocus({
    nodes: [
      proteinNode("src/a.ts", "impacted"),
      proteinNode("src/z.ts", "impacted"),
      proteinNode("api/b.ts", "impacted"),
    ],
    reviewPriority: ["src/z.ts", "api/b.ts", "src/a.ts"],
  });

  assert.deepEqual(
    focus.domainSlices.map((slice) => [slice.domain, slice.samplePath]),
    [
      ["src", "src/z.ts"],
      ["api", "api/b.ts"],
    ],
  );
});

test("falls back to active affected files for unsorted domain samples", () => {
  const focus = buildReviewFocus({
    nodes: [
      proteinNode("src/root.ts", "changed"),
      proteinNode("api/z.ts", "impacted"),
      proteinNode("api/a.ts", "impacted"),
      proteinNode("docs/readme.md", "impacted", "docs"),
    ],
    reviewPriority: ["src/root.ts"],
  });

  assert.deepEqual(
    focus.domainSlices.map((slice) => [slice.domain, slice.samplePath]),
    [
      ["src", "src/root.ts"],
      ["api", "api/a.ts"],
      ["docs", "docs/readme.md"],
    ],
  );
  assert.deepEqual(buildDomainReviewCoverage(focus.domainSlices, new Set(["src/root.ts"]), new Set()).remainingDomains, ["api", "docs"]);
});

test("builds deterministic scope guidance for local, regional, and systemic review", () => {
  const local = buildReviewFocus({
    summary: { repoFiles: 20 },
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("src/b.ts", "unchanged"),
    ],
    edges: [],
    reviewPriority: ["src/a.ts"],
  });
  const regional = buildReviewFocus({
    summary: { repoFiles: 20 },
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("src/b.ts", "impacted"),
    ],
    edges: [{ source: "src/b.ts", target: "src/a.ts", kind: "import", inferred: false }],
    reviewPriority: ["src/b.ts"],
  });
  const systemic = buildReviewFocus({
    summary: { repoFiles: 20 },
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("api/b.ts", "impacted"),
      proteinNode("ui/c.ts", "impacted"),
      proteinNode("cli/d.ts", "impacted"),
      proteinNode("worker/e.ts", "impacted"),
    ],
    edges: [],
    reviewPriority: ["api/b.ts"],
  });

  assert.deepEqual([local.spread, local.guidance.label], ["Local", "Local review"]);
  assert.deepEqual([regional.spread, regional.guidance.label], ["Regional", "Regional review"]);
  assert.deepEqual([systemic.spread, systemic.guidance.label], ["Systemic", "Systemic review"]);
  assert.deepEqual(systemic.domainSlices.map((slice) => slice.domain), ["src", "api", "cli", "ui", "worker"]);
  assert.match(systemic.guidance.detail, /Sample each affected domain/);
});

test("summarizes session review progress deterministically", () => {
  const queue = [
    { path: "src/a.ts" },
    { path: "src/b.ts" },
    { path: "src/c.ts" },
  ];

  assert.deepEqual(buildReviewProgress(queue, new Set(["src/b.ts"]), new Set(["src/c.ts"])), {
    inspected: 1,
    attention: 1,
    resolved: 0,
    remaining: 2,
    total: 3,
    label: "1/3 inspected · 1 flagged",
    nextPath: "src/a.ts",
  });
  assert.equal(buildReviewProgress(queue, new Set(["src/b.ts"])).label, "1/3 inspected");
  assert.equal(buildReviewProgress(queue, new Set(["src/a.ts", "src/b.ts"]), new Set(), null, new Set(["src/a.ts"])).label, "2/3 inspected · 1 resolved");
  assert.equal(buildReviewProgress(queue, new Set(["src/a.ts", "src/b.ts", "src/c.ts"])).nextPath, null);
  assert.equal(buildReviewProgress(queue, new Set(), new Set(["src/off-queue.ts"]), new Set(["src/a.ts", "src/off-queue.ts"])).label, "0/3 inspected · 1 flagged");
  assert.equal(hasReviewSession({ inspected: 0, attention: 0, resolved: 0 }), false);
  assert.equal(hasReviewSession({ inspected: 0, attention: 0, resolved: 1 }), true);
});

test("builds deterministic review gates from progress and focus signals", () => {
  const progress = { total: 3, remaining: 1, attention: 1 };
  const focus = {
    spread: "Systemic",
    counts: { control: 1, weakTests: 2, highFanout: 1 },
    samples: { control: "package-lock.json", weakTests: "src/a.ts", highFanout: "src/shared.ts", scope: "api/route.ts" },
  };

  assert.deepEqual(
    buildReviewGates(progress, focus, { flaggedPath: "src/flagged.ts", nextPath: "src/next.ts" }).map((gate) => [gate.id, gate.status, gate.samplePath]),
    [
      ["queue", "open", "src/next.ts"],
      ["attention", "blocked", "src/flagged.ts"],
      ["control", "guarded", "package-lock.json"],
      ["tests", "guarded", "src/a.ts"],
      ["scope", "guarded", "api/route.ts"],
      ["fanout", "guarded", "src/shared.ts"],
    ],
  );
  assert.equal(buildReviewGates({ total: 2, remaining: 0, attention: 1 }, { spread: "Local", counts: {} })[1].detail, "1 flagged concern needs follow-up.");
  assert.equal(buildReviewGates({ total: 2, remaining: 0, attention: 2 }, { spread: "Local", counts: {} })[1].detail, "2 flagged concerns need follow-up.");
  assert.deepEqual(
    buildReviewGates({ total: 2, remaining: 0, attention: 0 }, { spread: "Local", counts: {} }).map((gate) => [gate.id, gate.status]),
    [
      ["queue", "clear"],
      ["attention", "clear"],
      ["scope", "clear"],
    ],
  );
  assert.equal(buildReviewGates({ total: 0 }, { spread: "Local", counts: {} })[0].status, "blocked");
});

test("builds a deterministic review route through mutation, propagation, stabilizers, and decision", () => {
  const data = {
    nodes: [
      proteinNode("src/mutation.ts", "changed"),
      { ...proteinNode("src/shared.ts", "impacted"), dependentCount: 8, coverage: { status: "missing", relatedTests: [] } },
      proteinNode("src/feature.ts", "impacted"),
    ],
    edges: [
      { source: "src/shared.ts", target: "src/mutation.ts", kind: "import", inferred: false },
      { source: "src/feature.ts", target: "src/shared.ts", kind: "import", inferred: false },
    ],
    reviewPriority: ["src/mutation.ts", "src/shared.ts", "src/feature.ts"],
  };
  const queue = buildReviewQueue(data);
  const focus = buildReviewFocus(data, queue);
  const progress = buildReviewProgress(queue, new Set(["src/mutation.ts"]), new Set(["src/shared.ts"]));

  assert.deepEqual(
    buildReviewRoute({ data, queue, focus, progress, attentionList: [queue[1]], inspectedPaths: new Set(["src/mutation.ts"]) }).map((step) => [step.id, step.status, step.samplePath, step.checked, step.total]),
    [
      ["mutation", "done", "src/mutation.ts", 1, 1],
      ["propagation", "active", "src/shared.ts", 0, 2],
      ["stabilizers", "guarded", "src/shared.ts", 0, 1],
      ["decision", "blocked", "src/shared.ts", 1, 3],
    ],
  );
});

test("builds attention list in review-rank order", () => {
  const queue = [
    { path: "src/c.ts", rank: 3 },
    { path: "src/a.ts", rank: 1 },
    { path: "src/b.ts", rank: 2 },
  ];

  assert.deepEqual(
    buildAttentionList(queue, new Set(["src/c.ts", "src/a.ts"])).map((item) => item.path),
    ["src/a.ts", "src/c.ts"],
  );
});

test("keeps flagged non-queue cells in the attention list", () => {
  const data = {
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("src/manual.ts", "unchanged"),
    ],
    edges: [],
  };
  const queue = [{ path: "src/a.ts", rank: 1, node: data.nodes[0], trace: { status: "origin" }, action: "Review mutation diff first" }];

  const attention = buildAttentionList(queue, new Set(["src/manual.ts", "src/a.ts"]), data);

  assert.deepEqual(attention.map((item) => [item.path, Boolean(item.outsideQueue)]), [
    ["src/a.ts", false],
    ["src/manual.ts", true],
  ]);
  assert.equal(attention[1].action, "Scan structural context");
});

test("keeps resolved manual flags inspectable after attention is cleared", () => {
  const data = {
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("src/manual.ts", "unchanged"),
    ],
    edges: [],
  };
  const queue = [{ path: "src/a.ts", rank: 1, node: data.nodes[0], trace: { status: "origin" }, action: "Review mutation diff first" }];

  const resolved = buildResolvedList(queue, new Set(["src/manual.ts", "src/a.ts", "src/open.ts"]), new Set(["src/open.ts"]), data);
  const progress = buildReviewProgress(queue, new Set(["src/a.ts"]), new Set(["src/open.ts"]), new Set(data.nodes.map((node) => node.path)), new Set(["src/manual.ts", "src/a.ts", "src/open.ts"]));

  assert.deepEqual(resolved.map((item) => [item.path, Boolean(item.outsideQueue)]), [
    ["src/a.ts", false],
    ["src/manual.ts", true],
  ]);
  assert.equal(resolved[1].rankReason, "manual flag");
  assert.equal(progress.resolved, 2);
});

test("builds GitHub source links for selected cells", () => {
  const data = {
    meta: { sourceUrl: "https://github.com/example/repo/commit/abc1234" },
  };

  assert.equal(githubFileUrl(data, "src/a file.ts"), "https://github.com/example/repo/blob/abc1234/src/a%20file.ts");
  assert.deepEqual(githubFileLinks(data, ["src/b.test.ts", "src/a.test.ts", "src/b.test.ts"]), [
    { path: "src/a.test.ts", url: "https://github.com/example/repo/blob/abc1234/src/a.test.ts" },
    { path: "src/b.test.ts", url: "https://github.com/example/repo/blob/abc1234/src/b.test.ts" },
  ]);
  assert.equal(githubFileUrl({ meta: { sourceUrl: "https://example.com/not-a-commit" } }, "src/a.ts"), null);
  assert.equal(githubFileUrl(data, ""), null);
});

test("builds deterministic selected-cell review checklist", () => {
  const checks = reviewChecklist(
    { ...proteinNode("src/shared.ts", "changed"), added: 8, deleted: 2, changedLines: 10, dependentCount: 7, coverage: { status: "missing", relatedTests: [] } },
    { status: "connected", edges: [{}, {}] },
  );

  assert.deepEqual(checks, [
    "Read the diff size: +8 / -2.",
    "Find the missing test surface before approving.",
    "Sample callers: 7 dependents make this shared tissue.",
    "Follow the 2-step dependency path back to the mutation.",
  ]);
});

test("builds deterministic review badges for queue scanning", () => {
  assert.deepEqual(
    reviewBadges(
      { ...proteinNode("src/shared.ts", "impacted"), dependentCount: 8, coverage: { status: "nearby", relatedTests: ["src/shared.test.ts"] } },
      { status: "connected", edges: [{}, {}] },
    ),
    ["affected", "tested", "fanout", "D2"],
  );
  assert.deepEqual(reviewBadges(proteinNode("package-lock.json", "changed", "dependency/lockfile")), ["mutation", "control"]);
});

test("filters review queue by session state", () => {
  const queue = [
    { path: "src/a.ts" },
    { path: "src/b.ts" },
    { path: "src/c.ts" },
  ];

  assert.deepEqual(filterReviewQueue(queue, new Set(["src/a.ts"]), new Set(["src/c.ts"]), "remaining").map((item) => item.path), ["src/b.ts", "src/c.ts"]);
  assert.deepEqual(filterReviewQueue(queue, new Set(["src/a.ts"]), new Set(["src/c.ts"]), "flagged").map((item) => item.path), ["src/c.ts"]);
  assert.equal(filterReviewQueue(queue, new Set(), new Set(), "all").length, 3);
});

test("filters review items by ranked concern group", () => {
  const queue = [
    { path: "src/a.ts", rankReason: "weak tests" },
    { path: "src/b.ts", rankReason: "propagation D2" },
    { path: "src/c.ts", rankReason: "propagation D1" },
    { path: "src/d.ts", rankReason: "mutation" },
  ];

  assert.equal(rankReasonGroup("propagation D3"), "propagation");
  assert.equal(rankReasonGroup("control surface"), "control");
  assert.deepEqual(filterReviewItemsByRankReason(queue, "propagation").map((item) => item.path), ["src/b.ts", "src/c.ts"]);
  assert.deepEqual(filterReviewItemsByRankReason(queue, "weak tests").map((item) => item.path), ["src/a.ts"]);
  assert.equal(filterReviewItemsByRankReason(queue, "all").length, 4);
});

test("completes remaining review queue without dropping existing reviewed paths", () => {
  const queue = [
    { path: "src/a.ts" },
    { path: "src/b.ts" },
  ];

  assert.deepEqual([...completeReviewQueue(queue, new Set(["src/already.ts"]))].sort(), ["src/a.ts", "src/already.ts", "src/b.ts"]);
});

test("completes visible review items without depending on the full queue", () => {
  const visible = [
    { path: "src/a.ts" },
    { path: "src/manual.ts", outsideQueue: true },
  ];

  assert.deepEqual([...completeReviewItems(visible, new Set(["src/already.ts"]))].sort(), ["src/a.ts", "src/already.ts", "src/manual.ts"]);
  assert.deepEqual([...completeReviewItems(null, new Set(["src/already.ts"]))], ["src/already.ts"]);
});

test("builds context-aware primary review completion actions", () => {
  const queue = [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/c.ts" }];
  const visible = [{ path: "src/a.ts" }, { path: "src/c.ts" }];
  const unfiltered = buildReviewCompletionAction({ queue, visibleItems: visible, domainSlices: [{ domain: "api", samplePath: "api/route.ts" }, { domain: "src", samplePath: "src/b.ts" }], inspectedPaths: new Set(["src/a.ts"]) });
  const filtered = buildReviewCompletionAction({ reviewFilter: "remaining", queue, visibleItems: visible, inspectedPaths: new Set(["src/a.ts"]) });
  const flagged = buildReviewCompletionAction({ reviewFilter: "flagged", queue, visibleItems: visible, inspectedPaths: new Set() });

  assert.deepEqual([unfiltered.label, unfiltered.feedback, unfiltered.disabled], ["Mark remaining reviewed", "Review pass saved", false]);
  assert.deepEqual(unfiltered.items.map((item) => item.path), ["src/b.ts", "src/c.ts", "api/route.ts"]);
  assert.deepEqual([filtered.label, filtered.feedback, filtered.disabled], ["Mark visible reviewed", "Marked 1 visible cell reviewed", false]);
  assert.deepEqual(filtered.items.map((item) => item.path), ["src/c.ts"]);
  assert.deepEqual([flagged.label, flagged.feedback, flagged.disabled, flagged.count], ["Resolve flags manually", "Open flags need direct follow-up", true, 0]);
  assert.deepEqual(flagged.items, []);
  assert.equal(buildReviewCompletionAction({ reviewFilter: "remaining", visibleItems: [], queue }).disabled, true);
});

test("classifies deterministic review outcomes", () => {
  assert.equal(buildReviewOutcome({ total: 0 }).status, "empty");
  assert.equal(buildReviewOutcome({ total: 3, remaining: 2, attention: 0 }).status, "pending");
  assert.equal(buildReviewOutcome({ total: 3, remaining: 0, attention: 1 }).status, "flagged");
  assert.equal(buildReviewOutcome({ total: 3, remaining: 0, attention: 1 }).detail, "1 flagged file needs follow-up.");
  assert.equal(buildReviewOutcome({ total: 3, remaining: 0, attention: 2 }).detail, "2 flagged files need follow-up.");
  assert.equal(buildReviewOutcome({ total: 3, remaining: 0, attention: 0 }).status, "clear");
});

test("classifies review confidence from completion and risk signals", () => {
  assert.equal(buildReviewConfidence({ total: 0 }).level, "unknown");
  assert.equal(buildReviewConfidence({ total: 3, remaining: 1, attention: 0 }).level, "pending");
  assert.equal(buildReviewConfidence({ total: 3, remaining: 0, attention: 1 }).level, "blocked");
  assert.equal(buildReviewConfidence({ total: 3, remaining: 0, attention: 0 }, { counts: { weakTests: 1 } }).level, "guarded");
  assert.equal(buildReviewConfidence({ total: 3, remaining: 0, attention: 0 }, { spread: "Systemic", counts: {} }).level, "medium");
  assert.equal(buildReviewConfidence({ total: 3, remaining: 0, attention: 0 }, { spread: "Local", counts: {} }).level, "high");
});

test("builds deterministic review decision states for approval readiness", () => {
  const flagged = { path: "src/flagged.ts", action: "Find or add test coverage" };
  const nextItem = { path: "src/next.ts", action: "Follow dependency path" };

  assert.deepEqual(buildReviewDecision({ progress: { total: 0 } }).status, "empty");
  assert.deepEqual(
    buildReviewDecision({ progress: { total: 3, remaining: 0, attention: 1 }, attentionList: [flagged] }),
    {
      status: "blocked",
      label: "Do not approve yet",
      detail: "1 flagged concern still open.",
      nextAction: "Find or add test coverage: src/flagged.ts",
      samplePath: "src/flagged.ts",
    },
  );
  assert.equal(buildReviewDecision({ progress: { total: 3, remaining: 1, attention: 0, nextPath: "src/next.ts" }, nextItem }).status, "pending");
  assert.equal(buildReviewDecision({ progress: { total: 3, remaining: 0, attention: 0 }, focus: { counts: { weakTests: 1 }, samples: { weakTests: "src/test.ts" } } }).status, "guarded");
  assert.equal(buildReviewDecision({ progress: { total: 3, remaining: 0, attention: 0 }, focus: { spread: "Systemic", counts: {}, samples: { scope: "api/route.ts" } } }).status, "sampled");
  assert.equal(buildReviewDecision({ progress: { total: 3, remaining: 0, attention: 0 }, focus: { spread: "Local", counts: {} } }).status, "ready");
});

test("builds deterministic next review steps from flags, queue, gates, and ready state", () => {
  const flagged = {
    path: "src/flagged.ts",
    action: "Find or add test coverage",
    rankReason: "weak tests",
    traceLabel: "D2",
    health: "fragile",
    badges: ["test gap"],
    checklist: ["Find stabilizer", "Check caller"],
    structuralReason: "weak tests near a changed cell",
  };
  const nextItem = {
    path: "src/next.ts",
    action: "Confirm propagated behavior",
    rankReason: "propagation D1",
    trace: { label: "D1" },
    health: "changed",
  };

  const blocked = buildReviewNextStep({ attentionList: [flagged], nextItem });
  const queued = buildReviewNextStep({ nextItem });
  const guarded = buildReviewNextStep({ gates: [{ label: "Systemic spread sampled", status: "guarded", detail: "Sample affected domains before approval.", samplePath: "api/route.ts" }] });
  const sampled = buildReviewNextStep({
    decision: { status: "sampled", label: "Approve after sampled scope", detail: "Systemic impact was sampled.", samplePath: "api/route.ts", nextAction: "Mention sampled domains." },
    gates: [{ id: "scope", label: "Systemic spread sampled", status: "guarded", detail: "Sample affected domains before approval.", samplePath: "api/route.ts" }],
    domainCoverage: { status: "clear", detail: "2/2 domain samples checked." },
  });
  const ready = buildReviewNextStep({ decision: { status: "ready", detail: "Ranked review completed." } });

  assert.deepEqual([blocked.status, blocked.label, blocked.path, blocked.action], ["blocked", "Resolve open flag", "src/flagged.ts", "Find or add test coverage"]);
  assert.deepEqual(blocked.reasons, ["weak tests", "D2", "fragile", "test gap"]);
  assert.deepEqual(blocked.checklist, ["Find stabilizer", "Check caller"]);
  assert.deepEqual([queued.status, queued.label, queued.path, queued.detail], ["active", "Inspect next residue", "src/next.ts", "D1"]);
  assert.deepEqual([guarded.status, guarded.label, guarded.path, guarded.action], ["guarded", "Systemic spread sampled", "api/route.ts", "Sample guarded review signal"]);
  assert.deepEqual([sampled.status, sampled.label, sampled.path, sampled.action], ["sampled", "Approve after sampled scope", "api/route.ts", "Mention sampled domains."]);
  assert.deepEqual([ready.status, ready.label, ready.disabled, ready.path], ["ready", "Ready for handoff", true, null]);
});

test("builds deterministic approval readouts from gates and domain coverage", () => {
  const pending = buildApprovalReadout({
    decision: { status: "pending", samplePath: "src/next.ts", detail: "Review incomplete." },
    confidence: { detail: "1 review point still unchecked." },
    domainCoverage: { status: "pending", label: "Sample domains", detail: "0/2 domain samples checked. Next src.", nextSamplePath: "src/a.ts" },
    gates: [
      { label: "Ranked queue inspected", status: "open", detail: "1 review point still unchecked.", samplePath: "src/next.ts" },
      { label: "Systemic spread sampled", status: "guarded", detail: "Sample affected domains before approval.", samplePath: "api/route.ts" },
    ],
  });
  const hardBlocked = buildApprovalReadout({
    decision: { status: "blocked", samplePath: "src/flagged.ts", detail: "1 flagged concern still open." },
    confidence: { detail: "1 flagged concern must be resolved." },
    gates: [
      { label: "Ranked queue inspected", status: "open", detail: "6 review points still unchecked.", samplePath: "src/next.ts" },
      { label: "No open flags", status: "blocked", detail: "1 flagged concern needs follow-up.", samplePath: "src/flagged.ts" },
    ],
  });
  const guarded = buildApprovalReadout({
    decision: { status: "sampled", samplePath: "api/route.ts" },
    confidence: { detail: "Shared impact was inspected." },
    domainCoverage: { status: "pending", label: "Sample domains", detail: "1/2 domain samples checked. Next api.", nextSamplePath: "api/route.ts" },
    gates: [{ label: "No open flags", status: "clear", detail: "No files are marked needs attention." }],
  });
  const ready = buildApprovalReadout({
    decision: { status: "ready", detail: "Ranked review completed." },
    confidence: { detail: "Local reviewed change with no open flags." },
    domainCoverage: { status: "clear", label: "Domains sampled", detail: "2/2 domain samples checked." },
    gates: [{ label: "No open flags", status: "clear", detail: "No files are marked needs attention." }],
  });
  const sampled = buildApprovalReadout({
    decision: { status: "sampled", samplePath: "api/route.ts", detail: "Shared impact was inspected." },
    confidence: { detail: "Shared impact was inspected." },
    domainCoverage: { status: "clear", label: "Domains sampled", detail: "2/2 domain samples checked." },
    gates: [
      { label: "No open flags", status: "clear", detail: "No files are marked needs attention." },
      { id: "scope", label: "Systemic spread sampled", status: "guarded", detail: "Sample affected domains before approval.", samplePath: "api/route.ts" },
    ],
  });

  assert.deepEqual([pending.status, pending.label, pending.detail, pending.nextAction, pending.targetPath, pending.action], ["pending", "Approval pending", "1 review point still unchecked.", "src/next.ts", "src/next.ts", "Inspect Ranked queue inspected"]);
  assert.deepEqual(pending.pending.map((item) => item.label), ["Ranked queue inspected", "Sample domains"]);
  assert.deepEqual(pending.guarded.map((item) => item.label), ["Systemic spread sampled"]);
  assert.deepEqual([hardBlocked.detail, hardBlocked.nextAction], ["1 flagged concern needs follow-up.", "src/flagged.ts"]);
  assert.deepEqual(hardBlocked.blockers.map((item) => item.label), ["No open flags"]);
  assert.deepEqual(hardBlocked.pending.map((item) => item.label), ["Ranked queue inspected"]);
  assert.deepEqual([guarded.status, guarded.label, guarded.detail, guarded.nextAction, guarded.targetPath, guarded.action], ["pending", "Approval pending", "1/2 domain samples checked. Next api.", "api/route.ts", "api/route.ts", "Inspect Sample domains"]);
  assert.deepEqual([ready.status, ready.label, ready.detail, ready.nextAction, ready.targetPath, ready.action], ["ready", "Approval ready", "Local reviewed change with no open flags.", null, null, "Finish review"]);
  assert.deepEqual([sampled.status, sampled.label, sampled.detail, sampled.nextAction, sampled.targetPath, sampled.action], ["sampled", "Approval sampled", "Shared impact was inspected.", "api/route.ts", "api/route.ts", "Inspect approval target"]);
  assert.deepEqual(sampled.guarded, []);
  assert.deepEqual(sampled.clear.map((item) => item.label), ["No open flags", "Systemic spread sampled", "Domains sampled"]);
});

test("builds a deterministic review proof signal from route, gates, and approval", () => {
  const route = [
    { label: "Mutation", status: "done", checked: 1, total: 1, samplePath: "src/a.ts" },
    { label: "Propagation", status: "active", checked: 1, total: 3, samplePath: "src/b.ts" },
    { label: "Stabilizers", status: "queued", checked: 0, total: 0 },
    { label: "Decision", status: "queued", checked: 1, total: 4 },
  ];
  const pending = buildReviewProof({
    route,
    gates: [{ label: "No open flags", status: "clear", detail: "No files are marked needs attention." }],
    domainCoverage: { status: "pending", detail: "1/2 domain samples checked. Next api.", nextSamplePath: "api/route.ts" },
    approvalReadout: { status: "pending", detail: "Review incomplete.", targetPath: "src/b.ts" },
  });
  const blocked = buildReviewProof({
    route: [{ label: "Decision", status: "blocked", checked: 1, total: 2, samplePath: "src/flagged.ts" }],
    gates: [{ label: "No open flags", status: "blocked", detail: "1 flagged concern needs follow-up.", samplePath: "src/flagged.ts" }],
    approvalReadout: { status: "blocked", detail: "1 flagged concern needs follow-up.", targetPath: "src/flagged.ts" },
  });
  const openQueue = buildReviewProof({
    route: [
      { label: "Mutation", status: "done", checked: 1, total: 1 },
      { label: "Decision", status: "queued", checked: 1, total: 4 },
    ],
    gates: [{ label: "Ranked queue inspected", status: "open", detail: "3 review points still unchecked.", samplePath: "src/next.ts" }],
    approvalReadout: { status: "blocked", detail: "3 review points still unchecked.", targetPath: "src/next.ts" },
  });
  const guarded = buildReviewProof({
    route: [{ label: "Stabilizers", status: "guarded", checked: 0, total: 1, samplePath: "src/test.ts" }],
    gates: [{ label: "Test stabilizers identified", status: "guarded", detail: "Weak nearby test signal.", samplePath: "src/test.ts" }],
    approvalReadout: { status: "guarded", detail: "Weak nearby test signal.", targetPath: "src/test.ts" },
  });
  const sampled = buildReviewProof({
    route: [
      { label: "Mutation", status: "done", checked: 1, total: 1 },
      { label: "Propagation", status: "done", checked: 3, total: 3 },
    ],
    gates: [{ id: "scope", label: "Systemic spread sampled", status: "guarded", detail: "Sample affected domains before approval.", samplePath: "api/route.ts" }],
    domainCoverage: { status: "clear", detail: "2/2 domain samples checked." },
    approvalReadout: { status: "sampled", targetPath: "api/route.ts" },
  });
  const clear = buildReviewProof({
    route: [
      { label: "Mutation", status: "done", checked: 1, total: 1 },
      { label: "Propagation", status: "queued", checked: 0, total: 0 },
      { label: "Decision", status: "done", checked: 1, total: 1 },
    ],
    gates: [{ label: "No open flags", status: "clear", detail: "No files are marked needs attention." }],
    approvalReadout: { status: "ready" },
  });

  assert.deepEqual([pending.status, pending.label, pending.detail, pending.covered, pending.total, pending.targetPath], ["pending", "Proof incomplete", "Propagation still needs evidence (1/3).", 2, 4, "src/b.ts"]);
  assert.deepEqual([openQueue.status, openQueue.label, openQueue.detail, openQueue.covered, openQueue.total, openQueue.targetPath], ["pending", "Proof incomplete", "3 review points still unchecked.", 1, 2, "src/next.ts"]);
  assert.deepEqual([blocked.status, blocked.label, blocked.detail, blocked.targetPath], ["blocked", "Proof blocked", "1 flagged concern needs follow-up.", "src/flagged.ts"]);
  assert.deepEqual([guarded.status, guarded.label, guarded.detail, guarded.targetPath], ["guarded", "Proof guarded", "Weak nearby test signal.", "src/test.ts"]);
  assert.deepEqual([sampled.status, sampled.label, sampled.detail, sampled.covered, sampled.total, sampled.targetPath], ["sampled", "Proof sampled", "Systemic or shared scope was sampled; mention scope in handoff.", 2, 2, "api/route.ts"]);
  assert.deepEqual([clear.status, clear.label, clear.detail, clear.covered, clear.total, clear.targetPath], ["clear", "Proof clear", "Applicable review phases have evidence with no open flags.", 3, 3, null]);
});

test("builds a deterministic review verdict from scope, proof, and approval state", () => {
  const pending = buildReviewVerdict({
    focus: { spread: "Systemic", counts: { domains: 3 } },
    blastRadius: { activeDomains: 3, totalDomains: 7 },
    progress: { remaining: 2, nextPath: "src/next.ts" },
    approvalReadout: { status: "blocked", detail: "2 review points still unchecked.", targetPath: "src/next.ts", action: "Inspect Ranked queue inspected" },
    proof: { status: "pending", detail: "2 review points still unchecked.", targetPath: "src/next.ts" },
    domainCoverage: { status: "pending", detail: "1/3 domain samples checked. Next api.", nextSamplePath: "api/route.ts" },
  });
  const guarded = buildReviewVerdict({
    focus: { spread: "Regional", counts: { domains: 2 } },
    blastRadius: { activeDomains: 2, totalDomains: 4 },
    progress: { remaining: 0 },
    approvalReadout: { status: "guarded", detail: "Weak nearby test signal.", targetPath: "src/test.ts", action: "Inspect Test stabilizers identified" },
    proof: { status: "guarded", detail: "Weak nearby test signal.", targetPath: "src/test.ts" },
  });
  const blocked = buildReviewVerdict({
    focus: { spread: "Regional", counts: { domains: 2 } },
    blastRadius: { activeDomains: 2, totalDomains: 4 },
    progress: { remaining: 0 },
    approvalReadout: { status: "blocked", detail: "1 flagged concern needs follow-up.", targetPath: "src/flagged.ts", action: "Inspect No open flags" },
    proof: { status: "blocked", detail: "1 flagged concern needs follow-up.", targetPath: "src/flagged.ts" },
  });
  const clear = buildReviewVerdict({
    focus: { spread: "Local", counts: { domains: 1 } },
    blastRadius: { activeDomains: 1, totalDomains: 5 },
    progress: { remaining: 0 },
    approvalReadout: { status: "ready", detail: "Local reviewed change with no open flags." },
    proof: { status: "clear", detail: "Applicable review phases have evidence with no open flags." },
    domainCoverage: { status: "clear", detail: "1/1 domain sample checked." },
  });

  assert.deepEqual([pending.status, pending.label, pending.detail, pending.scopeDetail, pending.targetPath], ["pending", "Systemic review incomplete", "2 review points still unchecked.", "3/7 domains", "src/next.ts"]);
  assert.deepEqual([guarded.status, guarded.label, guarded.action, guarded.scopeDetail, guarded.targetPath], ["guarded", "Regional review guarded", "Inspect Test stabilizers identified", "2/4 domains", "src/test.ts"]);
  assert.deepEqual([blocked.status, blocked.label, blocked.action, blocked.scopeDetail, blocked.targetPath], ["blocked", "Regional review blocked", "Inspect No open flags", "2/4 domains", "src/flagged.ts"]);
  assert.deepEqual([clear.status, clear.label, clear.detail, clear.action, clear.targetPath], ["clear", "Local review clear", "Local reviewed change with no open flags.", "Ready for handoff", null]);
});

test("builds concise copyable approval readout notes", () => {
  assert.equal(
    buildApprovalReadoutNote({
      approvalReadout: {
        status: "blocked",
        label: "Approval blocked",
        detail: "1 flagged concern needs follow-up.",
        action: "Inspect No open flags",
        targetPath: "src/flagged.ts",
        nextAction: "src/flagged.ts",
        blockers: [{ label: "No open flags", detail: "1 flagged concern needs follow-up.", samplePath: "src/flagged.ts" }],
        guarded: [{ label: "Sample domains", detail: "1/2 domain samples checked. Next api.", samplePath: "api/route.ts" }],
      },
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
    }),
    [
      "Approval: Approval blocked",
      "Status: blocked",
      "Reason: 1 flagged concern needs follow-up.",
      "Next: Inspect No open flags",
      "Target: src/flagged.ts",
      "Approval blockers:",
      "- No open flags: 1 flagged concern needs follow-up. sample src/flagged.ts",
      "Approval guarded signals:",
      "- Sample domains: 1/2 domain samples checked. Next api. sample api/route.ts",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
  assert.equal(buildApprovalReadoutNote(), "Approval: unavailable.");
});

test("builds concise copyable review proof notes", () => {
  assert.equal(
    buildReviewProofNote({
      proof: {
        status: "pending",
        label: "Proof incomplete",
        detail: "Propagation still needs evidence (1/3).",
        covered: 2,
        total: 4,
        targetPath: "src/b.ts",
      },
      route: [
        { label: "Mutation", status: "done", checked: 1, total: 1, samplePath: "src/a.ts" },
        { label: "Propagation", status: "active", checked: 1, total: 3, samplePath: "src/b.ts" },
      ],
      gates: [
        { label: "Ranked queue inspected", status: "open", detail: "1 review point still unchecked.", samplePath: "src/b.ts" },
        { label: "No open flags", status: "clear", detail: "No files are marked needs attention." },
      ],
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
    }),
    [
      "Proof: Proof incomplete - Propagation still needs evidence (1/3). (2/4) Target: src/b.ts",
      "Status: pending",
      "Evidence: 2/4 route phases covered",
      "Target: src/b.ts",
      "Open proof signals:",
      "- Ranked queue inspected: open - 1 review point still unchecked. Target: src/b.ts",
      "Route evidence: Mutation done -> Propagation active",
      "- Mutation: done 1/1 Target: src/a.ts",
      "- Propagation: active 1/3 Target: src/b.ts",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
  assert.equal(buildReviewProofNote(), "Review proof: unavailable.");
});

test("builds concise copyable review verdict notes", () => {
  assert.equal(
    buildReviewVerdictNote({
      verdict: {
        status: "pending",
        label: "Systemic review incomplete",
        scopeDetail: "3/7 domains",
        detail: "2 review points still unchecked.",
        action: "Inspect Ranked queue inspected",
        targetPath: "src/next.ts",
      },
      approvalReadout: { label: "Approval blocked", detail: "2 review points still unchecked." },
      proof: { label: "Proof incomplete", detail: "2 review points still unchecked.", covered: 2, total: 4, targetPath: "src/next.ts" },
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
      targetUrl: "https://github.com/example/repo/blob/abc1234/src/next.ts",
    }),
    [
      "Review verdict: Systemic review incomplete",
      "Status: pending",
      "Scope: 3/7 domains",
      "Reason: 2 review points still unchecked.",
      "Next: Inspect Ranked queue inspected",
      "Target: src/next.ts",
      "Target source: https://github.com/example/repo/blob/abc1234/src/next.ts",
      "Approval: Approval blocked - 2 review points still unchecked.",
      "Proof: Proof incomplete - 2 review points still unchecked. (2/4) Target: src/next.ts",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
  assert.equal(buildReviewVerdictNote(), "Review verdict: unavailable.");
});

test("builds a mobile review compass from verdict first and next step fallback", () => {
  const verdictCompass = buildReviewCompass({
    verdict: {
      status: "pending",
      label: "Systemic review incomplete",
      detail: "2 review points still unchecked.",
      action: "Inspect Ranked queue inspected",
      scopeDetail: "3/7 domains",
      targetPath: "src/next.ts",
    },
    nextStep: { status: "active", label: "Inspect next residue", path: "src/other.ts", action: "Review mutation diff first", reasons: ["mutation"] },
    progress: { label: "2/7 inspected" },
  });
  const fallbackCompass = buildReviewCompass({
    verdict: { status: "clear", label: "Local review clear", detail: "Ready.", action: "Ready for handoff", scopeDetail: "1/7 domains" },
    nextStep: { status: "ready", label: "Ready for handoff", action: "Copy handoff", reasons: ["queue clear"] },
    progress: { label: "7/7 inspected" },
  });

  assert.deepEqual([verdictCompass.status, verdictCompass.label, verdictCompass.path, verdictCompass.meta, verdictCompass.reasons[0]], ["pending", "Systemic review incomplete", "src/next.ts", "2/7 inspected", "3/7 domains"]);
  assert.deepEqual([fallbackCompass.status, fallbackCompass.label, fallbackCompass.path, fallbackCompass.disabled, fallbackCompass.action], ["clear", "Local review clear", null, true, "Copy handoff"]);
});

test("builds concise copyable review decision notes", () => {
  assert.equal(
    buildReviewDecisionNote({
      decision: {
        status: "blocked",
        label: "Do not approve yet",
        detail: "1 flagged concern still open.",
        nextAction: "Find or add test coverage: src/flagged.ts",
        samplePath: "src/flagged.ts",
      },
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
      targetUrl: "https://github.com/example/repo/blob/abc1234/src/flagged.ts",
    }),
    [
      "Review decision: Do not approve yet",
      "Status: blocked",
      "Reason: 1 flagged concern still open.",
      "Next: Find or add test coverage: src/flagged.ts",
      "Target: src/flagged.ts",
      "Target source: https://github.com/example/repo/blob/abc1234/src/flagged.ts",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
  assert.equal(buildReviewDecisionNote(), "Review decision: unavailable.");
});

test("builds deterministic review handoff text", () => {
  assert.equal(
    buildReviewHandoff(
      { inspected: 2, total: 4, nextPath: "src/next.ts" },
      { status: "pending" },
      [],
    ),
    "Handoff: 2/4 inspected; continue at src/next.ts.",
  );
  assert.equal(
    buildReviewHandoff(
      { inspected: 3, total: 4 },
      { status: "flagged" },
      [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/c.ts" }, { path: "src/d.ts" }],
    ),
    "Handoff: 3/4 inspected; follow up on src/a.ts, src/b.ts, src/c.ts +1.",
  );
});

test("builds concise copyable review session summaries", () => {
  assert.equal(
    buildReviewSessionSummary({
      progress: { label: "2/7 inspected · 1 resolved" },
      outcome: { label: "Review in progress" },
      verdict: { label: "Systemic review incomplete", detail: "Propagation still needs evidence (1/4)." },
      approvalReadout: { label: "Approval blocked", detail: "5 review points still unchecked.", action: "Inspect Ranked queue inspected", targetPath: "src/next.ts" },
      proof: { label: "Proof incomplete", detail: "Propagation still needs evidence (1/4).", covered: 1, total: 2, targetPath: "src/next.ts" },
      domainCoverage: { detail: "1/2 domain samples checked. Next api.", sampledDomains: ["src"], remainingDomains: ["api"], flaggedDomains: [] },
      nextStep: { label: "Inspect next residue", path: "src/next.ts" },
      route: [
        { label: "Mutation", status: "done", checked: 1, total: 1, samplePath: "src/a.ts" },
        { label: "Propagation", status: "active", checked: 1, total: 4, samplePath: "src/next.ts" },
      ],
      attentionList: [],
      resolvedList: [{ path: "src/a.ts" }],
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
    }),
    [
      "Review status: Review in progress",
      "Progress: 2/7 inspected · 1 resolved",
      "Verdict: Systemic review incomplete - Propagation still needs evidence (1/4).",
      "Approval: Approval blocked - 5 review points still unchecked. Next: Inspect Ranked queue inspected Target: src/next.ts",
      "Proof: Proof incomplete - Propagation still needs evidence (1/4). (1/2) Target: src/next.ts",
      "Next: Inspect next residue - src/next.ts",
      "Domain coverage: 1/2 domain samples checked. Next api. Checked: src. Remaining: api. Flagged: none.",
      "Route evidence: Mutation done -> Propagation active",
      "- Mutation: done 1/1 Target: src/a.ts",
      "- Propagation: active 1/4 Target: src/next.ts",
      "Open flags: none",
      "Resolved flags: src/a.ts",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
});

test("builds concise copyable review gate notes", () => {
  assert.equal(
    buildReviewGateNote({
      gates: [
        { label: "Locality confirmed", status: "clear", detail: "Impact remains local by current analysis." },
        { label: "No open flags", status: "blocked", detail: "1 flagged concern needs follow-up.", samplePath: "src/a.ts" },
        { label: "Ranked queue inspected", status: "open", detail: "1 review point still unchecked.", samplePath: "src/next.ts" },
      ],
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
    }),
    [
      "Review gates: 3",
      "- No open flags: blocked - 1 flagged concern needs follow-up. Target: src/a.ts",
      "- Ranked queue inspected: open - 1 review point still unchecked. Target: src/next.ts",
      "- Locality confirmed: clear - Impact remains local by current analysis.",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
  assert.equal(buildReviewGateNote(), "Review gates: none.");
});

test("adds target source links to review gate notes when available", () => {
  assert.equal(
    buildReviewGateNote({
      gates: [
        { label: "No open flags", status: "blocked", detail: "1 flagged concern needs follow-up.", samplePath: "src/a.ts" },
        { label: "Locality confirmed", status: "clear", detail: "Impact remains local by current analysis." },
      ],
      targetLinks: { "src/a.ts": "https://github.com/example/repo/blob/abc1234/src/a.ts" },
    }),
    [
      "Review gates: 2",
      "- No open flags: blocked - 1 flagged concern needs follow-up. Target: src/a.ts Source: https://github.com/example/repo/blob/abc1234/src/a.ts",
      "- Locality confirmed: clear - Impact remains local by current analysis.",
    ].join("\n"),
  );
});

test("builds concise copyable review route notes", () => {
  assert.equal(
    buildReviewRouteNote({
      route: [
        { label: "Mutation", status: "done", detail: "1 changed file.", samplePath: "src/a.ts", checked: 1, total: 1 },
        { label: "Propagation", status: "active", detail: "2 affected files across 1 domain.", samplePath: "src/shared.ts", checked: 0, total: 2 },
        { label: "Decision", status: "blocked", detail: "1 open flag.", samplePath: "src/shared.ts", checked: 1, total: 3 },
      ],
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
    }),
    [
      "Review route: Mutation -> Propagation -> Decision",
      "- 1. Mutation: done - 1 changed file. Progress: 1/1. Target: src/a.ts",
      "- 2. Propagation: active - 2 affected files across 1 domain. Progress: 0/2. Target: src/shared.ts",
      "- 3. Decision: blocked - 1 open flag. Progress: 1/3. Target: src/shared.ts",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
  assert.equal(buildReviewRouteNote(), "Review route: none.");
});

test("adds target source links to review route notes when available", () => {
  assert.equal(
    buildReviewRouteNote({
      route: [
        { label: "Mutation", status: "done", detail: "1 changed file.", samplePath: "src/a.ts" },
        { label: "Decision", status: "blocked", detail: "1 open flag.", samplePath: "src/shared.ts" },
      ],
      targetLinks: new Map([["src/shared.ts", "https://github.com/example/repo/blob/abc1234/src/shared.ts"]]),
    }),
    [
      "Review route: Mutation -> Decision",
      "- 1. Mutation: done - 1 changed file. Target: src/a.ts",
      "- 2. Decision: blocked - 1 open flag. Target: src/shared.ts Source: https://github.com/example/repo/blob/abc1234/src/shared.ts",
    ].join("\n"),
  );
});

test("builds deterministic review handoff packet with concern actions", () => {
  assert.equal(
    buildReviewHandoffPacket({
      handoff: "Handoff: 1/2 inspected; follow up on src/a.ts.",
      outcome: { label: "Concerns open", detail: "1 flagged file needs follow-up." },
      verdict: { label: "Regional review blocked", detail: "1 flagged concern needs follow-up.", scopeDetail: "2/4 domains", action: "Inspect No open flags" },
      decision: { label: "Do not approve yet", detail: "1 flagged concern still open.", nextAction: "Find or add test coverage: src/a.ts" },
      approvalReadout: {
        label: "Approval blocked",
        detail: "1 flagged concern needs follow-up.",
        action: "Inspect No open flags",
        targetPath: "src/a.ts",
        nextAction: "src/a.ts",
        blockers: [{ label: "No open flags", detail: "1 flagged concern needs follow-up.", samplePath: "src/a.ts" }],
        guarded: [{ label: "Test stabilizers identified", detail: "1 ranked file has weak nearby test signal.", samplePath: "src/a.ts" }],
      },
      proof: { label: "Proof blocked", detail: "1 flagged concern needs follow-up.", covered: 1, total: 4, targetPath: "src/a.ts" },
      confidence: { label: "Blocked", detail: "1 flagged concern must be resolved." },
      gates: [
        { label: "Ranked queue inspected", status: "open", detail: "1 review point still unchecked." },
        { label: "No open flags", status: "blocked", detail: "1 flagged concern needs follow-up.", samplePath: "src/a.ts" },
        { label: "Locality confirmed", status: "clear", detail: "Impact remains local by current analysis." },
      ],
      route: [
        { label: "Mutation", status: "done", checked: 1, total: 1, samplePath: "src/root.ts" },
        { label: "Propagation", status: "active", checked: 0, total: 2, samplePath: "src/a.ts" },
        { label: "Stabilizers", status: "guarded", checked: 0, total: 1, samplePath: "src/a.ts" },
        { label: "Decision", status: "blocked", checked: 1, total: 2, samplePath: "src/a.ts" },
      ],
      domainSlices: [
        { domain: "src", changed: 1, impacted: 2, samplePath: "src/a.ts", signal: "weak tests" },
        { domain: "api", changed: 0, impacted: 1, samplePath: null, signal: "affected" },
      ],
      domainCoverage: { detail: "1 sampled domain needs follow-up.", sampledDomains: ["api", "src"], remainingDomains: [], flaggedDomains: ["src"] },
      attentionList: [
        {
          path: "src/a.ts",
          action: "Find or add test coverage",
          trace: { label: "D1" },
          structuralReason: "1-step dependency path from mutation; no nearby test stabilizer.",
          sourceUrl: "https://github.com/example/repo/blob/abc1234/src/a.ts",
          checklist: ["Find the missing test surface before approving.", "Follow the 1-step dependency path back to the mutation."],
        },
      ],
      resolvedList: [
        {
          path: "src/old-flag.ts",
          action: "Find or add test coverage",
          rankReason: "weak tests",
          trace: { label: "D2" },
        },
      ],
      nextStep: {
        status: "blocked",
        label: "Resolve open flag",
        path: "src/a.ts",
        action: "Find or add test coverage",
        detail: "1-step dependency path from mutation; no nearby test stabilizer.",
        reasons: ["weak tests", "D1", "fragile"],
        checklist: ["Find the missing test surface before approving.", "Follow the 1-step dependency path back to the mutation."],
        sourceUrl: "https://github.com/example/repo/blob/abc1234/src/a.ts",
      },
    }),
    [
      "Handoff: 1/2 inspected; follow up on src/a.ts.",
      "Verdict: Regional review blocked - 1 flagged concern needs follow-up. Scope: 2/4 domains. Next: Inspect No open flags",
      "Decision: Do not approve yet - 1 flagged concern still open. Next: Find or add test coverage: src/a.ts",
      "Approval: Approval blocked - 1 flagged concern needs follow-up. Next: Inspect No open flags Target: src/a.ts",
      "Proof: Proof blocked - 1 flagged concern needs follow-up. (1/4) Target: src/a.ts",
      "Concerns open: 1 flagged file needs follow-up.",
      "Confidence: Blocked - 1 flagged concern must be resolved.",
      "Domain coverage: 1 sampled domain needs follow-up. Checked: api, src. Remaining: none. Flagged: src.",
      "Approval blockers:",
      "- No open flags: 1 flagged concern needs follow-up. sample src/a.ts",
      "Approval guarded signals:",
      "- Test stabilizers identified: 1 ranked file has weak nearby test signal. sample src/a.ts",
      "Route evidence: Mutation done -> Propagation active -> Stabilizers guarded -> Decision blocked",
      "- Mutation: done 1/1 Target: src/root.ts",
      "- Propagation: active 0/2 Target: src/a.ts",
      "- Stabilizers: guarded 0/1 Target: src/a.ts",
      "- Decision: blocked 1/2 Target: src/a.ts",
      "Review gates:",
      "- No open flags: blocked - 1 flagged concern needs follow-up. sample src/a.ts",
      "- Ranked queue inspected: open - 1 review point still unchecked.",
      "- Locality confirmed: clear - Impact remains local by current analysis.",
      "Domain slices:",
      "- src: 1 mutation, 2 affected; sample src/a.ts; signal weak tests",
      "- api: 0 mutations, 1 affected; signal affected",
      "Needs attention:",
      "- src/a.ts: Find or add test coverage (D1) - https://github.com/example/repo/blob/abc1234/src/a.ts",
      "  structure: 1-step dependency path from mutation; no nearby test stabilizer.",
      "  checks: Find the missing test surface before approving. Follow the 1-step dependency path back to the mutation.",
      "Resolved concerns:",
      "- src/old-flag.ts: resolved weak tests (D2)",
      "Next step:",
      "- Resolve open flag: Find or add test coverage Target: src/a.ts (weak tests, D1, fragile) Source: https://github.com/example/repo/blob/abc1234/src/a.ts",
      "  why: 1-step dependency path from mutation; no nearby test stabilizer.",
      "  checks: Find the missing test surface before approving. Follow the 1-step dependency path back to the mutation.",
    ].join("\n"),
  );
});

test("adds next review action to pending handoff packets", () => {
  assert.equal(
    buildReviewHandoffPacket({
      handoff: "Handoff: 1/2 inspected; continue at src/next.ts.",
      outcome: { status: "pending", label: "Review in progress", detail: "1 review point remaining." },
      decision: { label: "Review incomplete", detail: "1 ranked starting point still unchecked.", nextAction: "Follow dependency path: src/next.ts" },
      approvalReadout: { label: "Approval blocked", detail: "1 review point still unchecked.", action: "Inspect Ranked queue inspected", targetPath: "src/next.ts", nextAction: "src/next.ts", blockers: [{ label: "Ranked queue inspected", detail: "1 review point still unchecked.", samplePath: "src/next.ts" }], guarded: [] },
      confidence: { label: "Pending", detail: "1 review point still unchecked." },
      gates: [],
      domainSlices: [],
      domainCoverage: { detail: "0/1 domain samples checked. Next src.", sampledDomains: [], remainingDomains: ["src"], flaggedDomains: [] },
      attentionList: [],
      nextItem: {
        path: "src/next.ts",
        action: "Follow dependency path",
        trace: { label: "D2" },
        structuralReason: "2-step dependency path from mutation.",
        sourceUrl: "https://github.com/example/repo/blob/abc1234/src/next.ts",
        checklist: ["Follow the 2-step dependency path back to the mutation."],
      },
      nextStep: {
        status: "active",
        label: "Inspect next residue",
        path: "src/next.ts",
        action: "Follow dependency path",
        detail: "2-step dependency path from mutation.",
        reasons: ["propagation D2", "D2"],
        checklist: ["Follow the 2-step dependency path back to the mutation."],
        sourceUrl: "https://github.com/example/repo/blob/abc1234/src/next.ts",
      },
    }),
    [
      "Handoff: 1/2 inspected; continue at src/next.ts.",
      "Decision: Review incomplete - 1 ranked starting point still unchecked. Next: Follow dependency path: src/next.ts",
      "Approval: Approval blocked - 1 review point still unchecked. Next: Inspect Ranked queue inspected Target: src/next.ts",
      "Review in progress: 1 review point remaining.",
      "Confidence: Pending - 1 review point still unchecked.",
      "Domain coverage: 0/1 domain samples checked. Next src. Checked: none. Remaining: src. Flagged: none.",
      "Approval blockers:",
      "- Ranked queue inspected: 1 review point still unchecked. sample src/next.ts",
      "Review gates:",
      "- none",
      "Domain slices:",
      "- none",
      "Needs attention:",
      "- none",
      "Resolved concerns:",
      "- none",
      "Next step:",
      "- Inspect next residue: Follow dependency path Target: src/next.ts (propagation D2, D2) Source: https://github.com/example/repo/blob/abc1234/src/next.ts",
      "  why: 2-step dependency path from mutation.",
      "  checks: Follow the 2-step dependency path back to the mutation.",
    ].join("\n"),
  );
});

test("summarizes deterministic timeline shifts between organism history frames", () => {
  const previous = {
    summary: { directlyChangedFiles: 1, indirectlyImpactedFiles: 0, repoFiles: 20 },
    nodes: [proteinNode("src/a.ts", "changed"), proteinNode("src/old.ts", "impacted"), proteinNode("src/calm.ts", "unchanged")],
    edges: [],
    reviewPriority: ["src/a.ts"],
  };
  const current = {
    summary: { directlyChangedFiles: 1, indirectlyImpactedFiles: 2, repoFiles: 20 },
    nodes: [
      proteinNode("src/a.ts", "changed"),
      proteinNode("api/route.ts", "impacted"),
      { ...proteinNode("src/shared.ts", "impacted"), coverage: { status: "missing", relatedTests: [] } },
      proteinNode("src/calm.ts", "unchanged"),
    ],
    edges: [{ source: "src/shared.ts", target: "src/a.ts", kind: "import", inferred: false }],
    reviewPriority: ["src/shared.ts", "api/route.ts"],
  };

  const shift = buildTimelineShift(previous, current);

  assert.equal(shift.label, "Impact widening");
  assert.equal(shift.spread, "regional");
  assert.equal(shift.spreadTrend, "widening");
  assert.deepEqual(shift.newMutations, []);
  assert.deepEqual(shift.newImpact, ["api/route.ts", "src/shared.ts"]);
  assert.deepEqual(shift.recovered, ["src/old.ts"]);
  assert.deepEqual(shift.domains, ["api", "src"]);
  assert.equal(shift.nextReviewPath, "src/shared.ts");
  assert.equal(shift.nextReviewAction, "Find or add test coverage");
  assert.match(shift.detail, /2 newly affected \/ 1 recovered across api, src; regional spread/);
});

test("builds a baseline timeline shift for the first history frame", () => {
  const shift = buildTimelineShift(null, {
    summary: { directlyChangedFiles: 1, indirectlyImpactedFiles: 0, repoFiles: 10 },
    nodes: [proteinNode("src/a.ts", "changed")],
    edges: [],
    reviewPriority: ["src/a.ts"],
  });

  assert.equal(shift.label, "Local baseline");
  assert.equal(shift.spreadTrend, "baseline");
  assert.equal(shift.nextReviewPath, "src/a.ts");
  assert.equal(shift.nextReviewAction, "Review mutation diff first");
});

test("explains per-cell timeline signals for review inspection", () => {
  const shift = {
    spreadTrend: "widening",
    newMutations: ["src/new.ts"],
    newImpact: ["src/affected.ts"],
    recovered: ["src/recovered.ts"],
    sustained: ["src/still.ts"],
  };

  assert.deepEqual(timelineCellSignal("src/new.ts", shift), {
    kind: "mutation",
    label: "New mutation",
    detail: "src/new.ts becomes a mutation site in this commit frame.",
  });
  assert.deepEqual(timelineCellSignal("src/affected.ts", shift), {
    kind: "impact",
    label: "Newly affected",
    detail: "src/affected.ts becomes affected as the organism widens.",
  });
  assert.deepEqual(timelineCellSignal("src/recovered.ts", shift), {
    kind: "recovered",
    label: "Recovered",
    detail: "src/recovered.ts leaves the active mutation/impact set in this frame.",
  });
  assert.deepEqual(timelineCellSignal("src/still.ts", shift), {
    kind: "sustained",
    label: "Sustained signal",
    detail: "src/still.ts remains active across adjacent commit frames.",
  });
  assert.equal(timelineCellSignal("src/quiet.ts", shift), null);
});

test("builds copyable timeline frame notes for review handoff", () => {
  assert.equal(
    buildTimelineFrameNote({
      frame: { sha: "abcdef1234567890", subject: "Route mutation" },
      sourceUrl: "https://github.com/example/repo/commit/abcdef1234567890",
      shift: {
        label: "Impact widening",
        detail: "2 newly affected / 1 recovered across api, src; regional spread.",
        spread: "regional",
        spreadTrend: "widening",
        nextReviewPath: "src/shared.ts",
        nextReviewAction: "Find or add test coverage",
        newMutations: ["src/a.ts"],
        newImpact: ["src/shared.ts", "api/route.ts"],
        recovered: ["src/old.ts"],
        sustained: ["src/a.ts", "src/still.ts"],
        domains: ["src", "api"],
      },
    }),
    [
      "Timeline frame: abcdef123456 - Route mutation",
      "Impact widening: 2 newly affected / 1 recovered across api, src; regional spread.",
      "Spread: regional (widening)",
      "Inspect next: src/shared.ts - Find or add test coverage",
      "Frame delta:",
      "- New mutations: src/a.ts",
      "- Newly affected: api/route.ts, src/shared.ts",
      "- Recovered: src/old.ts",
      "- Sustained: src/a.ts, src/still.ts",
      "- Domains: api, src",
      "Source: https://github.com/example/repo/commit/abcdef1234567890",
    ].join("\n"),
  );
  assert.equal(buildTimelineFrameNote(), "Timeline frame: no organism shift available.");
});

test("builds copyable inspection trail notes for structural review", () => {
  assert.equal(
    buildInspectionTrailNote({
      trail: ["src/current.ts", "src/shared.ts", "src/current.ts", "api/route.ts"],
      selectedPath: "src/current.ts",
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
    }),
    [
      "Inspection trail: 3 cells",
      "Current: src/current.ts",
      "Recent cells:",
      "- 1. src/current.ts (current)",
      "- 2. src/shared.ts",
      "- 3. api/route.ts",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
  assert.equal(buildInspectionTrailNote(), "Inspection trail: no inspected cells recorded.");
});

test("builds copyable filtered queue briefs", () => {
  assert.equal(
    buildFilteredQueueBrief({
      label: "Weak tests queue",
      sourceUrl: "https://github.com/example/repo/commit/abc1234",
      items: [
        { rank: 1, path: "src/a.ts", rankReason: "weak tests", trace: { label: "D1" } },
        { rank: 3, path: "src/b.ts", rankReason: "weak tests", trace: { label: "No import path" } },
      ],
    }),
    [
      "Weak tests queue: 2 review points",
      "Inspect:",
      "- 1. src/a.ts: weak tests (D1)",
      "- 3. src/b.ts: weak tests (No import path)",
      "Source: https://github.com/example/repo/commit/abc1234",
    ].join("\n"),
  );
  assert.equal(buildFilteredQueueBrief({ label: "Fanout queue", items: [] }), "Fanout queue: no matching review points.");
});

test("builds selected cell review notes for PR handoff", () => {
  assert.equal(
    buildCellReviewNote({
      path: "src/a.ts",
      status: "#1 / flagged",
      action: "Find or add test coverage",
      trace: { label: "D1" },
      reviewSource: "gate: No open flags",
      reviewDecision: { label: "Do not approve yet", nextAction: "Find or add test coverage: src/a.ts" },
      routeStep: { label: "Stabilizers", detail: "1 weak test" },
      approvalGates: [
        { label: "No open flags", status: "blocked", detail: "1 flagged concern needs follow-up." },
        { label: "Test stabilizers identified", status: "guarded", detail: "1 ranked file has weak nearby test signal." },
      ],
      structuralReason: "1-step dependency path from mutation; no nearby test stabilizer.",
      checklist: ["Find the missing test surface before approving.", "Follow the 1-step dependency path back to the mutation.", "Sample callers before approving.", "Extra check."],
      sourceUrl: "https://github.com/example/repo/blob/abc1234/src/a.ts",
      testLinks: [{ path: "src/a.test.ts", url: "https://github.com/example/repo/blob/abc1234/src/a.test.ts" }],
      needsAttention: true,
    }),
    [
      "Review cell: src/a.ts",
      "Status: #1 / flagged",
      "Concern: yes",
      "Action: Find or add test coverage",
      "Mutation path: D1",
      "Decision: Do not approve yet - Find or add test coverage: src/a.ts",
      "Route: Stabilizers - 1 weak test",
      "Review source: gate: No open flags",
      "Approval gates:",
      "- No open flags: blocked - 1 flagged concern needs follow-up.",
      "- Test stabilizers identified: guarded - 1 ranked file has weak nearby test signal.",
      "Structure: 1-step dependency path from mutation; no nearby test stabilizer.",
      "Checks:",
      "- Find the missing test surface before approving.",
      "- Follow the 1-step dependency path back to the mutation.",
      "- Sample callers before approving.",
      "Source: https://github.com/example/repo/blob/abc1234/src/a.ts",
      "Tests:",
      "- src/a.test.ts: https://github.com/example/repo/blob/abc1234/src/a.test.ts",
    ].join("\n"),
  );
});

test("chooses deterministic next review actions from existing signals", () => {
  assert.equal(reviewAction(proteinNode("package-lock.json", "changed", "dependency/lockfile")), "Check control blast radius");
  assert.equal(reviewAction({ ...proteinNode("src/shared.ts", "impacted"), dependentCount: 8 }), "Inspect high-fanout callers");
  assert.equal(reviewAction(proteinNode("src/feature.ts", "impacted"), { status: "connected" }), "Follow dependency path");
  assert.equal(reviewAction({ ...proteinNode("src/generated.ts", "unchanged"), riskTraits: ["generated"] }), "Verify generated source of truth");
});

function proteinNode(path, role, fileRole = "source") {
  return {
    path,
    module: path.split("/")[0],
    organ: path.split("/")[0],
    fileRole,
    role,
    coverage: { status: "not-applicable", relatedTests: [] },
    riskTraits: [],
  };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function originDistance(point) {
  return Math.hypot(point.x, point.y, point.z);
}

function withTempBrowseRoot(callback) {
  const previous = process.env.PR_IMPACT_MAP_BROWSE_ROOT;
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pr-impact-map-local-test-")));
  process.env.PR_IMPACT_MAP_BROWSE_ROOT = root;
  try {
    return callback(root);
  } finally {
    if (previous === undefined) {
      delete process.env.PR_IMPACT_MAP_BROWSE_ROOT;
    } else {
      process.env.PR_IMPACT_MAP_BROWSE_ROOT = previous;
    }
    rmSync(root, { recursive: true, force: true });
  }
}

async function withTempBrowseRootAsync(callback) {
  const previous = process.env.PR_IMPACT_MAP_BROWSE_ROOT;
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pr-impact-map-local-test-")));
  process.env.PR_IMPACT_MAP_BROWSE_ROOT = root;
  try {
    return await callback(root);
  } finally {
    if (previous === undefined) {
      delete process.env.PR_IMPACT_MAP_BROWSE_ROOT;
    } else {
      process.env.PR_IMPACT_MAP_BROWSE_ROOT = previous;
    }
    rmSync(root, { recursive: true, force: true });
  }
}

function createLocalImpactRepo(root) {
  const repo = join(root, "impact-repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  git(["init", "-b", "main"], repo);
  git(["config", "user.email", "local@example.com"], repo);
  git(["config", "user.name", "Local Tester"], repo);
  writeFileSync(join(repo, "src", "shared.ts"), "export const value = 1;\n");
  writeFileSync(join(repo, "src", "app.ts"), "import { value } from './shared';\nconsole.log(value);\n");
  git(["add", "."], repo);
  git(["commit", "-m", "initial"], repo);
  git(["checkout", "-b", "feature/local-impact"], repo);
  writeFileSync(join(repo, "src", "shared.ts"), "export const value = 2;\n");
  git(["add", "."], repo);
  git(["commit", "-m", "change shared"], repo);
  return repo;
}

function git(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
