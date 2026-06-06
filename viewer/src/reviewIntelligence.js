export function buildReviewQueue(data) {
  const nodes = data?.nodes || [];
  const nodeByPath = new Map(nodes.map((node) => [node.path, node]));
  return (data?.reviewPriority || [])
    .map((path, index) => {
      const node = nodeByPath.get(path);
      const trace = traceMutationPath(path, data);
      return {
        path,
        rank: index + 1,
        node,
        trace,
        traceLabel: queueTraceLabel(trace),
        health: reviewHealthSignal(node),
        action: reviewAction(node, trace),
        rankReason: reviewRankReason(node, trace),
        structuralReason: buildStructuralReviewReason(node, trace, data),
        checklist: reviewChecklist(node, trace),
        badges: reviewBadges(node, trace),
        sourceUrl: githubFileUrl(data, path),
      };
    })
    .filter((item) => item.node);
}

export function buildAttentionList(queue, attentionPaths = new Set(), data = null) {
  const queued = queue.filter((item) => attentionPaths.has(item.path));
  const queuedPaths = new Set(queue.map((item) => item.path));
  const nodeByPath = new Map((data?.nodes || []).map((node) => [node.path, node]));
  const extra = [...attentionPaths]
    .filter((path) => !queuedPaths.has(path) && nodeByPath.has(path))
    .sort((a, b) => a.localeCompare(b))
    .map((path, index) => {
      const node = nodeByPath.get(path);
      const trace = traceMutationPath(path, data);
      return {
        path,
        rank: queue.length + index + 1,
        node,
        trace,
        traceLabel: queueTraceLabel(trace),
        health: reviewHealthSignal(node),
        action: reviewAction(node, trace),
        rankReason: reviewRankReason(node, trace),
        structuralReason: buildStructuralReviewReason(node, trace, data),
        checklist: reviewChecklist(node, trace),
        badges: reviewBadges(node, trace),
        sourceUrl: githubFileUrl(data, path),
        outsideQueue: true,
      };
    });

  return [...queued, ...extra].sort((a, b) => Number(Boolean(a.outsideQueue)) - Number(Boolean(b.outsideQueue)) || a.rank - b.rank || a.path.localeCompare(b.path));
}

export function buildResolvedList(queue, resolvedPaths = new Set(), attentionPaths = new Set(), data = null) {
  const queued = queue.filter((item) => resolvedPaths.has(item.path) && !attentionPaths.has(item.path));
  const queuedPaths = new Set(queue.map((item) => item.path));
  const nodeByPath = new Map((data?.nodes || []).map((node) => [node.path, node]));
  const extra = [...resolvedPaths]
    .filter((path) => !attentionPaths.has(path) && !queuedPaths.has(path) && nodeByPath.has(path))
    .sort((a, b) => a.localeCompare(b))
    .map((path, index) => {
      const node = nodeByPath.get(path);
      const trace = traceMutationPath(path, data);
      return {
        path,
        rank: queue.length + index + 1,
        node,
        trace,
        traceLabel: queueTraceLabel(trace),
        health: reviewHealthSignal(node),
        action: reviewAction(node, trace),
        rankReason: "manual flag",
        structuralReason: buildStructuralReviewReason(node, trace, data),
        checklist: reviewChecklist(node, trace),
        badges: reviewBadges(node, trace),
        sourceUrl: githubFileUrl(data, path),
        outsideQueue: true,
      };
    });

  return [...queued, ...extra].sort((a, b) => Number(Boolean(a.outsideQueue)) - Number(Boolean(b.outsideQueue)) || a.rank - b.rank || a.path.localeCompare(b.path));
}

export function filterReviewQueue(queue, inspectedPaths = new Set(), attentionPaths = new Set(), filter = "all") {
  if (filter === "remaining") {
    return queue.filter((item) => !inspectedPaths.has(item.path));
  }
  if (filter === "flagged") {
    return queue.filter((item) => attentionPaths.has(item.path));
  }
  return queue;
}

export function filterReviewItemsByRankReason(items, rankReasonFilter = "all") {
  if (rankReasonFilter === "all") {
    return items;
  }
  return items.filter((item) => rankReasonGroup(item.rankReason) === rankReasonFilter);
}

export function rankReasonGroup(reason) {
  const value = String(reason || "structural");
  if (value.startsWith("propagation")) {
    return "propagation";
  }
  if (value === "control surface") {
    return "control";
  }
  return value;
}

export function completeReviewQueue(queue, inspectedPaths = new Set()) {
  const next = new Set(inspectedPaths);
  for (const item of queue) {
    next.add(item.path);
  }
  return next;
}

export function completeReviewItems(items, inspectedPaths = new Set()) {
  const next = new Set(inspectedPaths);
  for (const item of items || []) {
    if (item?.path) {
      next.add(item.path);
    }
  }
  return next;
}

export function buildReviewCompletionAction({ reviewFilter = "all", rankReasonFilter = "all", visibleItems = [], queue = [], domainSlices = [], inspectedPaths = new Set() } = {}) {
  if (reviewFilter === "flagged") {
    return {
      filtered: true,
      items: [],
      count: 0,
      disabled: true,
      label: "Resolve flags manually",
      feedback: "Open flags need direct follow-up",
    };
  }
  const filtered = reviewFilter !== "all" || rankReasonFilter !== "all";
  const sourceItems = filtered ? visibleItems || [] : completionItemsWithDomainSamples(queue, domainSlices, inspectedPaths);
  const items = (sourceItems || []).filter((item) => item?.path && !inspectedPaths.has(item.path));
  const count = items.length;
  return {
    filtered,
    items,
    count,
    disabled: count === 0,
    label: filtered ? "Mark visible reviewed" : "Mark remaining reviewed",
    feedback: filtered ? `Marked ${count} visible cell${count === 1 ? "" : "s"} reviewed` : "Review pass saved",
  };
}

function completionItemsWithDomainSamples(queue = [], domainSlices = [], inspectedPaths = new Set()) {
  const byPath = new Map();
  for (const item of queue || []) {
    if (item?.path && !inspectedPaths.has(item.path)) {
      byPath.set(item.path, item);
    }
  }
  for (const slice of domainSlices || []) {
    if (slice?.samplePath && !inspectedPaths.has(slice.samplePath) && !byPath.has(slice.samplePath)) {
      byPath.set(slice.samplePath, { path: slice.samplePath, domainSample: true });
    }
  }
  return [...byPath.values()];
}

export function buildReviewFocus(data, queue = buildReviewQueue(data)) {
  const nodes = data?.nodes || [];
  const changed = nodes.filter((node) => node.role === "changed");
  const impacted = nodes.filter((node) => node.role === "impacted");
  const active = [...changed, ...impacted];
  const domains = new Set(active.map((node) => node.organ || node.module || "root"));
  const repoFiles = data?.summary?.repoFiles || nodes.length || 1;
  const impactRatio = impacted.length / Math.max(repoFiles, 1);
  const controlCount = changed.filter(isControlSurface).length;
  const weakTests = queue.filter((item) => item.node?.coverage?.status === "missing").length;
  const highFanout = queue.filter((item) => (item.node?.dependentCount || 0) >= 5).length;
  const connected = queue.filter((item) => item.trace?.status === "connected").length;

  const spread =
    impactRatio > 0.18 || impacted.length > Math.max(changed.length * 4, 3)
      ? "Systemic"
      : impacted.length > 0
        ? "Regional"
        : "Local";
  const spreadDetail = `${changed.length} mutation${changed.length === 1 ? "" : "s"} -> ${impacted.length} affected across ${domains.size || 1} domain${domains.size === 1 ? "" : "s"}`;

  let primary = {
    label: "Follow propagation",
    detail: connected ? `${connected} ranked file${connected === 1 ? "" : "s"} have an import path to the mutation.` : "Start at changed files, then scan nearby structure.",
  };
  if (controlCount) {
    primary = {
      label: "Control surface",
      detail: `${controlCount} changed config, CI, or lockfile surface${controlCount === 1 ? "" : "s"} can alter broad behavior.`,
    };
  } else if (weakTests) {
    primary = {
      label: "Weak tests",
      detail: `${weakTests} ranked file${weakTests === 1 ? "" : "s"} lack nearby test signal.`,
    };
  } else if (highFanout) {
    primary = {
      label: "High fanout",
      detail: `${highFanout} ranked shared dependenc${highFanout === 1 ? "y" : "ies"} can amplify regressions.`,
    };
  }

  return {
    spread,
    spreadDetail,
    primary,
    guidance: buildScopeGuidance({ spread, changed, impacted, domains, controlCount, weakTests, highFanout, connected }),
    domainSlices: buildDomainReviewSlices({ active, queue }),
    samples: buildFocusSamples(queue),
    counts: {
      changed: changed.length,
      impacted: impacted.length,
      domains: domains.size,
      weakTests,
      highFanout,
      control: controlCount,
      connected,
    },
  };
}

