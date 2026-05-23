const sampleImpactData = {
  meta: {
    base: "sample-base",
    head: "sample-head",
    organismScope: "impact",
  },
  risk: {
    level: "LOW",
    score: 1,
    drivers: ["sample viewer data"],
  },
  summary: {
    directlyChangedFiles: 1,
    indirectlyImpactedFiles: 1,
    touchedModules: 1,
    repoFiles: 3,
    repoSourceFiles: 2,
    repoOrgans: 2,
    dependencyEdges: 1,
    fileRoles: {
      source: 2,
      docs: 1,
    },
  },
  reviewPriority: ["src/shared.ts"],
  reviewPriorityDetails: [{ path: "src/shared.ts", rank: 1, reasons: ["public/shared/generated"] }],
  modules: [{ name: "src", files: ["src/shared.ts", "src/app.ts"] }],
  organs: [
    { name: "src", files: ["src/shared.ts", "src/app.ts"], fileCount: 2 },
    { name: "root", files: ["README.md"], fileCount: 1 },
  ],
  nodes: [
    {
      path: "src/shared.ts",
      module: "src",
      organ: "src",
      fileRole: "source",
      role: "changed",
      added: 1,
      deleted: 0,
      changedLines: 1,
      impactDepth: null,
      dependentCount: 1,
      boundaryReasons: ["public/shared/generated"],
      isBoundary: true,
      isTest: false,
      isSource: true,
      isPublicInterface: false,
      isHighChurn: false,
      coverage: { status: "nearby", relatedTests: [], reason: "related test exists" },
      riskTraits: [],
      reviewPriority: 1,
    },
    {
      path: "src/app.ts",
      module: "src",
      organ: "src",
      fileRole: "source",
      role: "impacted",
      added: 0,
      deleted: 0,
      changedLines: 0,
      impactDepth: 1,
      dependentCount: 0,
      boundaryReasons: [],
      isBoundary: false,
      isTest: false,
      isSource: true,
      isPublicInterface: false,
      isHighChurn: false,
      coverage: { status: "missing", relatedTests: [], reason: "no nearby test detected" },
      riskTraits: [],
      reviewPriority: null,
    },
    {
      path: "README.md",
      module: "root",
      organ: "root",
      fileRole: "docs",
      role: "unchanged",
      added: 0,
      deleted: 0,
      changedLines: 0,
      impactDepth: null,
      dependentCount: 0,
      boundaryReasons: [],
      isBoundary: false,
      isTest: false,
      isSource: false,
      isPublicInterface: false,
      isHighChurn: false,
      coverage: { status: "not-applicable", relatedTests: [], reason: "non-source file" },
      riskTraits: [],
      reviewPriority: null,
    },
  ],
  edges: [{ source: "src/app.ts", target: "src/shared.ts", kind: "import", inferred: false }],
};

export function readImpactData() {
  const element = document.getElementById("impact-data");
  const raw = element?.textContent?.trim();
  if (!raw || raw === "__PR_IMPACT_DATA__") {
    return sampleImpactData;
  }

  return JSON.parse(raw);
}