export function buildBlastRadiusSignal(data) {
  const nodes = data?.nodes || [];
  const changed = nodes.filter((node) => node.role === "changed");
  const impacted = nodes.filter((node) => node.role === "impacted");
  const active = [...changed, ...impacted];
  const repoFiles = data?.summary?.repoFiles || nodes.length || 1;
  const totalDomains = new Set(nodes.map((node) => node.organ || node.module || "root")).size || 1;
  const activeDomains = new Set(active.map((node) => node.organ || node.module || "root")).size || 0;
  const impactRatio = impacted.length / Math.max(repoFiles, 1);
  const activeRatio = active.length / Math.max(repoFiles, 1);
  const domainRatio = activeDomains / Math.max(totalDomains, 1);
  const propagationRatio = Math.min(1, impacted.length / Math.max(changed.length * 4, 1));
  const score = Math.round(clamp01(activeRatio * 0.45 + domainRatio * 0.35 + propagationRatio * 0.2) * 100);
  const spread =
    impactRatio > 0.18 || impacted.length > Math.max(changed.length * 4, 3)
      ? "systemic"
      : impacted.length > 0
        ? "regional"
        : "local";
  const label = {
    local: "Local pocket",
    regional: "Regional spread",
    systemic: "Systemic dye",
  }[spread];
  const cue = {
    local: "Review the mutation and nearby stabilizers.",
    regional: "Follow affected domains before approval.",
    systemic: "Sample breadth before trusting the fold.",
  }[spread];
  const affectedPerMutation = changed.length ? Number((impacted.length / changed.length).toFixed(1)) : impacted.length;

  return {
    spread,
    label,
    score,
    cue,
    changed: changed.length,
    impacted: impacted.length,
    activeCells: active.length,
    activeDomains,
    totalDomains,
    affectedPerMutation,
    detail: `${active.length} active cell${active.length === 1 ? "" : "s"} across ${activeDomains}/${totalDomains} domain${totalDomains === 1 ? "" : "s"}.`,
  };
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

export function buildDomainReviewCoverage(domainSlices = [], inspectedPaths = new Set(), attentionPaths = new Set()) {
  const slices = [...(domainSlices || [])].filter(Boolean);
  const reviewable = slices.filter((slice) => slice.samplePath);
  const sampled = reviewable.filter((slice) => inspectedPaths.has(slice.samplePath));
  const flagged = reviewable.filter((slice) => attentionPaths.has(slice.samplePath));
  const next = reviewable.find((slice) => !inspectedPaths.has(slice.samplePath)) || null;
  const sampledDomains = sampled.map((slice) => slice.domain).sort((a, b) => a.localeCompare(b));
  const flaggedDomains = flagged.map((slice) => slice.domain).sort((a, b) => a.localeCompare(b));
  const remainingDomains = reviewable.filter((slice) => !inspectedPaths.has(slice.samplePath)).map((slice) => slice.domain).sort((a, b) => a.localeCompare(b));
  const total = reviewable.length;
  const status = flagged.length ? "blocked" : !total ? "empty" : sampled.length === total ? "clear" : "pending";
  const label = {
    blocked: "Domain concern",
    clear: "Domains sampled",
    pending: "Sample domains",
    empty: "No domain sample",
  }[status];
  const detail = !total
    ? "No affected domain has an inspectable sample."
    : flagged.length
      ? `${flagged.length} sampled domain${flagged.length === 1 ? "" : "s"} ${flagged.length === 1 ? "needs" : "need"} follow-up.`
      : sampled.length === total
        ? `${sampled.length}/${total} domain sample${total === 1 ? "" : "s"} checked.`
        : `${sampled.length}/${total} domain sample${total === 1 ? "" : "s"} checked. Next ${next?.domain || "domain"}.`;

  return {
    status,
    label,
    detail,
    sampled: sampled.length,
    total,
    flagged: flagged.length,
    sampledDomains,
    flaggedDomains,
    remainingDomains,
    nextDomain: next?.domain || null,
    nextSamplePath: next?.samplePath || null,
  };
}

function buildFocusSamples(queue) {
  return {
    control: firstSamplePath(queue, (item) => isControlSurface(item.node)),
    weakTests: firstSamplePath(queue, (item) => item.node?.coverage?.status === "missing"),
    highFanout: firstSamplePath(queue, (item) => (item.node?.dependentCount || 0) >= 5),
    scope: firstSamplePath(queue, (item) => item.node?.role === "impacted") || firstSamplePath(queue, () => true),
  };
}

function firstSamplePath(queue, predicate) {
  return [...queue]
    .filter(predicate)
    .sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path))[0]?.path || null;
}

function buildDomainReviewSlices({ active, queue }) {
  const byDomain = new Map();
  for (const node of active) {
    const domain = node.organ || node.module || "root";
    if (!byDomain.has(domain)) {
      byDomain.set(domain, { domain, changed: 0, impacted: 0, ranked: [], changedPaths: [], impactedPaths: [], weakTests: 0, control: 0, highFanout: 0 });
    }
    const slice = byDomain.get(domain);
    if (node.role === "changed") {
      slice.changed += 1;
      slice.changedPaths.push(node.path);
    }
    if (node.role === "impacted") {
      slice.impacted += 1;
      slice.impactedPaths.push(node.path);
    }
    if (isControlSurface(node)) {
      slice.control += 1;
    }
  }

  for (const item of queue) {
    const domain = item.node?.organ || item.node?.module || "root";
    if (!byDomain.has(domain)) {
      byDomain.set(domain, { domain, changed: 0, impacted: 0, ranked: [], changedPaths: [], impactedPaths: [], weakTests: 0, control: 0, highFanout: 0 });
    }
    const slice = byDomain.get(domain);
    slice.ranked.push(item.path);
    if (item.node?.coverage?.status === "missing") {
      slice.weakTests += 1;
    }
    if ((item.node?.dependentCount || 0) >= 5) {
      slice.highFanout += 1;
    }
    if (isControlSurface(item.node)) {
      slice.control += 1;
    }
  }

  return [...byDomain.values()]
    .map((slice) => ({
      ...slice,
      samplePath: domainSamplePath(slice),
      signal: domainSliceSignal(slice),
    }))
    .sort((a, b) => b.changed - a.changed || b.impacted - a.impacted || b.ranked.length - a.ranked.length || a.domain.localeCompare(b.domain));
}

function domainSamplePath(slice) {
  if (slice.ranked[0]) {
    return slice.ranked[0];
  }
  return [...(slice.changedPaths || []), ...(slice.impactedPaths || [])].sort((a, b) => a.localeCompare(b))[0] || null;
}

function domainSliceSignal(slice) {
  if (slice.control) {
    return "control";
  }
  if (slice.weakTests) {
    return "weak tests";
  }
  if (slice.highFanout) {
    return "fanout";
  }
  if (slice.impacted) {
    return "affected";
  }
  return "mutation";
}

function buildScopeGuidance({ spread, changed, impacted, domains, controlCount, weakTests, highFanout, connected }) {
  if (controlCount) {
    return {
      label: "Control review",
      detail: "Treat this as broad until config, CI, or lockfile blast radius is checked.",
    };
  }
  if (spread === "Systemic") {
    return {
      label: "Systemic review",
      detail: `Sample each affected domain and inspect high-fanout residues before approval.${weakTests ? " Weak tests keep confidence guarded." : ""}`,
    };
  }
  if (spread === "Regional") {
    return {
      label: "Regional review",
      detail: connected ? "Follow the mutation path through ranked residues, then sample one caller beyond the affected region." : "Confirm why affected residues are marked and sample the touched domain boundary.",
    };
  }
  if (highFanout) {
    return {
      label: "Local but shared",
      detail: "The spread is local, but a shared dependency needs caller sampling.",
    };
  }
  const domainText = domains.size === 1 ? "one domain" : `${domains.size || 1} domains`;
  return {
    label: "Local review",
    detail: `${changed.length || 0} mutation${changed.length === 1 ? "" : "s"} and ${impacted.length || 0} affected file${impacted.length === 1 ? "" : "s"} stay inside ${domainText}. Verify nearby tests and diff intent.`,
  };
}

export function buildReviewProgress(queue, inspectedPaths = new Set(), attentionPaths = new Set(), validAttentionPaths = null, resolvedPaths = new Set()) {
  const inspected = queue.filter((item) => inspectedPaths.has(item.path)).length;
  const validAttention = validAttentionPaths ? [...attentionPaths].filter((path) => validAttentionPaths.has(path)).length : queue.filter((item) => attentionPaths.has(item.path)).length;
  const resolved = validAttentionPaths ? [...resolvedPaths].filter((path) => validAttentionPaths.has(path) && !attentionPaths.has(path)).length : queue.filter((item) => resolvedPaths.has(item.path) && !attentionPaths.has(item.path)).length;
  const remaining = Math.max(0, queue.length - inspected);
  const next = queue.find((item) => !inspectedPaths.has(item.path)) || null;
  const details = [`${inspected}/${queue.length} inspected`];
  if (validAttention) {
    details.push(`${validAttention} flagged`);
  }
  if (resolved) {
    details.push(`${resolved} resolved`);
  }
  return {
    inspected,
    attention: validAttention,
    resolved,
    remaining,
    total: queue.length,
    label: queue.length ? details.join(" · ") : "no review queue",
    nextPath: next?.path || null,
  };
}

export function hasReviewSession(progress = null) {
  return Boolean((progress?.inspected || 0) || (progress?.attention || 0) || (progress?.resolved || 0));
}

export function buildReviewOutcome(progress) {
  if (!progress?.total) {
    return { status: "empty", label: "No ranked review queue", detail: "Inspect changed files manually." };
  }
  if (progress.attention > 0) {
    return { status: "flagged", label: "Concerns open", detail: `${progress.attention} flagged file${progress.attention === 1 ? "" : "s"} ${needsVerb(progress.attention)} follow-up.` };
  }
  if (progress.remaining > 0) {
    return { status: "pending", label: "Review in progress", detail: `${progress.remaining} review point${progress.remaining === 1 ? "" : "s"} remaining.` };
  }
  return { status: "clear", label: "Review pass clear", detail: "All ranked starting points inspected with no flags." };
}

export function buildReviewConfidence(progress, focus) {
  if (!progress?.total) {
    return { level: "unknown", label: "No confidence", detail: "No ranked review queue available." };
  }
  if (progress.attention > 0) {
    return { level: "blocked", label: "Blocked", detail: `${progress.attention} flagged concern${progress.attention === 1 ? "" : "s"} must be resolved.` };
  }
  if (progress.remaining > 0) {
    return { level: "pending", label: "Pending", detail: `${progress.remaining} review point${progress.remaining === 1 ? "" : "s"} still unchecked.` };
  }

  const counts = focus?.counts || {};
  if ((counts.control || 0) > 0) {
    return { level: "guarded", label: "Guarded", detail: "Control surface reviewed; verify CI/config blast radius." };
  }
  if ((counts.weakTests || 0) > 0) {
    return { level: "guarded", label: "Guarded", detail: "Review pass is complete, but weak test signal remains." };
  }
  if (focus?.spread === "Systemic" || (counts.highFanout || 0) > 0) {
    return { level: "medium", label: "Medium confidence", detail: "Shared or systemic impact was inspected with no open flags." };
  }
  return { level: "high", label: "High confidence", detail: "Local reviewed change with no open flags." };
}

export function buildReviewDecision({ progress, focus, outcome, confidence, attentionList = [], nextItem = null } = {}) {
  if (!progress?.total) {
    return {
      status: "empty",
      label: "Manual review needed",
      detail: "No ranked queue exists; start from changed files.",
      nextAction: "Inspect changed files manually.",
      samplePath: null,
    };
  }
  if ((progress.attention || 0) > 0) {
    const flagged = attentionList[0];
    return {
      status: "blocked",
      label: "Do not approve yet",
      detail: `${progress.attention} flagged concern${progress.attention === 1 ? "" : "s"} still open.`,
      nextAction: flagged ? `${flagged.action}: ${flagged.path}` : "Resolve flagged files.",
      samplePath: flagged?.path || null,
    };
  }
  if ((progress.remaining || 0) > 0) {
    return {
      status: "pending",
      label: "Review incomplete",
      detail: `${progress.remaining} ranked starting point${progress.remaining === 1 ? "" : "s"} still unchecked.`,
      nextAction: nextItem ? `${nextItem.action}: ${nextItem.path}` : "Continue ranked queue.",
      samplePath: nextItem?.path || progress.nextPath || null,
    };
  }

  const counts = focus?.counts || {};
  if ((counts.control || 0) > 0 || (counts.weakTests || 0) > 0) {
    return {
      status: "guarded",
      label: "Approve only with context",
      detail: confidence?.detail || outcome?.detail || "Review pass is complete with guarded risk.",
      nextAction: (counts.control || 0) > 0 ? "Verify config, CI, or lockfile blast radius." : "Call out weak test signal in handoff.",
      samplePath: focus?.samples?.control || focus?.samples?.weakTests || null,
    };
  }
  if (focus?.spread === "Systemic" || (counts.highFanout || 0) > 0) {
    return {
      status: "sampled",
      label: "Approve after sampled scope",
      detail: confidence?.detail || "Systemic or shared impact was sampled with no flags.",
      nextAction: "Mention sampled domains in handoff.",
      samplePath: focus?.samples?.scope || focus?.samples?.highFanout || null,
    };
  }
  return {
    status: "ready",
    label: "Ready to approve",
    detail: outcome?.detail || "Ranked review completed with no open flags.",
    nextAction: "Copy handoff or finish review.",
    samplePath: null,
  };
}

export function buildReviewNextStep({ decision = null, nextItem = null, attentionList = [], gates = [], domainCoverage = null } = {}) {
  const openFlag = attentionList[0] || null;
  if (openFlag) {
    return reviewNextStep({
      status: "blocked",
      label: "Resolve open flag",
      path: openFlag.path,
      action: openFlag.action,
      detail: openFlag.structuralReason || openFlag.trace?.label || "A reviewer marked this cell needs attention.",
      reasons: nextStepReasons(openFlag),
      checklist: openFlag.checklist,
      sourceUrl: openFlag.sourceUrl,
    });
  }

  if (nextItem) {
    return reviewNextStep({
      status: "active",
      label: "Inspect next residue",
      path: nextItem.path,
      action: nextItem.action,
      detail: nextItem.structuralReason || nextItem.trace?.label || "Next ranked review starting point.",
      reasons: nextStepReasons(nextItem),
      checklist: nextItem.checklist,
      sourceUrl: nextItem.sourceUrl,
    });
  }

  const gate = normalizeApprovalGates(gates, domainCoverage)
    .filter((item) => item?.samplePath && item.status !== "clear")
    .sort((a, b) => gateStatusRank(a.status) - gateStatusRank(b.status) || String(a.label || "").localeCompare(String(b.label || "")))[0] || null;
  if (gate) {
    return reviewNextStep({
      status: gate.status || "guarded",
      label: gate.label || "Review guarded signal",
      path: gate.samplePath,
      action: "Sample guarded review signal",
      detail: gate.detail || "Approval still has a guarded review signal.",
      reasons: [gate.status || "guarded", gate.label || "review gate"].filter(Boolean),
    });
  }

  if (decision?.status === "ready") {
    return reviewNextStep({
      status: "ready",
      label: "Ready for handoff",
      path: null,
      action: "Copy handoff or finish review",
      detail: decision.detail || "Ranked review completed with no open flags.",
      reasons: ["queue clear", "no open flags"],
    });
  }

  return reviewNextStep({
    status: decision?.status || "empty",
    label: decision?.label || "Manual review",
    path: decision?.samplePath || null,
    action: decision?.nextAction || "Inspect changed files manually",
    detail: decision?.detail || "No ranked next step is available.",
    reasons: [decision?.status || "manual"].filter(Boolean),
  });
}

function reviewNextStep({ status, label, path, action, detail, reasons = [], checklist = [], sourceUrl = null }) {
  const visibleReasons = [...new Set((reasons || []).filter(Boolean))].slice(0, 4);
  return {
    status: status || "unknown",
    label: label || "Next review step",
    path: path || null,
    action: action || "Inspect review target",
    detail: detail || "Continue the ranked review path.",
    reasons: visibleReasons.length ? visibleReasons : ["ranked review"],
    checklist: (checklist || []).filter(Boolean).slice(0, 3),
    sourceUrl,
    disabled: !path,
  };
}

function nextStepReasons(item) {
  return [
    item?.rankReason,
    item?.traceLabel || item?.trace?.label,
    item?.health,
    item?.badges?.slice(0, 2).join(" / "),
  ].filter(Boolean);
}

export function buildApprovalReadout({ decision = null, gates = [], domainCoverage = null, confidence = null } = {}) {
  const blockers = [];
  const pending = [];
  const guarded = [];
  const clear = [];
  for (const gate of normalizeApprovalGates(gates, domainCoverage)) {
    if (!gate) {
      continue;
    }
    const item = {
      label: gate.label,
      status: gate.status || "unknown",
      detail: gate.detail || "",
      samplePath: gate.samplePath || null,
    };
    if (gate.status === "blocked") {
      blockers.push(item);
    } else if (gate.status === "open") {
      pending.push(item);
    } else if (gate.status === "guarded") {
      guarded.push(item);
    } else if (gate.status === "clear") {
      clear.push(item);
    }
  }
  if (domainCoverage?.status === "blocked") {
    blockers.push({ label: domainCoverage.label, status: "blocked", detail: domainCoverage.detail, samplePath: domainCoverage.nextSamplePath || null });
  } else if (domainCoverage?.status === "pending") {
    pending.push({ label: domainCoverage.label, status: "pending", detail: domainCoverage.detail, samplePath: domainCoverage.nextSamplePath || null });
  } else if (domainCoverage?.status === "clear") {
    clear.push({ label: domainCoverage.label, status: "clear", detail: domainCoverage.detail, samplePath: null });
  }
  blockers.sort((a, b) => approvalItemRank(a.status, a.label) - approvalItemRank(b.status, b.label) || String(a.label || "").localeCompare(String(b.label || "")));
  pending.sort((a, b) => approvalItemRank(a.status, a.label) - approvalItemRank(b.status, b.label) || String(a.label || "").localeCompare(String(b.label || "")));
  guarded.sort((a, b) => approvalItemRank(a.status, a.label) - approvalItemRank(b.status, b.label) || String(a.label || "").localeCompare(String(b.label || "")));

  const status = blockers.length ? "blocked" : pending.length ? "pending" : guarded.length ? "guarded" : decision?.status === "ready" ? "ready" : decision?.status || "unknown";
  const label = {
    blocked: "Approval blocked",
    guarded: "Approval guarded",
    sampled: "Approval sampled",
    ready: "Approval ready",
    empty: "Manual approval",
    pending: "Approval pending",
    unknown: "Approval unknown",
  }[status] || "Approval pending";
  const detail = blockers[0]?.detail || pending[0]?.detail || guarded[0]?.detail || confidence?.detail || decision?.detail || "No approval signal available.";
  const target = blockers[0] || pending[0] || guarded[0] || null;
  const targetPath = target?.samplePath || decision?.samplePath || null;
  const action = targetPath ? `Inspect ${target?.label || "approval target"}` : status === "ready" ? "Finish review" : "Continue review";

  return {
    status,
    label,
    detail,
    action,
    targetPath,
    nextAction: targetPath,
    blockers: blockers.slice(0, 3),
    pending: pending.slice(0, 3),
    guarded: guarded.slice(0, 3),
    clear: clear.slice(0, 3),
  };
}

export function buildReviewProof({ route = [], gates = [], domainCoverage = null, approvalReadout = null } = {}) {
  const routeSteps = [...(route || [])].filter(Boolean);
  const normalizedGates = normalizeApprovalGates(gates, domainCoverage);
  const blockedGate = normalizedGates.find((gate) => gate.status === "blocked");
  const openGate = normalizedGates.find((gate) => gate.status === "open");
  const pendingStep = routeSteps.find((step) => routeStepProofState(step) === "pending");
  const guardedGate = normalizedGates.find((gate) => gate.status === "guarded");
  const guardedStep = routeSteps.find((step) => routeStepProofState(step) === "guarded");
  const covered = routeSteps.filter((step) => routeStepProofState(step) === "clear").length;
  const total = routeSteps.length;

  if (blockedGate || (approvalReadout?.status === "blocked" && !openGate)) {
    const target = blockedGate || approvalReadout;
    return reviewProof("blocked", "Proof blocked", target?.detail || "A blocking review signal remains.", covered, total, target?.samplePath || approvalReadout?.targetPath || null);
  }
  if (openGate || pendingStep || domainCoverage?.status === "pending" || approvalReadout?.status === "pending" || approvalReadout?.status === "blocked") {
    const detail = openGate?.detail || (pendingStep ? `${pendingStep.label} still needs evidence${routeProgressText(pendingStep)}.` : domainCoverage?.detail || approvalReadout?.detail || "Review evidence is incomplete.");
    return reviewProof("pending", "Proof incomplete", detail, covered, total, openGate?.samplePath || pendingStep?.samplePath || domainCoverage?.nextSamplePath || approvalReadout?.targetPath || null);
  }
  if (guardedGate || guardedStep || approvalReadout?.status === "guarded") {
    const target = guardedGate || guardedStep || approvalReadout;
    return reviewProof("guarded", "Proof guarded", target?.detail || "Review evidence is complete with caveats.", covered, total, target?.samplePath || approvalReadout?.targetPath || null);
  }
  if (approvalReadout?.status === "sampled") {
    return reviewProof("sampled", "Proof sampled", "Systemic or shared scope was sampled; mention scope in handoff.", covered, total, approvalReadout.targetPath || null);
  }
  if (approvalReadout?.status === "ready" || (total > 0 && covered === total)) {
    return reviewProof("clear", "Proof clear", "Applicable review phases have evidence with no open flags.", covered, total, null);
  }
  return reviewProof("unknown", "Proof unknown", "Not enough review evidence has been collected.", covered, total, approvalReadout?.targetPath || null);
}

export function buildReviewVerdict({ focus = null, blastRadius = null, progress = null, approvalReadout = null, proof = null, domainCoverage = null } = {}) {
  const scope = focus?.spread || titleCase(blastRadius?.spread) || "Unknown";
  const activeDomains = focus?.counts?.domains ?? blastRadius?.activeDomains ?? domainCoverage?.total ?? 0;
  const totalDomains = blastRadius?.totalDomains || activeDomains || 0;
  const scopeDetail = activeDomains && totalDomains ? `${activeDomains}/${totalDomains} domain${totalDomains === 1 ? "" : "s"}` : "unknown breadth";
  const base = {
    scope,
    scopeDetail,
    targetPath: approvalReadout?.targetPath || proof?.targetPath || domainCoverage?.nextSamplePath || progress?.nextPath || null,
  };
  const incomplete = proof?.status === "pending" || approvalReadout?.status === "pending" || (progress?.remaining || 0) > 0 || domainCoverage?.status === "pending";

  if (proof?.status === "blocked" || (approvalReadout?.status === "blocked" && !incomplete)) {
    return {
      ...base,
      status: "blocked",
      label: `${scope} review blocked`,
      detail: approvalReadout?.detail || proof?.detail || "A blocking review signal remains.",
      action: approvalReadout?.action || "Resolve blocker",
    };
  }
  if (incomplete) {
    return {
      ...base,
      status: "pending",
      label: `${scope} review incomplete`,
      detail: proof?.detail || approvalReadout?.detail || domainCoverage?.detail || "Review evidence is incomplete.",
      action: base.targetPath ? `Inspect ${base.targetPath}` : "Continue ranked review",
    };
  }
  if (approvalReadout?.status === "guarded" || proof?.status === "guarded") {
    return {
      ...base,
      status: "guarded",
      label: `${scope} review guarded`,
      detail: approvalReadout?.detail || proof?.detail || "Review evidence is complete with caveats.",
      action: approvalReadout?.action || "Call out guarded risk",
    };
  }
  if (approvalReadout?.status === "sampled" || proof?.status === "sampled" || scope === "Systemic") {
    return {
      ...base,
      status: "sampled",
      label: `${scope} scope sampled`,
      detail: domainCoverage?.detail || proof?.detail || approvalReadout?.detail || "Affected scope was sampled with no open flags.",
      action: "Mention sampled scope in handoff",
    };
  }
  if (approvalReadout?.status === "ready" || proof?.status === "clear") {
    return {
      ...base,
      status: "clear",
      label: `${scope} review clear`,
      detail: approvalReadout?.detail || proof?.detail || "Review evidence is clear.",
      action: "Ready for handoff",
      targetPath: null,
    };
  }
  return {
    ...base,
    status: "unknown",
    label: `${scope} review unknown`,
    detail: "Not enough review evidence has been collected.",
    action: "Continue review",
  };
}

function reviewProof(status, label, detail, covered, total, targetPath) {
  return {
    status,
    label,
    detail,
    covered,
    total,
    targetPath,
  };
}

function routeStepProofState(step) {
  if (!step) {
    return "unknown";
  }
  if (step.status === "blocked") {
    return "blocked";
  }
  if (step.status === "active" || step.status === "open") {
    return "pending";
  }
  if (step.status === "guarded") {
    return "guarded";
  }
  if (step.total && (step.checked || 0) < step.total && step.status !== "done") {
    return "pending";
  }
  if (step.status === "done" || step.status === "clear" || step.status === "queued") {
    return "clear";
  }
  return "unknown";
}

function routeProgressText(step) {
  return step?.total ? ` (${step.checked || 0}/${step.total})` : "";
}

function normalizeApprovalGates(gates = [], domainCoverage = null) {
  return [...(gates || [])].filter(Boolean).map((gate) => {
    if (domainCoverage?.status === "clear" && isScopeSamplingGate(gate)) {
      return {
        ...gate,
        status: "clear",
        detail: domainCoverage.detail || gate.detail,
        samplePath: null,
      };
    }
    return gate;
  });
}

function isScopeSamplingGate(gate) {
  return gate?.id === "scope" && gate?.status === "guarded" && /sampled|sampling/i.test(`${gate?.label || ""} ${gate?.detail || ""}`);
}

function approvalItemRank(status, label) {
  if (status === "blocked") {
    return 0;
  }
  if (String(label || "").toLowerCase().includes("open flags")) {
    return 0;
  }
  if (status === "open") {
    return 1;
  }
  return 2;
}

function needsVerb(count) {
  return count === 1 ? "needs" : "need";
}

export function buildApprovalReadoutNote({ approvalReadout = null, sourceUrl = null } = {}) {
  if (!approvalReadout) {
    return "Approval: unavailable.";
  }
  const lines = [
    `Approval: ${approvalReadout.label}`,
    `Status: ${approvalReadout.status || "unknown"}`,
    `Reason: ${approvalReadout.detail || "No detail available."}`,
    `Next: ${approvalReadout.action || (approvalReadout.targetPath || approvalReadout.nextAction ? "Inspect approval target" : "No next approval target.")}`,
    ...(approvalReadout.targetPath || approvalReadout.nextAction ? [`Target: ${approvalReadout.targetPath || approvalReadout.nextAction}`] : []),
  ];
  lines.push(...approvalReadoutLines(approvalReadout));
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

export function buildReviewProofNote({ proof = null, route = [], gates = [], sourceUrl = null } = {}) {
  if (!proof) {
    return "Review proof: unavailable.";
  }
  const blocking = [...(gates || [])].filter((gate) => gate?.status === "blocked" || gate?.status === "open" || gate?.status === "guarded");
  const lines = [
    reviewProofLine(proof),
    `Status: ${proof.status || "unknown"}`,
    `Evidence: ${proof.total ? `${proof.covered}/${proof.total} route phase${proof.total === 1 ? "" : "s"} covered` : "no route evidence"}`,
  ];
  if (proof.targetPath) {
    lines.push(`Target: ${proof.targetPath}`);
  }
  if (blocking.length) {
    lines.push("Open proof signals:", ...blocking.slice(0, 4).map((gate) => `- ${gate.label}: ${gate.status}${gate.detail ? ` - ${gate.detail}` : ""}${gate.samplePath ? ` Target: ${gate.samplePath}` : ""}`));
  }
  lines.push(...reviewRouteEvidenceLines(route));
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

export function buildReviewVerdictNote({ verdict = null, approvalReadout = null, proof = null, sourceUrl = null, targetUrl = null } = {}) {
  if (!verdict) {
    return "Review verdict: unavailable.";
  }
  const lines = [
    `Review verdict: ${verdict.label}`,
    `Status: ${verdict.status || "unknown"}`,
    `Scope: ${verdict.scopeDetail || verdict.scope || "unknown breadth"}`,
    `Reason: ${verdict.detail || "No detail available."}`,
    `Next: ${verdict.action || "Continue review."}`,
  ];
  if (verdict.targetPath) {
    lines.push(`Target: ${verdict.targetPath}`);
  }
  if (targetUrl) {
    lines.push(`Target source: ${targetUrl}`);
  }
  if (approvalReadout) {
    lines.push(`Approval: ${approvalReadout.label || approvalReadout.status || "unknown"} - ${approvalReadout.detail || "No approval detail."}`);
  }
  if (proof) {
    lines.push(reviewProofLine(proof));
  }
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

export function buildReviewCompass({ verdict = null, nextStep = null, progress = null } = {}) {
  const targetPath = verdict?.targetPath || nextStep?.path || null;
  return {
    status: verdict?.status || nextStep?.status || "unknown",
    label: verdict?.label || nextStep?.label || "Review compass",
    detail: verdict?.detail || nextStep?.detail || progress?.label || "No review signal available.",
    action: targetPath ? verdict?.action || nextStep?.action || `Inspect ${targetPath}` : nextStep?.action || verdict?.action || "Open review panel",
    path: targetPath,
    meta: progress?.label || nextStep?.reasons?.slice(0, 2).join(" · ") || "review state",
    reasons: [
      verdict?.scopeDetail,
      nextStep?.reasons?.slice(0, 2).join(" · "),
    ].filter(Boolean),
    disabled: !targetPath,
  };
}

export function buildReviewDecisionNote({ decision, sourceUrl = null, targetUrl = null } = {}) {
  if (!decision) {
    return "Review decision: unavailable.";
  }
  const lines = [
    `Review decision: ${decision.label}`,
    `Status: ${decision.status || "unknown"}`,
    `Reason: ${decision.detail || "No detail available."}`,
    `Next: ${decision.nextAction || "Continue review."}`,
  ];
  if (decision.samplePath) {
    lines.push(`Target: ${decision.samplePath}`);
  }
  if (targetUrl) {
    lines.push(`Target source: ${targetUrl}`);
  }
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

export function buildReviewGateNote({ gates = [], sourceUrl = null, targetLinks = null } = {}) {
  const visible = [...(gates || [])].filter(Boolean).sort((a, b) => gateStatusRank(a.status) - gateStatusRank(b.status) || String(a.label || "").localeCompare(String(b.label || "")));
  if (!visible.length) {
    return "Review gates: none.";
  }
  const lines = [
    `Review gates: ${visible.length}`,
    ...visible.map((gate) => {
      const targetUrl = gate.samplePath ? targetLinkForPath(targetLinks, gate.samplePath) : null;
      return `- ${gate.label}: ${gate.status || "unknown"}${gate.detail ? ` - ${gate.detail}` : ""}${gate.samplePath ? ` Target: ${gate.samplePath}` : ""}${targetUrl ? ` Source: ${targetUrl}` : ""}`;
    }),
  ];
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

export function buildReviewGates(progress, focus, context = {}) {
  const gates = [];
  if (!progress?.total) {
    gates.push(reviewGate("queue", "Inspect changed files manually", "blocked", "No ranked review queue is available."));
    return gates;
  }
  gates.push(reviewGate("queue", "Ranked queue inspected", progress.remaining ? "open" : "clear", progress.remaining ? `${progress.remaining} review point${progress.remaining === 1 ? "" : "s"} still unchecked.` : "All ranked starting points were inspected.", progress.remaining ? progress.nextPath || context.nextPath || null : null));
  gates.push(reviewGate("attention", "No open flags", progress.attention ? "blocked" : "clear", progress.attention ? `${progress.attention} flagged concern${progress.attention === 1 ? "" : "s"} ${needsVerb(progress.attention)} follow-up.` : "No files are marked needs attention.", progress.attention ? context.flaggedPath || null : null));

  const counts = focus?.counts || {};
  const samples = focus?.samples || {};
  if ((counts.control || 0) > 0) {
    gates.push(reviewGate("control", "Control blast radius checked", "guarded", `${counts.control} control surface${counts.control === 1 ? "" : "s"} changed.`, samples.control));
  }
  if ((counts.weakTests || 0) > 0) {
    gates.push(reviewGate("tests", "Test stabilizers identified", "guarded", `${counts.weakTests} ranked file${counts.weakTests === 1 ? "" : "s"} have weak nearby test signal.`, samples.weakTests));
  }
  if (focus?.spread === "Systemic") {
    gates.push(reviewGate("scope", "Systemic spread sampled", "guarded", "Sample affected domains before approval.", samples.scope));
  } else if (focus?.spread === "Regional") {
    gates.push(reviewGate("scope", "Regional boundary sampled", "guarded", "Check the affected boundary beyond the mutation path.", samples.scope));
  } else {
    gates.push(reviewGate("scope", "Locality confirmed", "clear", "Impact remains local by current analysis."));
  }
  if ((counts.highFanout || 0) > 0) {
    gates.push(reviewGate("fanout", "High-fanout callers sampled", "guarded", `${counts.highFanout} ranked shared dependenc${counts.highFanout === 1 ? "y" : "ies"} can amplify regressions.`, samples.highFanout));
  }
  return gates;
}

export function buildReviewRoute({ data, queue = buildReviewQueue(data), focus = buildReviewFocus(data, queue), progress = buildReviewProgress(queue), attentionList = [], inspectedPaths = new Set() } = {}) {
  const nodes = data?.nodes || [];
  const changed = nodes.filter((node) => node.role === "changed").sort((a, b) => a.path.localeCompare(b.path));
  const impacted = nodes.filter((node) => node.role === "impacted").sort((a, b) => a.path.localeCompare(b.path));
  const changedQueue = queue.filter((item) => item.node?.role === "changed");
  const propagationQueue = queue.filter((item) => item.trace?.status === "connected" || item.node?.role === "impacted");
  const signalQueue = queue.filter((item) => isControlSurface(item.node) || item.node?.coverage?.status === "missing" || (item.node?.dependentCount || 0) >= 5);
  const mutationOpen = firstOpenPath(changedQueue, inspectedPaths);
  const propagationOpen = firstOpenPath(propagationQueue, inspectedPaths);
  const signalOpen = firstOpenPath(signalQueue, inspectedPaths);
  const mutationProgress = routeProgress(changedQueue.length ? changedQueue : changed, inspectedPaths);
  const propagationProgress = routeProgress(propagationQueue.length ? propagationQueue : impacted, inspectedPaths);
  const signalProgress = routeProgress(signalQueue, inspectedPaths);
  const decisionProgress = { checked: Math.max(0, (progress?.total || 0) - (progress?.remaining || 0)), total: progress?.total || 0 };

  return [
    reviewRouteStep({
      id: "mutation",
      label: "Mutation",
      status: changed.length ? (mutationOpen ? "active" : "done") : "queued",
      detail: changed.length ? `${changed.length} changed file${changed.length === 1 ? "" : "s"}.` : "No mutation source found.",
      samplePath: mutationOpen || changedQueue[0]?.path || changed[0]?.path || null,
      progress: mutationProgress,
    }),
    reviewRouteStep({
      id: "propagation",
      label: "Propagation",
      status: impacted.length ? (propagationOpen ? "active" : "done") : "queued",
      detail: impacted.length ? `${impacted.length} affected file${impacted.length === 1 ? "" : "s"} across ${focus?.counts?.domains || 1} domain${focus?.counts?.domains === 1 ? "" : "s"}.` : "No affected region detected.",
      samplePath: propagationOpen || propagationQueue[0]?.path || focus?.samples?.scope || null,
      progress: propagationProgress,
    }),
    reviewRouteStep({
      id: "stabilizers",
      label: "Stabilizers",
      status: signalQueue.length ? (signalOpen ? "guarded" : "done") : "queued",
      detail: reviewRouteSignalDetail(focus?.counts || {}),
      samplePath: signalOpen || focus?.samples?.control || focus?.samples?.weakTests || focus?.samples?.highFanout || null,
      progress: signalProgress,
    }),
    reviewRouteStep({
      id: "decision",
      label: "Decision",
      status: progress?.attention ? "blocked" : progress?.remaining ? "active" : progress?.total ? "done" : "queued",
      detail: progress?.attention ? `${progress.attention} open flag${progress.attention === 1 ? "" : "s"}.` : progress?.remaining ? `${progress.remaining} review point${progress.remaining === 1 ? "" : "s"} left.` : "Ready for handoff.",
      samplePath: attentionList[0]?.path || progress?.nextPath || null,
      progress: decisionProgress,
    }),
  ];
}

function firstOpenPath(items, inspectedPaths) {
  return items.find((item) => !inspectedPaths.has(item.path))?.path || null;
}

function routeProgress(items = [], inspectedPaths = new Set()) {
  const paths = [...new Set(items.map((item) => item.path).filter(Boolean))];
  return {
    checked: paths.filter((path) => inspectedPaths.has(path)).length,
    total: paths.length,
  };
}

function reviewRouteStep({ id, label, status, detail, samplePath, progress = null }) {
  const checked = progress?.checked || 0;
  const total = progress?.total || 0;
  return { id, label, status, detail, samplePath: samplePath || null, checked, total };
}

function reviewRouteSignalDetail(counts) {
  const signals = [];
  if (counts.control) {
    signals.push(`${counts.control} control`);
  }
  if (counts.weakTests) {
    signals.push(`${counts.weakTests} weak test`);
  }
  if (counts.highFanout) {
    signals.push(`${counts.highFanout} fanout`);
  }
  return signals.length ? signals.join(" / ") : "No fragile stabilizer signal.";
}

export function buildReviewRouteNote({ route = [], sourceUrl = null, targetLinks = null } = {}) {
  const steps = [...(route || [])].filter(Boolean);
  if (!steps.length) {
    return "Review route: none.";
  }
  const lines = [
    `Review route: ${steps.map((step) => step.label).join(" -> ")}`,
    ...steps.map((step, index) => {
      const targetUrl = step.samplePath ? targetLinkForPath(targetLinks, step.samplePath) : null;
      const progress = step.total ? ` Progress: ${step.checked}/${step.total}.` : "";
      return `- ${index + 1}. ${step.label}: ${step.status || "unknown"} - ${step.detail || "No detail."}${progress}${step.samplePath ? ` Target: ${step.samplePath}` : ""}${targetUrl ? ` Source: ${targetUrl}` : ""}`;
    }),
  ];
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

function targetLinkForPath(targetLinks, path) {
  if (!targetLinks || !path) {
    return null;
  }
  if (typeof targetLinks === "function") {
    return targetLinks(path) || null;
  }
  if (targetLinks instanceof Map) {
    return targetLinks.get(path) || null;
  }
  if (Array.isArray(targetLinks)) {
    return targetLinks.find((item) => item?.path === path)?.url || null;
  }
  return targetLinks[path] || null;
}

export function buildTimelineShift(previousData, currentData) {
  if (!currentData?.nodes?.length) {
    return null;
  }

  const previousNodes = new Map((previousData?.nodes || []).map((node) => [node.path, node]));
  const currentNodes = new Map((currentData.nodes || []).map((node) => [node.path, node]));
  const previousChanged = rolePathSet(previousData, "changed");
  const currentChanged = rolePathSet(currentData, "changed");
  const previousImpacted = rolePathSet(previousData, "impacted");
  const currentImpacted = rolePathSet(currentData, "impacted");
  const previousActive = new Set([...previousChanged, ...previousImpacted]);
  const currentActive = new Set([...currentChanged, ...currentImpacted]);
  const newMutations = sortedDifference(currentChanged, previousChanged);
  const newImpact = sortedDifference(currentImpacted, previousImpacted);
  const recovered = sortedDifference(previousActive, currentActive);
  const sustained = sortedIntersection(previousActive, currentActive);
  const changedDomains = sortedDomains(currentData, [...currentChanged, ...currentImpacted]);
  const previousSpread = previousData ? spreadClass(previousData) : null;
  const currentSpread = spreadClass(currentData);
  const spreadTrend = previousSpread ? compareSpread(previousSpread, currentSpread) : "baseline";
  const nextReviewPath = currentData.reviewPriority?.find((path) => currentNodes.has(path)) || newImpact[0] || newMutations[0] || null;
  const nextReviewNode = nextReviewPath ? currentNodes.get(nextReviewPath) : null;
  const nextReviewTrace = nextReviewPath ? traceMutationPath(nextReviewPath, currentData) : null;

  return {
    label: timelineShiftLabel({ previousData, newMutations, newImpact, recovered, sustained, spreadTrend, currentSpread }),
    detail: timelineShiftDetail({ newMutations, newImpact, recovered, sustained, changedDomains, currentSpread }),
    spread: currentSpread,
    spreadTrend,
    newMutations,
    newImpact,
    recovered,
    sustained,
    domains: changedDomains,
    nextReviewPath,
    nextReviewAction: nextReviewNode ? reviewAction(nextReviewNode, nextReviewTrace) : "Inspect changed files manually",
  };
}

export function timelineCellSignal(path, shift) {
  if (!path || !shift) {
    return null;
  }
  if ((shift.newMutations || []).includes(path)) {
    return {
      kind: "mutation",
      label: "New mutation",
      detail: `${path} becomes a mutation site in this commit frame.`,
    };
  }
  if ((shift.newImpact || []).includes(path)) {
    return {
      kind: "impact",
      label: "Newly affected",
      detail: `${path} becomes affected as the organism ${shift.spreadTrend === "widening" ? "widens" : "changes"}.`,
    };
  }
  if ((shift.recovered || []).includes(path)) {
    return {
      kind: "recovered",
      label: "Recovered",
      detail: `${path} leaves the active mutation/impact set in this frame.`,
    };
  }
  if ((shift.sustained || []).includes(path)) {
    return {
      kind: "sustained",
      label: "Sustained signal",
      detail: `${path} remains active across adjacent commit frames.`,
    };
  }
  return null;
}

export function buildTimelineFrameNote({ frame = null, shift = null, sourceUrl = null } = {}) {
  if (!shift) {
    return "Timeline frame: no organism shift available.";
  }
  const lines = [
    `Timeline frame: ${frame?.sha ? shortSha(frame.sha) : "current"}${frame?.subject ? ` - ${frame.subject}` : ""}`,
    `${shift.label}: ${shift.detail}`,
    `Spread: ${shift.spread}${shift.spreadTrend ? ` (${shift.spreadTrend})` : ""}`,
    `Inspect next: ${shift.nextReviewPath || "no ranked review point"}${shift.nextReviewAction ? ` - ${shift.nextReviewAction}` : ""}`,
    "Frame delta:",
    `- New mutations: ${formatPathList(shift.newMutations)}`,
    `- Newly affected: ${formatPathList(shift.newImpact)}`,
    `- Recovered: ${formatPathList(shift.recovered)}`,
    `- Sustained: ${formatPathList(shift.sustained)}`,
    `- Domains: ${formatPathList(shift.domains)}`,
  ];
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

export function buildInspectionTrailNote({ trail = [], selectedPath = null, sourceUrl = null } = {}) {
  const paths = [...new Set((trail || []).filter(Boolean))];
  if (!paths.length) {
    return "Inspection trail: no inspected cells recorded.";
  }
  const lines = [
    `Inspection trail: ${paths.length} cell${paths.length === 1 ? "" : "s"}`,
    `Current: ${selectedPath || paths[0]}`,
    "Recent cells:",
    ...paths.slice(0, 8).map((path, index) => `- ${index + 1}. ${path}${path === selectedPath ? " (current)" : ""}`),
  ];
  if (paths.length > 8) {
    lines.push(`- +${paths.length - 8} more`);
  }
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

export function buildFilteredQueueBrief({ label = "Review queue", items = [], sourceUrl = null } = {}) {
  const visible = (items || []).filter(Boolean);
  if (!visible.length) {
    return `${label}: no matching review points.`;
  }
  const lines = [
    `${label}: ${visible.length} review point${visible.length === 1 ? "" : "s"}`,
    "Inspect:",
    ...visible.slice(0, 8).map((item, index) => {
      const rank = item.outsideQueue ? "+" : item.rank || index + 1;
      const reason = item.rankReason || item.action || "review";
      const trace = item.trace?.label ? ` (${item.trace.label})` : "";
      return `- ${rank}. ${item.path}: ${reason}${trace}`;
    }),
  ];
  if (visible.length > 8) {
    lines.push(`- +${visible.length - 8} more`);
  }
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

function reviewGate(id, label, status, detail, samplePath = null) {
  return { id, label, status, detail, samplePath };
}

export function buildReviewHandoff(progress, outcome, attentionList = []) {
  if (outcome.status === "flagged") {
    const flagged = attentionList.slice(0, 3).map((item) => item.path).join(", ");
    return `Handoff: ${progress.inspected}/${progress.total} inspected; follow up on ${flagged}${attentionList.length > 3 ? ` +${attentionList.length - 3}` : ""}.`;
  }
  if (outcome.status === "pending") {
    return `Handoff: ${progress.inspected}/${progress.total} inspected; continue at ${progress.nextPath || "next review point"}.`;
  }
  if (outcome.status === "clear") {
    return `Handoff: ${progress.total}/${progress.total} inspected; no flagged review concerns.`;
  }
  return "Handoff: no ranked review queue available.";
}

export function buildReviewSessionSummary({ progress = null, outcome = null, verdict = null, approvalReadout = null, proof = null, domainCoverage = null, nextStep = null, route = [], attentionList = [], resolvedList = [], sourceUrl = null } = {}) {
  const lines = [
    `Review status: ${outcome?.label || "Unknown"}`,
    `Progress: ${progress?.label || "no review queue"}`,
  ];
  if (verdict) {
    lines.push(`Verdict: ${verdict.label} - ${verdict.detail}`);
  }
  if (approvalReadout) {
    lines.push(`Approval: ${approvalReadout.label} - ${approvalReadout.detail || "No detail."}${approvalNextLine(approvalReadout, " Next:")}`);
  }
  if (proof) {
    lines.push(reviewProofLine(proof));
  }
  if (nextStep) {
    lines.push(`Next: ${nextStep.label}${nextStep.path ? ` - ${nextStep.path}` : ""}`);
  }
  if (domainCoverage) {
    lines.push(`Domain coverage: ${domainCoverageLine(domainCoverage)}`);
  }
  lines.push(...reviewRouteEvidenceLines(route));
  lines.push(`Open flags: ${attentionList.length ? attentionList.slice(0, 3).map((item) => item.path).join(", ") : "none"}`);
  lines.push(`Resolved flags: ${resolvedList.length ? resolvedList.slice(0, 3).map((item) => item.path).join(", ") : "none"}`);
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join("\n");
}

export function buildReviewHandoffPacket({ handoff, outcome, verdict = null, decision = null, approvalReadout = null, proof = null, confidence = null, gates = [], route = [], domainSlices = [], domainCoverage = null, attentionList = [], resolvedList = [], nextItem = null, nextStep = null }) {
  const attentionLines = attentionList.length
    ? attentionList.map((item) => {
        const signal = item.trace?.label || item.health || "review signal";
        const source = item.sourceUrl ? ` - ${item.sourceUrl}` : "";
        const checks = conciseChecklist(item);
        const structure = item.structuralReason ? `\n  structure: ${item.structuralReason}` : "";
        return `- ${item.path}: ${item.action} (${signal})${source}${structure}${checks ? `\n  checks: ${checks}` : ""}`;
      })
    : ["- none"];
  const resolvedLines = resolvedList.length
    ? resolvedList.slice(0, 5).map((item) => `- ${item.path}: resolved ${item.rankReason || item.action || "review concern"}${item.trace?.label ? ` (${item.trace.label})` : ""}`)
    : ["- none"];
  const gateLines = gates.length
    ? [...gates]
        .sort((a, b) => gateStatusRank(a.status) - gateStatusRank(b.status) || a.label.localeCompare(b.label))
        .map((gate) => `- ${gate.label}: ${gate.status}${gate.detail ? ` - ${gate.detail}` : ""}${gate.samplePath ? ` sample ${gate.samplePath}` : ""}`)
    : ["- none"];
  const domainLines = domainSlices.length
    ? domainSlices.slice(0, 5).map((slice) => `- ${slice.domain}: ${slice.changed} mutation${slice.changed === 1 ? "" : "s"}, ${slice.impacted} affected${slice.samplePath ? `; sample ${slice.samplePath}` : ""}; signal ${slice.signal}`)
    : ["- none"];
  const lines = [
    handoff,
    ...(verdict ? [`Verdict: ${verdict.label} - ${verdict.detail} Scope: ${verdict.scopeDetail}. Next: ${verdict.action}`] : []),
    ...(decision ? [`Decision: ${decision.label} - ${decision.detail}${decision.nextAction ? ` Next: ${decision.nextAction}` : ""}`] : []),
    ...(approvalReadout ? [`Approval: ${approvalReadout.label} - ${approvalReadout.detail}${approvalNextLine(approvalReadout, " Next:")}`] : []),
    ...(proof ? [reviewProofLine(proof)] : []),
    `${outcome.label}: ${outcome.detail}`,
    ...(confidence ? [`Confidence: ${confidence.label} - ${confidence.detail}`] : []),
    ...(domainCoverage ? [`Domain coverage: ${domainCoverageLine(domainCoverage)}`] : []),
    ...(approvalReadout ? approvalReadoutLines(approvalReadout) : []),
    ...reviewRouteEvidenceLines(route),
    "Review gates:",
    ...gateLines,
    "Domain slices:",
    ...domainLines,
    "Needs attention:",
    ...attentionLines,
    "Resolved concerns:",
    ...resolvedLines,
  ];
  if (nextStep) {
    lines.push(...reviewNextStepLines(nextStep));
  } else if (outcome.status === "pending" && nextItem) {
    const source = nextItem.sourceUrl ? ` - ${nextItem.sourceUrl}` : "";
    const checks = conciseChecklist(nextItem);
    const structure = nextItem.structuralReason ? `\n  structure: ${nextItem.structuralReason}` : "";
    lines.push("Next review point:", `- ${nextItem.path}: ${nextItem.action} (${nextItem.trace?.label || nextItem.health || "review signal"})${source}${structure}${checks ? `\n  checks: ${checks}` : ""}`);
  }
  return lines.join("\n");
}

function reviewProofLine(proof) {
  const progress = proof.total ? ` (${proof.covered}/${proof.total})` : "";
  const target = proof.targetPath ? ` Target: ${proof.targetPath}` : "";
  return `Proof: ${proof.label} - ${proof.detail}${progress}${target}`;
}

function reviewRouteEvidenceLines(route = []) {
  const visible = [...(route || [])].filter(Boolean);
  if (!visible.length) {
    return [];
  }
  return [
    `Route evidence: ${visible.map((step) => `${step.label} ${step.status}`).join(" -> ")}`,
    ...visible.map((step) => {
      const progress = step.total ? ` ${step.checked || 0}/${step.total}` : "";
      const target = step.samplePath ? ` Target: ${step.samplePath}` : "";
      return `- ${step.label}: ${step.status}${progress}${target}`;
    }),
  ];
}

function reviewNextStepLines(nextStep) {
  if (!nextStep) {
    return [];
  }
  const reasons = nextStep.reasons?.length ? ` (${nextStep.reasons.join(", ")})` : "";
  const target = nextStep.path ? ` Target: ${nextStep.path}` : "";
  const source = nextStep.sourceUrl ? ` Source: ${nextStep.sourceUrl}` : "";
  const checks = nextStep.checklist?.length ? [`  checks: ${nextStep.checklist.slice(0, 2).join(" ")}`] : [];
  return [
    "Next step:",
    `- ${nextStep.label}: ${nextStep.action}${target}${reasons}${source}`,
    `  why: ${nextStep.detail}`,
    ...checks,
  ];
}

function approvalReadoutLines(readout) {
  const lines = [];
  if (readout.blockers?.length) {
    lines.push("Approval blockers:", ...readout.blockers.map((item) => `- ${item.label}${item.detail ? `: ${item.detail}` : ""}${item.samplePath ? ` sample ${item.samplePath}` : ""}`));
  }
  if (readout.pending?.length) {
    lines.push("Approval pending signals:", ...readout.pending.map((item) => `- ${item.label}${item.detail ? `: ${item.detail}` : ""}${item.samplePath ? ` sample ${item.samplePath}` : ""}`));
  }
  if (readout.guarded?.length) {
    lines.push("Approval guarded signals:", ...readout.guarded.map((item) => `- ${item.label}${item.detail ? `: ${item.detail}` : ""}${item.samplePath ? ` sample ${item.samplePath}` : ""}`));
  }
  return lines;
}

function domainCoverageLine(coverage) {
  const checked = formatDomainList(coverage.sampledDomains);
  const remaining = formatDomainList(coverage.remainingDomains);
  const flagged = formatDomainList(coverage.flaggedDomains);
  return `${coverage.detail || "No domain detail."} Checked: ${checked}. Remaining: ${remaining}. Flagged: ${flagged}.`;
}

function formatDomainList(domains = []) {
  const visible = (domains || []).filter(Boolean).slice(0, 4);
  if (!visible.length) {
    return "none";
  }
  return `${visible.join(", ")}${domains.length > visible.length ? ` +${domains.length - visible.length}` : ""}`;
}

function approvalNextLine(readout, prefix = "Next:") {
  if (!readout) {
    return "";
  }
  const action = readout.action || (readout.targetPath || readout.nextAction ? "Inspect approval target" : "");
  const target = readout.targetPath || readout.nextAction || "";
  if (!action && !target) {
    return "";
  }
  if (action && target) {
    return `${prefix} ${action} Target: ${target}`;
  }
  return `${prefix} ${action || target}`;
}

function gateStatusRank(status) {
  return {
    blocked: 0,
    open: 1,
    guarded: 2,
    clear: 3,
  }[status] ?? 9;
}

function rolePathSet(data, role) {
  return new Set((data?.nodes || []).filter((node) => node.role === role).map((node) => node.path).sort((a, b) => a.localeCompare(b)));
}

function sortedDifference(a, b) {
  return [...a].filter((path) => !b.has(path)).sort((left, right) => left.localeCompare(right));
}

function sortedIntersection(a, b) {
  return [...a].filter((path) => b.has(path)).sort((left, right) => left.localeCompare(right));
}

function sortedDomains(data, paths) {
  const nodeByPath = new Map((data?.nodes || []).map((node) => [node.path, node]));
  return [...new Set(paths.map((path) => nodeByPath.get(path)?.organ || nodeByPath.get(path)?.module || path.split("/")[0] || "root"))].sort((a, b) => a.localeCompare(b));
}

function spreadClass(data) {
  const changed = data?.summary?.directlyChangedFiles ?? (data?.nodes || []).filter((node) => node.role === "changed").length;
  const impacted = data?.summary?.indirectlyImpactedFiles ?? (data?.nodes || []).filter((node) => node.role === "impacted").length;
  const repoFiles = data?.summary?.repoFiles || data?.nodes?.length || 1;
  const ratio = impacted / Math.max(repoFiles, 1);
  if (ratio > 0.18 || impacted > Math.max(changed * 4, 3)) {
    return "systemic";
  }
  if (impacted > 0) {
    return "regional";
  }
  return "local";
}

function compareSpread(previousSpread, currentSpread) {
  const rank = { local: 0, regional: 1, systemic: 2 };
  const delta = (rank[currentSpread] ?? 0) - (rank[previousSpread] ?? 0);
  if (delta > 0) {
    return "widening";
  }
  if (delta < 0) {
    return "narrowing";
  }
  return "steady";
}

function timelineShiftLabel({ previousData, newMutations, newImpact, recovered, sustained, spreadTrend, currentSpread }) {
  if (!previousData) {
    return `${titleCase(currentSpread)} baseline`;
  }
  if (spreadTrend === "widening") {
    return "Impact widening";
  }
  if (spreadTrend === "narrowing") {
    return "Impact narrowing";
  }
  if (newMutations.length || newImpact.length) {
    return "New affected tissue";
  }
  if (recovered.length && !sustained.length) {
    return "Tissue recovered";
  }
  return "Shape steady";
}

function timelineShiftDetail({ newMutations, newImpact, recovered, sustained, changedDomains, currentSpread }) {
  const parts = [];
  if (newMutations.length) {
    parts.push(`${newMutations.length} new mutation${newMutations.length === 1 ? "" : "s"}`);
  }
  if (newImpact.length) {
    parts.push(`${newImpact.length} newly affected`);
  }
  if (recovered.length) {
    parts.push(`${recovered.length} recovered`);
  }
  if (!parts.length) {
    parts.push(`${sustained.length} sustained active cell${sustained.length === 1 ? "" : "s"}`);
  }
  const domainText = changedDomains.length ? ` across ${changedDomains.slice(0, 3).join(", ")}${changedDomains.length > 3 ? ` +${changedDomains.length - 3}` : ""}` : "";
  return `${parts.join(" / ")}${domainText}; ${currentSpread} spread.`;
}

function titleCase(value) {
  const text = String(value || "");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

function shortSha(value) {
  return String(value || "").slice(0, 12);
}

function formatPathList(paths, limit = 5) {
  const values = [...(paths || [])].filter(Boolean).sort((a, b) => String(a).localeCompare(String(b)));
  if (!values.length) {
    return "none";
  }
  const shown = values.slice(0, limit).join(", ");
  return values.length > limit ? `${shown} +${values.length - limit}` : shown;
}

export function buildCellReviewNote({ path, status, action, trace = null, structuralReason = null, reviewSource = null, reviewDecision = null, routeStep = null, approvalGates = [], checklist = [], sourceUrl = null, testLinks = [], needsAttention = false }) {
  const lines = [
    `Review cell: ${path}`,
    `Status: ${status || "unknown"}`,
    `Concern: ${needsAttention ? "yes" : "no"}`,
    `Action: ${action || "Scan structural context"}`,
    `Mutation path: ${trace?.label || "No mutation path"}`,
  ];
  if (reviewDecision) {
    lines.push(`Decision: ${reviewDecision.label}${reviewDecision.nextAction ? ` - ${reviewDecision.nextAction}` : ""}`);
  }
  if (routeStep) {
    lines.push(`Route: ${routeStep.label} - ${routeStep.detail}`);
  }
  if (reviewSource) {
    lines.push(`Review source: ${reviewSource}`);
  }
  const gates = (approvalGates || []).filter(Boolean).slice(0, 3);
  if (gates.length) {
    lines.push("Approval gates:", ...gates.map((gate) => `- ${gate.label}: ${gate.status || "unknown"}${gate.detail ? ` - ${gate.detail}` : ""}`));
  }
  if (structuralReason) {
    lines.push(`Structure: ${structuralReason}`);
  }
  const checks = checklist.slice(0, 3);
  if (checks.length) {
    lines.push("Checks:", ...checks.map((check) => `- ${check}`));
  }
  if (sourceUrl) {
    lines.push(`Source: ${sourceUrl}`);
  }
  if (testLinks.length) {
    lines.push("Tests:", ...testLinks.slice(0, 3).map((test) => `- ${test.path}: ${test.url}`));
  }
  return lines.join("\n");
}

function conciseChecklist(item) {
  const checklist = item?.checklist?.length ? item.checklist : item?.node ? reviewChecklist(item.node, item.trace) : [];
  return checklist.slice(0, 2).join(" ");
}

export function githubFileUrl(data, path) {
  const sourceUrl = data?.meta?.sourceUrl;
  if (!sourceUrl || !path) {
    return null;
  }
  try {
    const url = new URL(sourceUrl);
    const match = url.pathname.match(/^\/([^/]+)\/([^/]+)\/commit\/([0-9a-fA-F]{7,40})\/?$/);
    if (!match) {
      return null;
    }
    return `${url.origin}/${match[1]}/${match[2]}/blob/${match[3]}/${encodePathSegments(path)}`;
  } catch {
    return null;
  }
}

export function githubFileLinks(data, paths = []) {
  return [...new Set(paths)]
    .map((path) => ({ path, url: githubFileUrl(data, path) }))
    .filter((item) => item.path && item.url)
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function reviewAction(node, trace = null) {
  if (!node) {
    return "Select a review cell";
  }
  if (node.fileRole === "config/build/CI" || node.fileRole === "dependency/lockfile") {
    return "Check control blast radius";
  }
  if (node.coverage?.status === "missing") {
    return "Find or add test coverage";
  }
  if ((node.dependentCount || 0) >= 5) {
    return "Inspect high-fanout callers";
  }
  if (node.riskTraits?.some((trait) => String(trait).includes("generated"))) {
    return "Verify generated source of truth";
  }
  if (trace?.status === "connected") {
    return "Follow dependency path";
  }
  if (node.role === "changed") {
    return "Review mutation diff first";
  }
  if (node.role === "impacted") {
    return "Confirm propagated behavior";
  }
  return "Scan structural context";
}

export function reviewRankReason(node, trace = null) {
  if (!node) {
    return "structural";
  }
  if (isControlSurface(node)) {
    return "control surface";
  }
  if (node.coverage?.status === "missing") {
    return "weak tests";
  }
  if ((node.dependentCount || 0) >= 5) {
    return "fanout";
  }
  if (node.role === "changed") {
    return "mutation";
  }
  if (trace?.status === "connected") {
    return `propagation D${trace.edges?.length || 0}`;
  }
  if (node.role === "impacted") {
    return "affected";
  }
  return "structural";
}

export function buildStructuralReviewReason(node, trace = null, data = null) {
  if (!node) {
    return "No selected cell.";
  }

  const imports = data?.edges?.filter((edge) => edge.source === node.path).map((edge) => edge.target).sort() || [];
  const importedBy = data?.edges?.filter((edge) => edge.target === node.path).map((edge) => edge.source).sort() || [];
  const parts = [];

  if (node.role === "changed") {
    parts.push(node.changedLines ? `mutation starts here with +${node.added || 0}/-${node.deleted || 0}` : "mutation starts here");
  } else if (trace?.status === "connected") {
    const via = trace.steps?.slice(1, 3).map((step) => step.path).join(" -> ");
    parts.push(`${trace.edges.length}-step dependency path from mutation${via ? ` through ${via}` : ""}`);
  } else if (node.role === "impacted") {
    parts.push(node.impactDepth ? `impact graph reaches this cell at depth ${node.impactDepth}` : "impact graph marks this cell affected");
  } else {
    parts.push("not directly in the mutation path");
  }

  if (isControlSurface(node)) {
    parts.push("control surface can alter behavior outside its folder");
  } else if ((node.dependentCount || importedBy.length) >= 5) {
    parts.push(`${node.dependentCount || importedBy.length} dependents make it structurally central`);
  } else if (importedBy.length) {
    parts.push(`${importedBy.length} caller${importedBy.length === 1 ? "" : "s"} can receive the change`);
  } else if (imports.length) {
    parts.push(`${imports.length} import${imports.length === 1 ? " defines" : "s define"} its local coupling`);
  }

  if (node.coverage?.status === "missing") {
    parts.push("no nearby test stabilizer");
  } else if (node.coverage?.relatedTests?.length) {
    parts.push(`${node.coverage.relatedTests.length} nearby test stabilizer${node.coverage.relatedTests.length === 1 ? "" : "s"}`);
  }

  return parts.slice(0, 3).join("; ") + ".";
}

export function reviewChecklist(node, trace = null) {
  if (!node) {
    return ["Select a file to inspect."];
  }

  const checks = [];
  if (node.role === "changed") {
    checks.push(node.changedLines ? `Read the diff size: +${node.added || 0} / -${node.deleted || 0}.` : "Read the mutation diff.");
  }
  if (isControlSurface(node)) {
    checks.push("Check whether control/config behavior changes outside this file.");
  }
  if (node.coverage?.status === "missing") {
    checks.push("Find the missing test surface before approving.");
  } else if (node.coverage?.status === "nearby" || node.coverage?.status === "changed") {
    checks.push("Use nearby tests to validate the mutation path.");
  } else if (node.isTest) {
    checks.push("Confirm the test protects the changed behavior.");
  }
  if ((node.dependentCount || 0) >= 5) {
    checks.push(`Sample callers: ${node.dependentCount} dependents make this shared tissue.`);
  }
  if (trace?.status === "connected") {
    checks.push(`Follow the ${trace.edges.length}-step dependency path back to the mutation.`);
  } else if (node.role === "impacted") {
    checks.push("Confirm why this affected cell is reached by the impact graph.");
  }
  if (node.riskTraits?.some((trait) => String(trait).includes("generated"))) {
    checks.push("Verify the generated source of truth, not only this file.");
  }

  if (!checks.length) {
    checks.push("Scan imports, callers, and nearby tests for unexpected coupling.");
  }
  return checks.slice(0, 4);
}

export function reviewBadges(node, trace = null) {
  if (!node) {
    return [];
  }

  const badges = [];
  if (node.role === "changed") {
    badges.push("mutation");
  }
  if (node.role === "impacted") {
    badges.push("affected");
  }
  if (isControlSurface(node)) {
    badges.push("control");
  }
  if (node.coverage?.status === "missing") {
    badges.push("weak tests");
  } else if (node.coverage?.status === "nearby" || node.coverage?.status === "changed") {
    badges.push("tested");
  }
  if ((node.dependentCount || 0) >= 5) {
    badges.push("fanout");
  }
  if (trace?.status === "connected") {
    badges.push(`D${trace.edges.length}`);
  }
  if (node.riskTraits?.some((trait) => String(trait).includes("generated"))) {
    badges.push("generated");
  }
  return [...new Set(badges)].slice(0, 4);
}

function encodePathSegments(path) {
  return String(path)
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function traceMutationPath(path, data, maxDepth = 6) {
  const nodes = data?.nodes || [];
  const edges = data?.edges || [];
  const changedPaths = nodes
    .filter((node) => node.role === "changed")
    .map((node) => node.path)
    .sort((a, b) => a.localeCompare(b));
  const knownPaths = new Set(nodes.map((node) => node.path));

  if (!path || !knownPaths.has(path)) {
    return emptyTrace("No selected file");
  }
  if (changedPaths.includes(path)) {
    return {
      status: "origin",
      label: "Mutation origin",
      nodes: [path],
      edges: [],
      steps: [{ path, relation: "changed here" }],
    };
  }
  if (!changedPaths.length) {
    return emptyTrace("No mutation source");
  }

  const graph = buildTraceGraph(edges, knownPaths);
  const queue = changedPaths.map((source) => ({
    path: source,
    nodes: [source],
    edges: [],
    steps: [{ path: source, relation: "mutation source" }],
  }));
  const seen = new Set(changedPaths);

  while (queue.length) {
    const current = queue.shift();
    if (current.nodes.length > maxDepth + 1) {
      continue;
    }

    const contacts = graph.get(current.path) || [];
    for (const contact of contacts) {
      if (seen.has(contact.path)) {
        continue;
      }

      const next = {
        path: contact.path,
        nodes: [...current.nodes, contact.path],
        edges: [...current.edges, { source: contact.source, target: contact.target, relation: contact.relation }],
        steps: [...current.steps, { path: contact.path, relation: contact.relation }],
      };

      if (contact.path === path) {
        return {
          status: "connected",
          label: `${next.edges.length} dependency step${next.edges.length === 1 ? "" : "s"} from mutation`,
          nodes: next.nodes,
          edges: next.edges,
          steps: next.steps,
        };
      }

      seen.add(contact.path);
      queue.push(next);
    }
  }

  return emptyTrace("No import path to mutation");
}

function queueTraceLabel(trace) {
  if (trace.status === "origin") {
    return "origin";
  }
  if (trace.status === "connected") {
    return `D${trace.edges.length}`;
  }
  return "unlinked";
}

function reviewHealthSignal(node) {
  if (!node) {
    return "unknown";
  }
  if (node.fileRole === "config/build/CI" || node.fileRole === "dependency/lockfile") {
    return "control";
  }
  if (node.coverage?.status === "missing") {
    return "weak tests";
  }
  if ((node.dependentCount || 0) >= 5) {
    return "fanout";
  }
  if (node.riskTraits?.length) {
    return "risk";
  }
  if (node.coverage?.status === "nearby" || node.coverage?.status === "changed") {
    return "covered";
  }
  return node.role === "changed" ? "changed" : "review";
}

function isControlSurface(node) {
  return node?.fileRole === "config/build/CI" || node?.fileRole === "dependency/lockfile";
}

function buildTraceGraph(edges, knownPaths) {
  const graph = new Map();
  const sortedEdges = [...edges]
    .filter((edge) => knownPaths.has(edge.source) && knownPaths.has(edge.target))
    .sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target) || String(a.kind || "").localeCompare(String(b.kind || "")));

  for (const edge of sortedEdges) {
    addContact(graph, edge.source, {
      path: edge.target,
      source: edge.source,
      target: edge.target,
      relation: edge.inferred ? "inferred import" : "imports",
    });
    addContact(graph, edge.target, {
      path: edge.source,
      source: edge.source,
      target: edge.target,
      relation: edge.inferred ? "inferred importer" : "imported by",
    });
  }

  for (const contacts of graph.values()) {
    contacts.sort((a, b) => relationRank(a.relation) - relationRank(b.relation) || a.path.localeCompare(b.path));
  }

  return graph;
}

function addContact(graph, path, contact) {
  if (!graph.has(path)) {
    graph.set(path, []);
  }
  graph.get(path).push(contact);
}

function relationRank(relation) {
  return {
    "imported by": 0,
    imports: 1,
    "inferred importer": 2,
    "inferred import": 3,
  }[relation] ?? 9;
}

function emptyTrace(label) {
  return {
    status: "none",
    label,
    nodes: [],
    edges: [],
    steps: [],
  };
}
