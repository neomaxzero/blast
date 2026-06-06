import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Activity, ChevronLeft, ChevronRight, ClipboardCheck, Copy, FolderGit2, FolderOpen, GitBranch, History, Layers3, Map as MapIcon, Pause, Play, RefreshCw, ScanSearch, Settings2, Target } from "lucide-react";
import { createOrganismScene, nodeHealthState, normalizeUnitSeparation } from "./organismScene.js";
import { buildApprovalReadout, buildApprovalReadoutNote, buildAttentionList, buildBlastRadiusSignal, buildCellReviewNote, buildDomainReviewCoverage, buildFilteredQueueBrief, buildInspectionTrailNote, buildResolvedList, buildReviewCompass, buildReviewCompletionAction, buildReviewConfidence, buildReviewDecision, buildReviewDecisionNote, buildReviewFocus, buildReviewGateNote, buildReviewGates, buildReviewHandoff, buildReviewHandoffPacket, buildReviewNextStep, buildReviewOutcome, buildReviewProgress, buildReviewProof, buildReviewProofNote, buildReviewQueue, buildReviewRoute, buildReviewRouteNote, buildReviewSessionSummary, buildReviewVerdict, buildReviewVerdictNote, buildStructuralReviewReason, buildTimelineFrameNote, buildTimelineShift, completeReviewItems, filterReviewItemsByRankReason, filterReviewQueue, githubFileLinks, githubFileUrl, hasReviewSession, rankReasonGroup, reviewAction, reviewChecklist, timelineCellSignal, traceMutationPath } from "./reviewIntelligence.js";
import { DEFAULT_VISUALIZATION_ALGORITHM, VISUALIZATION_ALGORITHMS, getVisualizationAlgorithm } from "./visualizationAlgorithms.js";

const DEFAULT_COMMIT_URL = "https://github.com/neomaxzero/cumbia/commit/bdb604bd61aaf27a9d479674aed530a0426b0fff";
const CONTROL_ICON = { className: "control-icon", size: 15, strokeWidth: 1.9, "aria-hidden": true };
const TIMELINE_ICON = { className: "control-icon", size: 16, strokeWidth: 2, "aria-hidden": true };
const RECENT_LOCAL_REPOS_KEY = "pr-impact-map:recent-local-repos";

export function OrganismPage({ data, scope, visualization, setScope, setVisualization }) {
  const canvasRef = useRef(null);
  const sceneRef = useRef(null);
  const currentDataRef = useRef(data);
  const transitionFromDataRef = useRef(null);
  const autoAnalyzeStartedRef = useRef(false);
  const hydratedReviewKeyRef = useRef("");
  const [currentData, setCurrentData] = useState(data);
  const [commitUrl, setCommitUrl] = useState(DEFAULT_COMMIT_URL);
  const [analysisMode, setAnalysisMode] = useState("github");
  const [branchRef, setBranchRef] = useState("main");
  const [historyLimit, setHistoryLimit] = useState(8);
  const [analysisState, setAnalysisState] = useState({ kind: "idle", message: "" });
  const [markdownSummary, setMarkdownSummary] = useState("");
  const [isMarkdownOpen, setIsMarkdownOpen] = useState(false);
  const [localPath, setLocalPath] = useState("");
  const [localBrowser, setLocalBrowser] = useState(null);
  const [localRepo, setLocalRepo] = useState(null);
  const [localRefs, setLocalRefs] = useState(null);
  const [localBaseRef, setLocalBaseRef] = useState("");
  const [localHeadRef, setLocalHeadRef] = useState("");
  const [recentLocalRepos, setRecentLocalRepos] = useState(() => readRecentLocalRepos());
  const [timeline, setTimeline] = useState({ frames: [], index: 0, meta: null });
  const [isPlaying, setIsPlaying] = useState(false);
  const [isAutoRotationPaused, setIsAutoRotationPaused] = useState(false);
  const [unitSeparationDraft, setUnitSeparationDraft] = useState(1);
  const [unitSeparation, setUnitSeparation] = useState(1);
  const isAutoRotationPausedRef = useRef(isAutoRotationPaused);
  const [activeLegendFilter, setActiveLegendFilter] = useState(null);
  const [selectedNode, setSelectedNode] = useState(() => firstReviewNode(data));
  const [inspectedPaths, setInspectedPaths] = useState(() => new Set());
  const [attentionPaths, setAttentionPaths] = useState(() => new Set());
  const [resolvedAttentionPaths, setResolvedAttentionPaths] = useState(() => new Set());
  const [copyState, setCopyState] = useState("idle");
  const [reviewFeedback, setReviewFeedback] = useState("");
  const [reviewFilter, setReviewFilter] = useState("all");
  const [rankReasonFilter, setRankReasonFilter] = useState("all");
  const [mobilePanel, setMobilePanel] = useState("map");
  const [inspectionTrail, setInspectionTrail] = useState(() => [firstReviewNode(data)?.path].filter(Boolean));
  const activeScope = scope === "full" || scope === "impact" || scope === "health" ? scope : currentData.meta.organismScope || "impact";
  const activeVisualization = visualization || DEFAULT_VISUALIZATION_ALGORITHM;
  const visualizationAlgorithm = getVisualizationAlgorithm(activeVisualization);
  const unitSeparationDraftValue = normalizeUnitSeparation(unitSeparationDraft);
  const unitSeparationValue = normalizeUnitSeparation(unitSeparation);
  const unitSeparationLabel = `${unitSeparationDraftValue.toFixed(2)}x`;
  const isAtlas = activeScope === "full";
  const isHealth = activeScope === "health";
  const isLoading = analysisState.kind === "loading";
  const hasTimeline = timeline.frames.length > 0;
  const activeFrame = hasTimeline ? timeline.frames[timeline.index] : null;
  const previousFrame = hasTimeline && timeline.index > 0 ? timeline.frames[timeline.index - 1] : null;
  const timelineShift = hasTimeline ? buildTimelineShift(previousFrame?.data || null, currentData) : null;
  const viewLabel = isAtlas ? "cell atlas" : isHealth ? "health tissue" : "mutation impact";
  const selectedContext = selectedNode ? buildNodeContext(selectedNode, currentData, timelineShift) : null;
  const isProteinFold = visualizationAlgorithm.id === "protein-fold";
  const reviewBrief = buildReviewBrief(currentData);
  const reviewQueue = buildReviewQueue(currentData);
  const reviewFocus = buildReviewFocus(currentData, reviewQueue);
  const blastRadius = buildBlastRadiusSignal(currentData);
  const domainCoverage = buildDomainReviewCoverage(reviewFocus.domainSlices, inspectedPaths, attentionPaths);
  const validAttentionPaths = new Set((currentData.nodes || []).map((node) => node.path));
  const reviewStorageKey = reviewSessionKey(currentData);
  const reviewProgress = buildReviewProgress(reviewQueue, inspectedPaths, attentionPaths, validAttentionPaths, resolvedAttentionPaths);
  const baseVisibleReviewQueue = filterReviewQueue(reviewQueue, inspectedPaths, attentionPaths, reviewFilter);
  const attentionList = buildAttentionList(reviewQueue, attentionPaths, currentData);
  const resolvedList = buildResolvedList(reviewQueue, resolvedAttentionPaths, attentionPaths, currentData);
  const visibleReviewItems = filterReviewItemsByRankReason(reviewFilter === "flagged" ? attentionList : baseVisibleReviewQueue, rankReasonFilter);
  const reviewCompletionAction = buildReviewCompletionAction({ reviewFilter, rankReasonFilter, visibleItems: visibleReviewItems, queue: reviewQueue, domainSlices: reviewFocus.domainSlices, inspectedPaths });
  const rankReasonFilters = buildRankReasonFilterOptions(reviewQueue, attentionList);
  const reviewFilterCounts = {
    all: reviewQueue.length,
    remaining: filterReviewQueue(reviewQueue, inspectedPaths, attentionPaths, "remaining").length,
    flagged: attentionList.length,
  };
  const reviewOutcome = buildReviewOutcome(reviewProgress);
  const reviewConfidence = buildReviewConfidence(reviewProgress, reviewFocus);
  const reviewGates = buildReviewGates(reviewProgress, reviewFocus, { flaggedPath: attentionList[0]?.path, nextPath: reviewProgress.nextPath });
  const reviewRoute = buildReviewRoute({ data: currentData, queue: reviewQueue, focus: reviewFocus, progress: reviewProgress, attentionList, inspectedPaths });
  const nextReviewItem = reviewQueue.find((item) => item.path === reviewProgress.nextPath) || null;
  const reviewDecision = buildReviewDecision({ progress: reviewProgress, focus: reviewFocus, outcome: reviewOutcome, confidence: reviewConfidence, attentionList, nextItem: nextReviewItem });
  const reviewDecisionSourceUrl = githubFileUrl(currentData, reviewDecision.samplePath);
  const approvalReadout = buildApprovalReadout({ decision: reviewDecision, gates: reviewGates, domainCoverage, confidence: reviewConfidence });
  const reviewProof = buildReviewProof({ route: reviewRoute, gates: reviewGates, domainCoverage, approvalReadout });
  const reviewVerdict = buildReviewVerdict({ focus: reviewFocus, blastRadius, progress: reviewProgress, approvalReadout, proof: reviewProof, domainCoverage });
  const reviewVerdictSourceUrl = githubFileUrl(currentData, reviewVerdict.targetPath);
  const reviewNextStep = buildReviewNextStep({ decision: reviewDecision, nextItem: nextReviewItem, attentionList, gates: reviewGates, domainCoverage });
  const reviewCompass = buildReviewCompass({ verdict: reviewVerdict, nextStep: reviewNextStep, progress: reviewProgress });
  const reviewHandoff = buildReviewHandoff(reviewProgress, reviewOutcome, attentionList);
  const reviewCompletion = reviewProgress.total ? Math.round((reviewProgress.inspected / reviewProgress.total) * 100) : 0;
  const hasSavedReviewSession = hasReviewSession(reviewProgress);
  const repositoryLabel = currentData.meta.repository || repositoryNameFromUrl(currentData.meta.sourceUrl) || "neomaxzero/cumbia-mapper";
  const selectedNeedsAttention = selectedContext ? attentionPaths.has(selectedContext.path) : false;
  const selectedInspected = selectedContext ? inspectedPaths.has(selectedContext.path) : false;
  const selectedReviewItem = selectedContext ? reviewQueue.find((item) => item.path === selectedContext.path) : null;
  const selectedQueueState = selectedContext ? reviewQueueState(selectedContext.path, inspectedPaths, attentionPaths, resolvedAttentionPaths, Boolean(selectedReviewItem)) : "open";
  const selectedQueueLabel = selectedReviewItem ? `#${selectedReviewItem.rank} / ${selectedQueueState}` : selectedContext ? `not ranked / ${selectedQueueState}` : "";
  const selectedIsDecisionTarget = Boolean(selectedContext && reviewDecision.samplePath === selectedContext.path);
  const selectedDecisionDetail = selectedIsDecisionTarget ? `${reviewDecision.label}: ${reviewDecision.nextAction}` : null;
  const selectedIsNextStep = Boolean(selectedContext && reviewNextStep.path === selectedContext.path);
  const selectedIsProofTarget = Boolean(selectedContext && reviewProof.targetPath === selectedContext.path);
  const selectedProofDetail = selectedIsProofTarget ? `${reviewProof.label}: ${reviewProof.detail}` : null;
  const selectedIsVerdictTarget = Boolean(selectedContext && reviewVerdict.targetPath === selectedContext.path);
  const selectedVerdictDetail = selectedIsVerdictTarget ? `${reviewVerdict.label}: ${reviewVerdict.detail}` : null;
  const selectedGateMatches = selectedContext ? reviewGates.filter((gate) => gate.samplePath === selectedContext.path) : [];
  const selectedNextReviewItem = selectedContext ? nextReviewItemAfter(selectedContext.path, reviewQueue, inspectedPaths) : null;
  const selectedReviewSource = selectedContext ? reviewSourceForPath(selectedContext.path, reviewGates, reviewFocus.domainSlices) : null;
  isAutoRotationPausedRef.current = isAutoRotationPaused;
  currentDataRef.current = currentData;

  useEffect(() => {
    if (!canvasRef.current) {
      return undefined;
    }

    const scene = createOrganismScene({
      canvas: canvasRef.current,
      data: currentData,
      scope: activeScope,
      visualization: activeVisualization,
      onSelectNode: inspectNode,
      isAutoRotationPaused: isAutoRotationPausedRef.current,
      transitionFromData: transitionFromDataRef.current,
      unitSeparation: unitSeparationValue,
    });
    transitionFromDataRef.current = null;
    sceneRef.current = scene;

    return () => {
      sceneRef.current = null;
      scene.dispose();
    };
  }, [currentData, activeScope, activeVisualization, unitSeparationValue]);

  useEffect(() => {
    const nextUnitSeparation = normalizeUnitSeparation(unitSeparationDraft);
    const timeout = window.setTimeout(() => {
      setUnitSeparation(nextUnitSeparation);
    }, 180);
    return () => window.clearTimeout(timeout);
  }, [unitSeparationDraft]);

  useEffect(() => {
    sceneRef.current?.setAutoRotationPaused(isAutoRotationPaused);
  }, [isAutoRotationPaused]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pr-impact-map:legend-highlight", { detail: { filter: activeLegendFilter } }));
    return () => {
      window.dispatchEvent(new CustomEvent("pr-impact-map:legend-highlight", { detail: { filter: null } }));
    };
  }, [activeLegendFilter, activeScope, currentData]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pr-impact-map:selected-highlight", { detail: { path: selectedContext?.path || null } }));
    return () => {
      window.dispatchEvent(new CustomEvent("pr-impact-map:selected-highlight", { detail: { path: null } }));
    };
  }, [selectedContext?.path, currentData]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pr-impact-map:decision-highlight", { detail: { path: reviewDecision.samplePath || null, status: reviewDecision.status } }));
    return () => {
      window.dispatchEvent(new CustomEvent("pr-impact-map:decision-highlight", { detail: { path: null, status: null } }));
    };
  }, [reviewDecision.samplePath, reviewDecision.status, currentData]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pr-impact-map:path-highlight", { detail: selectedContext?.trace || null }));
    return () => {
      window.dispatchEvent(new CustomEvent("pr-impact-map:path-highlight", { detail: null }));
    };
  }, [selectedContext?.path, currentData]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pr-impact-map:attention-highlight", { detail: [...attentionPaths].sort() }));
    return () => {
      window.dispatchEvent(new CustomEvent("pr-impact-map:attention-highlight", { detail: [] }));
    };
  }, [attentionPaths, currentData]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("pr-impact-map:review-state", {
        detail: {
          inspected: [...inspectedPaths].sort(),
          resolved: [...resolvedAttentionPaths].sort(),
          nextPath: reviewProgress.nextPath || null,
          proofPath: reviewProof.targetPath || null,
          proofStatus: reviewProof.status || null,
          verdictPath: reviewVerdict.targetPath || null,
          verdictStatus: reviewVerdict.status || null,
        },
      }),
    );
    return () => {
      window.dispatchEvent(new CustomEvent("pr-impact-map:review-state", { detail: { inspected: [], resolved: [], nextPath: null, proofPath: null, proofStatus: null, verdictPath: null, verdictStatus: null } }));
    };
  }, [inspectedPaths, resolvedAttentionPaths, reviewProgress.nextPath, reviewProof.targetPath, reviewProof.status, reviewVerdict.targetPath, reviewVerdict.status, currentData]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pr-impact-map:timeline-highlight", { detail: timelineShift }));
    return () => {
      window.dispatchEvent(new CustomEvent("pr-impact-map:timeline-highlight", { detail: null }));
    };
  }, [timelineShift, currentData]);

  useLayoutEffect(() => {
    const saved = readReviewSession(reviewStorageKey, currentData.nodes?.map((node) => node.path) || []);
    const validPaths = new Set(currentData.nodes?.map((node) => node.path) || []);
    setInspectedPaths(saved.inspectedPaths);
    setAttentionPaths(saved.attentionPaths);
    setResolvedAttentionPaths(saved.resolvedAttentionPaths);
    setInspectionTrail((previous) => {
      const filtered = previous.filter((path) => validPaths.has(path));
      const selectedPath = firstReviewNode(currentData)?.path;
      return filtered.length ? filtered : [selectedPath].filter(Boolean);
    });
    setCopyState("idle");
    setReviewFeedback("");
    hydratedReviewKeyRef.current = reviewStorageKey;
  }, [reviewStorageKey]);

  useEffect(() => {
    if (hydratedReviewKeyRef.current !== reviewStorageKey) {
      return;
    }
    writeReviewSession(reviewStorageKey, inspectedPaths, attentionPaths, resolvedAttentionPaths);
  }, [reviewStorageKey, inspectedPaths, attentionPaths, resolvedAttentionPaths]);

  useEffect(() => {
    if (copyState === "idle") {
      return undefined;
    }
    const timeout = window.setTimeout(() => setCopyState("idle"), 1600);
    return () => window.clearTimeout(timeout);
  }, [copyState]);

  useEffect(() => {
    if (!reviewFeedback) {
      return undefined;
    }
    const timeout = window.setTimeout(() => setReviewFeedback(""), 1800);
    return () => window.clearTimeout(timeout);
  }, [reviewFeedback]);

  useEffect(() => {
    function handleReviewShortcut(event) {
      if (!selectedContext || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTextEntryTarget(event.target)) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "r") {
        event.preventDefault();
        toggleInspected(selectedContext.path);
      } else if (key === "f") {
        event.preventDefault();
        toggleAttention(selectedContext.path);
      } else if (key === "n" && selectedReviewItem && selectedNextReviewItem) {
        event.preventDefault();
        markReviewedAndAdvance(selectedContext.path);
      } else if (key === "c") {
        event.preventDefault();
        copySelectedCellNote();
      }
    }

    window.addEventListener("keydown", handleReviewShortcut);
    return () => window.removeEventListener("keydown", handleReviewShortcut);
  }, [selectedContext, selectedReviewItem, selectedNextReviewItem, inspectedPaths, attentionPaths, reviewQueue]);

  useEffect(() => {
    if (!isPlaying || timeline.frames.length < 2) {
      return undefined;
    }

    const id = window.setInterval(() => {
      setTimeline((previous) => {
        const nextIndex = previous.index + 1;
        if (nextIndex >= previous.frames.length) {
          setIsPlaying(false);
          return previous;
        }
        const nextFrame = previous.frames[nextIndex];
        transitionFromDataRef.current = currentDataRef.current;
        setCurrentData(nextFrame.data);
        setSelectedNode(firstReviewNode(nextFrame.data));
        return { ...previous, index: nextIndex };
      });
    }, 1200);

    return () => window.clearInterval(id);
  }, [isPlaying, timeline.frames.length]);

  useEffect(() => {
    if (autoAnalyzeStartedRef.current || !isSampleData(currentData)) {
      return;
    }
    autoAnalyzeStartedRef.current = true;
    analyzeCommit(DEFAULT_COMMIT_URL);
  }, []);

  useEffect(() => {
    loadLocalBrowse();
  }, []);

  async function handleCommitSubmit(event) {
    event.preventDefault();
    const url = commitUrl.trim();
    if (!url) {
      setAnalysisState({ kind: "error", message: "Paste a GitHub repo or commit URL first." });
      return;
    }

    analyzeCommit(url);
  }

  function handleUnitSeparationChange(event) {
    setUnitSeparationDraft(normalizeUnitSeparation(event.target.value));
  }

  function resetUnitSeparation() {
    setUnitSeparationDraft(1);
    setUnitSeparation(1);
  }

  async function analyzeCommit(url) {
    setAnalysisState({ kind: "loading", message: "Cloning and mapping impact..." });
    try {
      const response = await fetch("/api/analyze-commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, maxDepth: currentData.meta.maxDepth || 2, scope: activeScope }),
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(payload.error || "Commit analysis failed.");
      }
      if (!payload.data) {
        throw new Error("Analyzer returned no impact data.");
      }

      transitionFromDataRef.current = null;
      setCurrentData(payload.data);
      setMarkdownSummary(payload.markdown || "");
      setIsMarkdownOpen(Boolean(payload.markdown));
      setTimeline({ frames: [], index: 0, meta: null });
      setIsPlaying(false);
      setSelectedNode(firstReviewNode(payload.data));
      const cacheLabel = payload.data.meta.cache?.hit ? "cached clone" : "new clone";
      setAnalysisState({
        kind: "success",
        message: `${payload.data.meta.repository || "Repository"} mapped in ${Math.round((payload.data.meta.durationMs || 0) / 1000)}s · ${cacheLabel}.`,
      });
    } catch (error) {
      const isConnectionError = error instanceof TypeError;
      setAnalysisState({
        kind: "error",
        message: isConnectionError ? `${error.message || "Analysis failed"} Analyzer is not connected.` : error.message || "Analysis failed.",
      });
    }
  }

  async function handleHistorySubmit(event) {
    event.preventDefault();
    const url = commitUrl.trim();
    const branch = branchRef.trim();
    if (!url || !branch) {
      setAnalysisState({ kind: "error", message: "Paste a repo or commit URL and branch/ref first." });
      return;
    }

    const maxCommits = Math.max(2, Math.min(Number.parseInt(String(historyLimit), 10) || 8, 20));
    setIsPlaying(false);
    setAnalysisState({ kind: "loading", message: `Mapping ${maxCommits} first-parent mutations...` });

    try {
      const response = await fetch("/api/analyze-history", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, branch, maxCommits, maxDepth: currentData.meta.maxDepth || 2, scope: activeScope }),
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(payload.error || "History analysis failed.");
      }
      if (!payload.frames?.length) {
        throw new Error("Analyzer returned no timeline frames.");
      }

      const frames = payload.frames;
      transitionFromDataRef.current = null;
      setTimeline({ frames, index: 0, meta: payload.meta || null });
      setCurrentData(frames[0].data);
      setSelectedNode(firstReviewNode(frames[0].data));
      setAnalysisState({
        kind: "success",
        message: `${payload.meta?.repository || "Repository"} history mapped: ${frames.length} mutations in ${Math.round((payload.meta?.durationMs || 0) / 1000)}s.`,
      });
    } catch (error) {
      setAnalysisState({
        kind: "error",
        message: `${error.message || "Timeline failed"} Try fewer steps or another branch.`,
      });
    }
  }

  async function loadLocalBrowse(path) {
    try {
      const params = new URLSearchParams();
      if (path) {
        params.set("path", path);
      }
      const response = await fetch(`/api/local/browse${params.size ? `?${params}` : ""}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "Could not browse local folders.");
      }
      setLocalBrowser(payload);
      if (!localPath) {
        setLocalPath(payload.path || "");
      }
    } catch (error) {
      setAnalysisState({ kind: "error", message: error.message || "Local folder browser failed." });
    }
  }

  async function handleLocalPathSubmit(event) {
    event.preventDefault();
    if (!localPath.trim()) {
      setAnalysisState({ kind: "error", message: "Choose a local repository folder first." });
      return;
    }
    await selectLocalRepository(localPath.trim());
  }

  async function selectLocalRepository(path) {
    setAnalysisState({ kind: "loading", message: "Reading local repository..." });
    try {
      const response = await fetch(`/api/local/refs?${new URLSearchParams({ repoPath: path })}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "That folder is not a git repository.");
      }
      setLocalRepo(payload.repo);
      setLocalRefs(payload.refs);
      setLocalPath(payload.repo.path);
      setLocalBaseRef(payload.defaults?.base || "");
      setLocalHeadRef(payload.defaults?.head || "HEAD");
      const recent = rememberRecentLocalRepo(payload.repo);
      setRecentLocalRepos(recent);
      setAnalysisState({ kind: "success", message: `${payload.repo.name} selected. Choose refs and map.` });
    } catch (error) {
      setLocalRepo(null);
      setLocalRefs(null);
      setAnalysisState({ kind: "error", message: error.message || "Could not read local repository." });
    }
  }

  async function handleLocalAnalyze(event) {
    event.preventDefault();
    if (!localRepo?.path || !localBaseRef || !localHeadRef) {
      setAnalysisState({ kind: "error", message: "Select a local repo plus base and head refs." });
      return;
    }
    setAnalysisState({ kind: "loading", message: "Mapping local repository impact..." });
    try {
      const response = await fetch("/api/analyze-local", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repoPath: localRepo.path, base: localBaseRef, head: localHeadRef, maxDepth: currentData.meta.maxDepth || 2, scope: activeScope }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "Local analysis failed.");
      }
      if (!payload.data) {
        throw new Error("Analyzer returned no impact data.");
      }

      transitionFromDataRef.current = null;
      setCurrentData(payload.data);
      setMarkdownSummary(payload.markdown || "");
      setIsMarkdownOpen(Boolean(payload.markdown));
      setTimeline({ frames: [], index: 0, meta: null });
      setIsPlaying(false);
      setSelectedNode(firstReviewNode(payload.data));
      setAnalysisState({
        kind: "success",
        message: `${payload.data.meta.repository || localRepo.name} mapped in ${Math.round((payload.data.meta.durationMs || 0) / 1000)}s. Local only.`,
      });
    } catch (error) {
      setAnalysisState({ kind: "error", message: error.message || "Local analysis failed." });
    }
  }

  function selectTimelineFrame(index) {
    const nextIndex = Math.max(0, Math.min(index, timeline.frames.length - 1));
    const frame = timeline.frames[nextIndex];
    if (!frame) {
      return;
    }
    setIsPlaying(false);
    transitionFromDataRef.current = currentDataRef.current;
    setTimeline((previous) => ({ ...previous, index: nextIndex }));
    setCurrentData(frame.data);
    setSelectedNode(firstReviewNode(frame.data));
  }

  function toggleTimelinePlayback() {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (timeline.index >= timeline.frames.length - 1) {
      selectTimelineFrame(0);
    }
    setIsPlaying(true);
  }

  function stepTimeline(offset) {
    selectTimelineFrame(timeline.index + offset);
  }

  function inspectNode(node) {
    if (!node) {
      return;
    }
    setSelectedNode(node);
    rememberInspectionPath(node.path);
  }

  function selectReviewNode(node, feedback = "Inspecting review target") {
    inspectNode(node);
    if (node?.path) {
      setReviewFeedback(feedback);
    }
    if (window.matchMedia("(max-width: 760px)").matches) {
      setMobilePanel("inspect");
    }
  }

  function selectNodeByPath(path, feedback = "Inspecting cell") {
    if (!path) {
      return;
    }
    const node = currentData.nodes?.find((candidate) => candidate.path === path);
    if (node) {
      selectReviewNode(node, feedback);
      setReviewFeedback(feedback);
    }
  }

  function rememberInspectionPath(path) {
    if (!path) {
      return;
    }
    setInspectionTrail((previous) => [path, ...previous.filter((item) => item !== path)].slice(0, 6));
  }

  function selectNextReviewNode() {
    const next = reviewQueue.find((item) => item.path === reviewProgress.nextPath);
    if (next?.node) {
      selectReviewNode(next.node);
    }
  }

  function selectDomainSlice(slice) {
    if (!slice?.samplePath) {
      return;
    }
    selectNodeByPath(slice.samplePath, `Inspecting ${slice.domain}`);
  }

  function selectReviewGate(gate) {
    if (!gate?.samplePath) {
      return;
    }
    selectNodeByPath(gate.samplePath, `Inspecting ${gate.label}`);
  }

  function selectReviewRouteStep(step) {
    if (!step?.samplePath) {
      return;
    }
    selectNodeByPath(step.samplePath, `Review route: ${step.label}`);
  }

  function selectReviewDecision() {
    if (!reviewDecision.samplePath) {
      return;
    }
    selectNodeByPath(reviewDecision.samplePath, reviewDecision.label);
  }

  function selectReviewCompass() {
    if (!reviewCompass.path) {
      setMobilePanel("review");
      return;
    }
    selectNodeByPath(reviewCompass.path, reviewCompass.label);
    if (window.matchMedia("(max-width: 760px)").matches) {
      setMobilePanel("inspect");
    }
  }

  function selectTimelineReviewPath(path) {
    selectNodeByPath(path, "Inspecting timeline shift");
  }

  function toggleAttention(path) {
    if (!path) {
      return;
    }
    const willAdd = !attentionPaths.has(path);
    setAttentionPaths((previous) => {
      const next = new Set(previous);
      if (next.has(path)) {
        next.delete(path);
        setReviewFeedback("Attention cleared");
      } else {
        next.add(path);
        setReviewFeedback("Flagged and saved");
        setResolvedAttentionPaths((previousResolved) => {
          const resolved = new Set(previousResolved);
          resolved.delete(path);
          return resolved;
        });
      }
      return next;
    });
    if (willAdd) {
      setInspectedPaths((previous) => {
        const next = new Set(previous);
        next.add(path);
        return next;
      });
    }
  }

  function toggleInspected(path) {
    if (!path) {
      return;
    }
    setInspectedPaths((previous) => {
      const next = new Set(previous);
      if (next.has(path)) {
        next.delete(path);
        setReviewFeedback("Marked unreviewed");
      } else {
        next.add(path);
        setReviewFeedback("Marked reviewed");
      }
      return next;
    });
  }

  function markReviewedAndAdvance(path) {
    if (!path) {
      return;
    }
    const nextItem = nextReviewItemAfter(path, reviewQueue, inspectedPaths);
    setInspectedPaths((previous) => {
      const next = new Set(previous);
      next.add(path);
      return next;
    });
    setReviewFeedback(nextItem ? "Marked reviewed; next selected" : "Review pass saved");
    if (nextItem?.node) {
      selectReviewNode(nextItem.node);
    }
  }

  function resolveFlagAndAdvance(path) {
    if (!path) {
      return;
    }
    const nextItem = nextReviewItemAfter(path, reviewQueue, inspectedPaths);
    setAttentionPaths((previous) => {
      const next = new Set(previous);
      next.delete(path);
      return next;
    });
    setResolvedAttentionPaths((previous) => {
      const next = new Set(previous);
      next.add(path);
      return next;
    });
    setInspectedPaths((previous) => {
      const next = new Set(previous);
      next.add(path);
      return next;
    });
    setReviewFeedback(nextItem ? "Flag resolved; next selected" : "Flag resolved");
    if (nextItem?.node) {
      selectReviewNode(nextItem.node);
    }
  }

  async function copyReviewHandoff() {
    const nextItem = reviewQueue.find((item) => item.path === reviewProgress.nextPath) || null;
    const text = buildReviewHandoffPacket({ handoff: reviewHandoff, outcome: reviewOutcome, verdict: reviewVerdict, decision: reviewDecision, approvalReadout, proof: reviewProof, confidence: reviewConfidence, gates: reviewGates, route: reviewRoute, domainSlices: reviewFocus.domainSlices, domainCoverage, attentionList, resolvedList, nextItem, nextStep: reviewNextStep });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  async function copyReviewSummary() {
    const text = buildReviewSessionSummary({ progress: reviewProgress, outcome: reviewOutcome, verdict: reviewVerdict, approvalReadout, proof: reviewProof, domainCoverage, nextStep: reviewNextStep, route: reviewRoute, attentionList, resolvedList, sourceUrl: currentData.meta?.sourceUrl });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Summary copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyReviewDecision() {
    const text = buildReviewDecisionNote({ decision: reviewDecision, sourceUrl: currentData.meta?.sourceUrl, targetUrl: reviewDecisionSourceUrl });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Decision copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyReviewVerdict() {
    const text = buildReviewVerdictNote({ verdict: reviewVerdict, approvalReadout, proof: reviewProof, sourceUrl: currentData.meta?.sourceUrl, targetUrl: reviewVerdictSourceUrl });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Verdict copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyApprovalReadout() {
    const text = buildApprovalReadoutNote({ approvalReadout, sourceUrl: currentData.meta?.sourceUrl });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Approval copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyReviewProof() {
    const text = buildReviewProofNote({ proof: reviewProof, route: reviewRoute, gates: reviewGates, sourceUrl: currentData.meta?.sourceUrl });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Proof copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyReviewGates() {
    const text = buildReviewGateNote({ gates: reviewGates, sourceUrl: currentData.meta?.sourceUrl, targetLinks: (path) => githubFileUrl(currentData, path) });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Gates copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyReviewRoute() {
    const text = buildReviewRouteNote({ route: reviewRoute, sourceUrl: currentData.meta?.sourceUrl, targetLinks: (path) => githubFileUrl(currentData, path) });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Route copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copySelectedCellNote() {
    if (!selectedContext) {
      return;
    }
    const text = buildCellReviewNote({
      path: selectedContext.path,
      status: selectedQueueLabel || selectedContext.status,
      action: selectedContext.action,
      trace: selectedContext.trace,
      structuralReason: selectedContext.structuralReason,
      reviewSource: selectedReviewSource,
      reviewDecision,
      routeStep: reviewRouteStepForPath(selectedContext.path, reviewRoute),
      approvalGates: selectedGateMatches,
      checklist: selectedContext.checklist,
      sourceUrl: selectedContext.sourceUrl,
      testLinks: selectedContext.testLinks,
      needsAttention: selectedNeedsAttention,
    });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Cell note copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyTimelineFrameNote() {
    const text = buildTimelineFrameNote({ frame: activeFrame, shift: timelineShift, sourceUrl: currentData.meta?.sourceUrl });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Frame note copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyMarkdownSummary() {
    if (!markdownSummary) {
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdownSummary);
      } else {
        fallbackCopyText(markdownSummary);
      }
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  async function copyInspectionTrailNote() {
    const text = buildInspectionTrailNote({ trail: inspectionTrail, selectedPath: selectedContext?.path, sourceUrl: currentData.meta?.sourceUrl });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Trail note copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  async function copyFilteredQueueBrief() {
    const activeCause = rankReasonFilters.find((item) => item.value === rankReasonFilter)?.label || "All causes";
    const label = `${activeCause} queue`;
    const text = buildFilteredQueueBrief({ label, items: visibleReviewItems, sourceUrl: currentData.meta?.sourceUrl });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopyText(text);
      }
      setReviewFeedback("Queue brief copied");
    } catch {
      setReviewFeedback("Copy failed");
    }
  }

  function markPrimaryReviewAction() {
    setInspectedPaths((previous) => completeReviewItems(reviewCompletionAction.items, previous));
    setReviewFeedback(reviewCompletionAction.feedback);
  }

  function markVisibleReviewed() {
    if (reviewCompletionAction.disabled) {
      setReviewFeedback(reviewCompletionAction.feedback);
      return;
    }
    setInspectedPaths((previous) => completeReviewItems(reviewCompletionAction.items, previous));
    setReviewFeedback(reviewCompletionAction.feedback);
  }

  function resetReviewSession() {
    setInspectedPaths(new Set());
    setAttentionPaths(new Set());
    setResolvedAttentionPaths(new Set());
    setCopyState("idle");
    setReviewFeedback("Review pass reset");
    removeReviewSession(reviewStorageKey);
  }

  return (
    <>
      <canvas ref={canvasRef} id="organism-canvas" aria-label="Three.js PR impact organism" />

      <section className="hud" aria-label="Impact summary" data-mobile-panel={mobilePanel}>
        <div className="command-brand">
          <div className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
          <div className="brand-copy">
            <h1>Change impact</h1>
            <div className="nav-trail" aria-label="Current repository and revision">
              <span>{repositoryLabel}</span>
              <span>{branchRef || "main"}</span>
              <span>{shortRef(currentData.meta.base)} -&gt; {shortRef(currentData.meta.head)}</span>
              <span>{viewLabel}</span>
            </div>
          </div>
          <div className="risk" id="risk-pill">
            Risk: {currentData.risk.level}
          </div>
          <div className="subtle" id="comparison">
            {shortRef(currentData.meta.base)} -&gt; {shortRef(currentData.meta.head)} · {viewLabel}
          </div>
        </div>
        <span className="sr-only">Impact Organism. Repo as organism. Atlas. History. Visualization. Protein Fold. contact bonds. Selected cell.</span>
        <div className="command-view" aria-label="Map controls">
          <div className="scope-toggle" aria-label="Organism scope">
            <button type="button" data-scope="impact" aria-pressed={activeScope === "impact"} onClick={() => setScope("impact")}>
              <Target {...CONTROL_ICON} />
              Focus
            </button>
            <button type="button" data-scope="full" aria-pressed={activeScope === "full"} onClick={() => setScope("full")}>
              <Layers3 {...CONTROL_ICON} />
              All
            </button>
            <button type="button" data-scope="health" aria-pressed={activeScope === "health"} onClick={() => setScope("health")}>
              <Activity {...CONTROL_ICON} />
              Health
            </button>
          </div>
          <label className="algorithm-select">
            <span className="control-label">
              <Settings2 {...CONTROL_ICON} />
              View
            </span>
            <select value={visualizationAlgorithm.id} onChange={(event) => setVisualization(event.target.value)}>
              {VISUALIZATION_ALGORITHMS.map((algorithm) => (
                <option key={algorithm.id} value={algorithm.id}>
                  {algorithm.label}
                </option>
              ))}
            </select>
            <span className="algorithm-summary">{visualizationAlgorithm.summary}</span>
          </label>
          <label className="separation-control">
            <span className="control-label">
              <Layers3 {...CONTROL_ICON} />
              Spacing
            </span>
            <span className="separation-input">
              <input type="range" min="0.75" max="2.5" step="0.05" value={unitSeparationDraftValue} aria-label="Unit spacing" onChange={handleUnitSeparationChange} />
              <output aria-live="polite">{unitSeparationLabel}</output>
              <button type="button" className="separation-reset icon-only" aria-label="Reset spacing" title="Reset spacing" disabled={unitSeparationDraftValue === 1} onClick={resetUnitSeparation}>
                <RefreshCw {...CONTROL_ICON} />
              </button>
            </span>
          </label>
          <button type="button" className="rotation-toggle icon-only" aria-label={isAutoRotationPaused ? "Resume map rotation" : "Pause map rotation"} title={isAutoRotationPaused ? "Resume rotation" : "Pause rotation"} aria-pressed={isAutoRotationPaused} onClick={() => setIsAutoRotationPaused((value) => !value)}>
            {isAutoRotationPaused ? <Play {...TIMELINE_ICON} /> : <Pause {...TIMELINE_ICON} />}
          </button>
        </div>
        {isProteinFold ? (
          <p className="fold-copy">
            Backbone by file order. Contacts by dependency.
          </p>
        ) : null}
        <div className="meta command-metrics">
          <Metric value={currentData.summary.directlyChangedFiles} label="changed" />
          <Metric value={currentData.summary.indirectlyImpactedFiles} label="affected" />
          <Metric value={isAtlas || isHealth ? currentData.summary.repoFiles || currentData.summary.repoSourceFiles : currentData.summary.touchedModules} label={isAtlas || isHealth ? "files" : "areas"} />
        </div>
        <div className="command-actions">
          <div className="analysis-mode-toggle" aria-label="Analysis source">
            <button type="button" aria-pressed={analysisMode === "github"} onClick={() => setAnalysisMode("github")}>
              <MapIcon {...CONTROL_ICON} />
              GitHub URL
            </button>
            <button type="button" aria-pressed={analysisMode === "local"} onClick={() => setAnalysisMode("local")}>
              <FolderGit2 {...CONTROL_ICON} />
              Local repository
            </button>
          </div>
          {analysisMode === "github" ? (
            <>
              <form className="commit-form" onSubmit={handleCommitSubmit}>
                <label htmlFor="commit-url">Paste a GitHub repo or commit</label>
                <div className="commit-control">
                  <input
                    id="commit-url"
                    type="url"
                    inputMode="url"
                    value={commitUrl}
                    placeholder="https://github.com/owner/repo"
                    disabled={isLoading}
                    onChange={(event) => setCommitUrl(event.target.value)}
                  />
                  <button type="submit" className="button-with-icon" disabled={isLoading || !commitUrl.trim()}>
                    <MapIcon {...CONTROL_ICON} />
                    <span>{isLoading ? "Mapping" : "Map"}</span>
                  </button>
                </div>
                <div className={`analysis-status ${analysisState.kind}`} aria-live="polite">
                  {analysisState.message || "Ready for repo or commit URL."}
                </div>
              </form>
              <form className="history-form" onSubmit={handleHistorySubmit}>
                <div className="history-fields">
                  <label>
                    <span className="field-label">
                      <GitBranch {...CONTROL_ICON} />
                      Branch
                    </span>
                    <input
                      type="text"
                      value={branchRef}
                      placeholder="main"
                      disabled={isLoading}
                      onChange={(event) => setBranchRef(event.target.value)}
                    />
                  </label>
                  <label>
                    <span className="field-label">
                      <Layers3 {...CONTROL_ICON} />
                      Steps
                    </span>
                    <input
                      type="number"
                      min="2"
                      max="20"
                      value={historyLimit}
                      disabled={isLoading}
                      onChange={(event) => setHistoryLimit(event.target.value)}
                    />
                  </label>
                  <button type="submit" className="button-with-icon" disabled={isLoading || !commitUrl.trim() || !branchRef.trim()}>
                    <History {...CONTROL_ICON} />
                    <span>Timeline</span>
                  </button>
                </div>
                <div className="history-note">First-parent, max 20 commits.</div>
              </form>
            </>
          ) : (
            <div className="local-repo-mode">
              <form className="local-path-form" onSubmit={handleLocalPathSubmit}>
                <label htmlFor="local-repo-path">Local repository</label>
                <div className="commit-control">
                  <input
                    id="local-repo-path"
                    type="text"
                    value={localPath}
                    placeholder={localBrowser?.root || "Repository folder"}
                    disabled={isLoading}
                    onChange={(event) => setLocalPath(event.target.value)}
                  />
                  <button type="submit" className="button-with-icon" disabled={isLoading || !localPath.trim()}>
                    <FolderOpen {...CONTROL_ICON} />
                    <span>Select</span>
                  </button>
                </div>
              </form>
              {localBrowser ? (
                <div className="local-browser" aria-label="Local folders">
                  <div className="local-browser-bar">
                    <button type="button" disabled={!localBrowser.parent || isLoading} onClick={() => loadLocalBrowse(localBrowser.parent)}>
                      Up
                    </button>
                    <span title={localBrowser.path}>{localBrowser.path}</span>
                  </div>
                  <div className="local-folder-list">
                    {localBrowser.entries.slice(0, 12).map((entry) => (
                      <button key={entry.path} type="button" data-repo={entry.isGitRepo} disabled={isLoading} onClick={() => (entry.isGitRepo ? selectLocalRepository(entry.path) : loadLocalBrowse(entry.path))}>
                        {entry.isGitRepo ? <FolderGit2 {...CONTROL_ICON} /> : <FolderOpen {...CONTROL_ICON} />}
                        <span>{entry.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {recentLocalRepos.length ? (
                <div className="recent-repos" aria-label="Recent local repositories">
                  {recentLocalRepos.slice(0, 4).map((repo) => (
                    <button key={repo.path} type="button" disabled={isLoading} title={repo.path} onClick={() => selectLocalRepository(repo.path)}>
                      {repo.name}
                    </button>
                  ))}
                </div>
              ) : null}
              <form className="local-ref-form" onSubmit={handleLocalAnalyze}>
                <div className="local-ref-fields">
                  <label>
                    <span className="field-label">
                      <GitBranch {...CONTROL_ICON} />
                      Base
                    </span>
                    <select value={localBaseRef} disabled={isLoading || !localRefs} onChange={(event) => setLocalBaseRef(event.target.value)}>
                      {localRefOptions(localRefs, localBaseRef).map((ref) => (
                        <option key={`base-${ref.value}`} value={ref.value}>{ref.label}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">
                      <GitBranch {...CONTROL_ICON} />
                      Head
                    </span>
                    <select value={localHeadRef} disabled={isLoading || !localRefs} onChange={(event) => setLocalHeadRef(event.target.value)}>
                      {localRefOptions(localRefs, localHeadRef).map((ref) => (
                        <option key={`head-${ref.value}`} value={ref.value}>{ref.label}</option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" className="button-with-icon" disabled={isLoading || !localRepo || !localBaseRef || !localHeadRef}>
                    <MapIcon {...CONTROL_ICON} />
                    <span>{isLoading ? "Mapping" : "Map local"}</span>
                  </button>
                </div>
                <div className="local-mode-note">Local only. Dependency edges are strongest for JS/TS aliases, Python, and Go; other files still appear in Atlas.</div>
              </form>
              <div className={`analysis-status ${analysisState.kind}`} aria-live="polite">
                {analysisState.message || "Ready for a local git repository."}
              </div>
            </div>
          )}
        </div>
        {markdownSummary ? (
          <details className="markdown-summary" open={isMarkdownOpen} onToggle={(event) => setIsMarkdownOpen(event.currentTarget.open)}>
            <summary>
              <span>Markdown summary</span>
              <button type="button" className="button-with-icon" onClick={(event) => { event.preventDefault(); copyMarkdownSummary(); }}>
                <Copy {...CONTROL_ICON} />
                <span>{copyState === "copied" ? "Copied" : "Copy"}</span>
              </button>
            </summary>
            <pre>{markdownSummary}</pre>
          </details>
        ) : null}
        {hasTimeline ? (
          <div className="timeline" aria-label="Organism history timeline">
            <div className="timeline-topline">
              <div className="timeline-controls">
                <button type="button" className="icon-only" aria-label="Previous commit" title="Previous commit" onClick={() => stepTimeline(-1)} disabled={timeline.index <= 0}>
                  <ChevronLeft {...TIMELINE_ICON} />
                </button>
                <button type="button" className="icon-only" aria-label={isPlaying ? "Pause history" : timeline.index >= timeline.frames.length - 1 ? "Replay history" : "Play history"} title={isPlaying ? "Pause" : timeline.index >= timeline.frames.length - 1 ? "Replay" : "Play"} onClick={toggleTimelinePlayback} disabled={timeline.frames.length < 2}>
                  {isPlaying ? <Pause {...TIMELINE_ICON} /> : timeline.index >= timeline.frames.length - 1 ? <RefreshCw {...TIMELINE_ICON} /> : <Play {...TIMELINE_ICON} />}
                </button>
                <button type="button" className="icon-only" aria-label="Next commit" title="Next commit" onClick={() => stepTimeline(1)} disabled={timeline.index >= timeline.frames.length - 1}>
                  <ChevronRight {...TIMELINE_ICON} />
                </button>
              </div>
              <span>{timeline.index + 1} / {timeline.frames.length}</span>
            </div>
            <label className="timeline-scrubber">
              <span>Timeline</span>
              <input
                type="range"
                min="0"
                max={timeline.frames.length - 1}
                value={timeline.index}
                onChange={(event) => selectTimelineFrame(Number.parseInt(event.target.value, 10))}
              />
            </label>
            <div className="timeline-frame">
              <strong>{shortRef(activeFrame?.sha)}</strong>
              <span title={activeFrame?.subject}>{activeFrame?.subject || "Commit mutation"}</span>
            </div>
            {timelineShift ? (
              <div className="timeline-shift" data-trend={timelineShift.spreadTrend}>
                <div>
                  <strong>{timelineShift.label}</strong>
                  <span>{timelineShift.detail}</span>
                </div>
                <button type="button" className="button-with-icon" disabled={!timelineShift.nextReviewPath} onClick={() => selectTimelineReviewPath(timelineShift.nextReviewPath)}>
                  <ScanSearch {...CONTROL_ICON} />
                  <span>{timelineShift.nextReviewPath ? "Inspect" : "No point"}</span>
                </button>
                <button type="button" className="icon-only" aria-label="Copy timeline note" title="Copy note" onClick={copyTimelineFrameNote}>
                  <Copy {...TIMELINE_ICON} />
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <nav className="edge-rail edge-rail-left" aria-label="Review queue rail">
        <button type="button" aria-label="Open review queue" onClick={() => setMobilePanel("review")}>
          <ListIcon />
          <span>Review queue</span>
          <strong>{reviewFilterCounts.remaining}</strong>
        </button>
      </nav>

      <nav className="edge-rail edge-rail-right" aria-label="Selected item rail">
        <button type="button" aria-label="Open selected item" onClick={() => setMobilePanel("inspect")}>
          <FileIcon />
          <span>Selected item</span>
          <i data-active={Boolean(selectedContext)} />
        </button>
      </nav>

      <aside className="legend" aria-label="Visual encoding" data-mobile-active={mobilePanel === "legend"}>
        <h2>Visible marks</h2>
        {isProteinFold ? (
          <>
            <LegendRow color="var(--warm)" label="Changed file" value="diff origin" filter="impact:changed" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#9bb7c8" label="Reduced file" value="deletions dominate" filter="diff:reduction" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--blue)" label="Impacted file" value="reachable from diff" filter="impact:impacted" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--immune)" label="Test file" value="coverage candidate" filter="signal:test" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--vital)" label="Control file" value="config / CI / lockfile" filter="fileRole:config/build/CI" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#b96d78" label="Risk marker" value="generated or churn" filter="health:scar-tissue" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#fff2bd" label="Review ring" value="inspect first" filter="signal:review" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#78cfa4" label="Reviewed state" value="checked file" filter="state:reviewed" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#a7f0c2" label="Resolved state" value="cleared flag" filter="state:resolved" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#7aa9b6" label="Contact line" value="structural relation" filter="edge:contact" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
          </>
        ) : isHealth ? (
          <>
            <LegendRow color="#78cfa4" label="Covered file" value="local tests found" filter="health:healthy" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--warm)" label="Changed file" value="diff or recent impact" filter="health:inflamed" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#ffd166" label="Weak test file" value="central or uncovered" filter="health:fragile" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#f4a261" label="Control file" value="config / CI / lockfile" filter="health:control-risk" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#b96d78" label="Risk marker" value="generated or churn" filter="health:scar-tissue" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#8090a0" label="Unknown file" value="not enough signal" filter="health:unknown" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#fff2bd" label="Review line" value="inspect order" filter="signal:review" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#6e8794" label="Import line" value="file dependency" filter="edge:dependency" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
          </>
        ) : isAtlas ? (
          <>
            <LegendRow color="#4f95d4" label="Source file" value="application code" filter="fileRole:source" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#68b985" label="Test file" value="coverage code" filter="fileRole:test" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#c79a43" label="Config file" value="build or CI" filter="fileRole:config/build/CI" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#8977c8" label="Docs file" value="documentation" filter="fileRole:docs" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#b57f3d" label="Asset file" value="media or static" filter="fileRole:asset" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#d47f54" label="Dependency file" value="lockfile" filter="fileRole:dependency/lockfile" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#d47f54" label="Changed file" value="diff origin" filter="impact:changed" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#8aa7b8" label="Reduced file" value="deletions dominate" filter="diff:reduction" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#4d9ab0" label="Impacted file" value="reachable from diff" filter="impact:impacted" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#ff7043" label="Risk marker" value="needs review" filter="signal:risk" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#fff2bd" label="Review line" value="inspect order" filter="signal:review" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#6e8794" label="Import line" value="file dependency" filter="edge:dependency" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
          </>
        ) : (
          <>
            <LegendRow color="var(--warm)" label="Changed file" value="diff origin" filter="impact:changed" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#9bb7c8" label="Reduced file" value="deletions dominate" filter="diff:reduction" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--blue)" label="Impacted file" value="reachable from diff" filter="impact:impacted" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--vital)" label="Boundary file" value="public or config surface" filter="signal:boundary" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--immune)" label="Test file" value="coverage candidate" filter="signal:test" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#ff7043" label="Coverage ring" value="test status" filter="signal:coverage" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#fff2bd" label="Review line" value="inspect order" filter="signal:review" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
          </>
        )}
      </aside>

      <aside className="review" aria-label="Reviewer starting points" data-mobile-active={mobilePanel === "review"}>
        <div className="panel-heading">
          <h2>Check these first</h2>
          <span>{reviewProgress.label}</span>
          <span className="review-save-state" aria-live="polite">
            {reviewFeedback || (hasSavedReviewSession ? "Saved locally" : "Not started")}
          </span>
        </div>
        <div className="review-progress-rail" data-status={reviewOutcome.status} aria-label={`Review progress ${reviewCompletion}%`}>
          <span style={{ width: `${reviewCompletion}%` }} />
        </div>
        <button type="button" className="review-verdict" data-status={reviewVerdict.status} disabled={!reviewVerdict.targetPath} onClick={() => selectNodeByPath(reviewVerdict.targetPath, reviewVerdict.label)} aria-label="Review verdict">
          <span>{reviewVerdict.label}</span>
          <strong>{reviewVerdict.detail}</strong>
          <em>{reviewVerdict.scopeDetail}</em>
          <small>{reviewVerdict.action}</small>
        </button>
        <button type="button" className="review-decision" data-status={reviewDecision.status} disabled={!reviewDecision.samplePath} onClick={selectReviewDecision}>
          <span>{reviewDecision.label}</span>
          <strong>{reviewDecision.detail}</strong>
          <em>{reviewDecision.nextAction}</em>
        </button>
        {reviewDecisionSourceUrl ? (
          <a className="decision-target-link" href={reviewDecisionSourceUrl} target="_blank" rel="noreferrer">
            Open target
          </a>
        ) : null}
        <button type="button" className="review-next-step" data-status={reviewNextStep.status} disabled={reviewNextStep.disabled} onClick={() => selectNodeByPath(reviewNextStep.path, reviewNextStep.label)}>
          <span>{reviewNextStep.label}</span>
          <strong title={reviewNextStep.path || reviewNextStep.action}>{reviewNextStep.path || reviewNextStep.action}</strong>
          <em>{reviewNextStep.detail}</em>
          <small>{reviewNextStep.reasons.join(" · ")}</small>
        </button>
        <div className="review-route" aria-label="Review route">
          {reviewRoute.map((step) => (
            <button key={step.id} type="button" data-status={step.status} disabled={!step.samplePath} onClick={() => selectReviewRouteStep(step)}>
              <span>{step.label}</span>
              <strong>{step.detail}</strong>
              <em>{step.total ? `${step.checked}/${step.total}` : "no sample"}</em>
            </button>
          ))}
        </div>
        <button type="button" className="review-proof" data-status={reviewProof.status} disabled={!reviewProof.targetPath} onClick={() => selectNodeByPath(reviewProof.targetPath, reviewProof.label)}>
          <span>{reviewProof.label}</span>
          <strong>{reviewProof.detail}</strong>
          <em>{reviewProof.total ? `${reviewProof.covered}/${reviewProof.total}` : "no route"}</em>
        </button>
        <div className="review-brief" aria-label="Review brief">
          <div>
            <span>Spread</span>
            <strong>{reviewBrief.spread}</strong>
          </div>
          <div>
            <span>Domains</span>
            <strong>{reviewBrief.domains}</strong>
          </div>
          <div>
            <span>Tests</span>
            <strong>{reviewBrief.tests}</strong>
          </div>
          <div>
            <span>Queue</span>
            <strong>{reviewProgress.remaining ? `${reviewProgress.remaining} remaining` : "clear"}</strong>
          </div>
          <div>
            <span>Attention</span>
            <strong>{reviewProgress.attention ? `${reviewProgress.attention} flagged` : "none"}</strong>
          </div>
          <div>
            <span>Resolved</span>
            <strong>{reviewProgress.resolved ? `${reviewProgress.resolved} cleared` : "none"}</strong>
          </div>
          <div className="review-focus">
            <span>Focus</span>
            <strong>{reviewFocus.primary.label}</strong>
          </div>
          <div className="review-focus-detail" aria-label="Review focus">
            <strong>{reviewFocus.spread} change</strong>
            <span>{reviewFocus.spreadDetail.replace(" -> ", " / ")}</span>
            <span>{reviewFocus.primary.detail}</span>
          </div>
          <div className={`blast-radius ${blastRadius.spread}`} aria-label="Blast radius">
            <div>
              <span>Blast radius</span>
              <strong>{blastRadius.label}</strong>
              <em>{blastRadius.score}%</em>
            </div>
            <div className="blast-radius-track">
              <span style={{ width: `${blastRadius.score}%` }} />
            </div>
            <p>{blastRadius.detail} {blastRadius.cue}</p>
          </div>
          <div className={`review-scope ${reviewFocus.spread.toLowerCase()}`} aria-label="Review scope guidance">
            <strong>{reviewFocus.guidance.label}</strong>
            <span>{reviewFocus.guidance.detail}</span>
          </div>
          {reviewFocus.domainSlices.length ? (
            <div className="review-domains" aria-label="Domain review slices">
              {reviewFocus.domainSlices.slice(0, 6).map((slice) => {
                const sliceState = domainSliceReviewState(slice, domainCoverage, inspectedPaths, attentionPaths);
                return (
                  <button key={slice.domain} type="button" data-signal={slice.signal} data-status={sliceState.status} disabled={!slice.samplePath} onClick={() => selectDomainSlice(slice)}>
                    <strong>{slice.domain}</strong>
                    <span>{slice.changed}M / {slice.impacted}A{slice.samplePath ? ` · ${shortFileName(slice.samplePath)}` : ""}</span>
                    <em>{sliceState.label}</em>
                  </button>
                );
              })}
            </div>
          ) : null}
          <button type="button" className="domain-coverage" data-status={domainCoverage.status} disabled={!domainCoverage.nextSamplePath} onClick={() => selectNodeByPath(domainCoverage.nextSamplePath, `Sampling ${domainCoverage.nextDomain}`)}>
            <span>{domainCoverage.label}</span>
            <strong>{domainCoverage.detail}</strong>
            <small>{domainCoverageCue(domainCoverage)}</small>
          </button>
          <button type="button" className="next-review" disabled={!reviewProgress.nextPath} onClick={selectNextReviewNode}>
            {reviewProgress.nextPath ? `Start with ${shortFileName(reviewProgress.nextPath)}` : "Nothing urgent"}
          </button>
          <div className={`review-outcome ${reviewOutcome.status}`}>
            <strong>{reviewOutcome.label}</strong>
            <span>{reviewOutcome.detail}</span>
          </div>
          {reviewProgress.resolved ? (
            <div className="resolved-evidence">
              <strong>{reviewProgress.resolved} concern{reviewProgress.resolved === 1 ? "" : "s"} resolved</strong>
              <span>Cleared flags stay recorded in this review pass.</span>
            </div>
          ) : null}
          <div className={`review-confidence ${reviewConfidence.level}`}>
            <strong>{reviewConfidence.label}</strong>
            <span>{reviewConfidence.detail}</span>
          </div>
          <button type="button" className="approval-readout" data-status={approvalReadout.status} disabled={!approvalReadout.targetPath} onClick={() => selectNodeByPath(approvalReadout.targetPath, approvalReadout.label)}>
            <span>{approvalReadout.label}</span>
            <strong>{approvalReadout.detail}</strong>
            <small>{approvalReadout.targetPath ? `${approvalReadout.action}: ${shortFileName(approvalReadout.targetPath)}` : approvalReadout.action}</small>
            <em>{approvalReadout.blockers.length ? `${approvalReadout.blockers.length} blocker${approvalReadout.blockers.length === 1 ? "" : "s"}` : approvalReadout.pending.length ? `${approvalReadout.pending.length} pending` : approvalReadout.guarded.length ? `${approvalReadout.guarded.length} guarded` : "clear"}</em>
          </button>
          <div className="review-gates" aria-label="Review gates">
            {reviewGates.map((gate) => (
              <button key={gate.id} type="button" data-status={gate.status} disabled={!gate.samplePath} onClick={() => selectReviewGate(gate)}>
                <strong>{gate.label}</strong>
                <span>{gate.detail}{gate.samplePath ? ` Sample ${shortFileName(gate.samplePath)}.` : ""}</span>
              </button>
            ))}
          </div>
          <p className="review-handoff">{reviewHandoff}</p>
          <div className="review-actions" aria-label="Review actions">
            <button type="button" className="copy-verdict" onClick={copyReviewVerdict}>
              Copy verdict
            </button>
            <button type="button" className="copy-decision" onClick={copyReviewDecision}>
              Copy decision
            </button>
            <button type="button" className="copy-approval" onClick={copyApprovalReadout}>
              Copy approval
            </button>
            <button type="button" className="copy-proof" onClick={copyReviewProof}>
              Copy proof
            </button>
            <button type="button" className="copy-gates" onClick={copyReviewGates}>
              Copy gates
            </button>
            <button type="button" className="copy-route" onClick={copyReviewRoute}>
              Copy route
            </button>
            <button type="button" className="copy-summary" onClick={copyReviewSummary}>
              Copy summary
            </button>
            <button type="button" className="copy-handoff" onClick={copyReviewHandoff}>
              {copyState === "copied" ? "Copied" : copyState === "failed" ? "Copy failed" : "Copy handoff"}
            </button>
            <button type="button" className="complete-review" disabled={reviewCompletionAction.disabled} onClick={markPrimaryReviewAction}>
              {reviewCompletionAction.label}
            </button>
            <button type="button" className="reset-review" disabled={!hasSavedReviewSession} onClick={resetReviewSession}>
              Reset review pass
            </button>
          </div>
          <p>{reviewBrief.nextAction}</p>
        </div>
        {attentionList.length ? (
          <div className="attention-list" aria-label="Needs attention">
            <div className="attention-list-heading">
              <span>Needs attention</span>
              <strong>{attentionList.length}</strong>
            </div>
            {attentionList.slice(0, 4).map((item) => (
              <button key={item.path} type="button" title={item.path} onClick={() => selectReviewNode(item.node, "Inspecting flagged cell")}>
                <span>{item.outsideQueue ? "+" : item.rank}</span>
                <strong>{item.path}</strong>
                <small>{item.outsideQueue ? `Flagged from map · ${item.action}` : item.action}</small>
              </button>
            ))}
          </div>
        ) : null}
        {resolvedList.length ? (
          <div className="resolved-list" aria-label="Resolved concerns">
            <div className="resolved-list-heading">
              <span>Resolved</span>
              <strong>{resolvedList.length}</strong>
            </div>
            {resolvedList.slice(0, 4).map((item) => (
              <button key={item.path} type="button" title={item.path} onClick={() => selectReviewNode(item.node, "Inspecting resolved cell")}>
                <span>{item.outsideQueue ? "+" : item.rank}</span>
                <strong>{item.path}</strong>
                <small>{item.outsideQueue ? `Manual flag · ${item.action}` : item.action}</small>
              </button>
            ))}
          </div>
        ) : null}
        <div className="review-filter" aria-label="Review queue filter">
          <button type="button" aria-pressed={reviewFilter === "all"} onClick={() => setReviewFilter("all")}>
            <span>All</span>
            <strong>{reviewFilterCounts.all}</strong>
          </button>
          <button type="button" aria-pressed={reviewFilter === "remaining"} onClick={() => setReviewFilter("remaining")}>
            <span>Remaining</span>
            <strong>{reviewFilterCounts.remaining}</strong>
          </button>
          <button type="button" aria-pressed={reviewFilter === "flagged"} onClick={() => setReviewFilter("flagged")}>
            <span>Flagged</span>
            <strong>{reviewFilterCounts.flagged}</strong>
          </button>
        </div>
        {rankReasonFilters.length > 1 ? (
          <div className="rank-filter" aria-label="Review reason filter">
            {rankReasonFilters.map((item) => (
              <button key={item.value} type="button" aria-pressed={rankReasonFilter === item.value} onClick={() => setRankReasonFilter(item.value)}>
                <span>{item.label}</span>
                <strong>{item.count}</strong>
              </button>
            ))}
            <button type="button" className="copy-filtered-queue" disabled={!visibleReviewItems.length} onClick={copyFilteredQueueBrief}>
              Copy
            </button>
            <button type="button" className="mark-visible-review" disabled={!visibleReviewItems.length || reviewCompletionAction.disabled} onClick={markVisibleReviewed}>
              Mark visible
            </button>
          </div>
        ) : null}
        <ol>
          {visibleReviewItems.map((item) => {
            const { path, node } = item;
            const detail = currentData.reviewPriorityDetails?.find((candidate) => candidate.path === path);
            const queueState = reviewQueueState(path, inspectedPaths, attentionPaths, resolvedAttentionPaths, !item.outsideQueue);
            return (
              <li key={path} title={path} data-selected={selectedContext?.path === path} data-inspected={inspectedPaths.has(path)} data-attention={attentionPaths.has(path)} data-resolved={resolvedAttentionPaths.has(path) && !attentionPaths.has(path)} data-decision-target={reviewDecision.samplePath === path}>
                <button type="button" onClick={() => selectReviewNode(node, `Inspecting ${shortFileName(path)}`)}>
                  <span>{item.outsideQueue ? "+" : item.rank}</span>
                  <strong>{path}</strong>
                  <em className="rank-reason">{item.rankReason}</em>
                  <em className={`trace-chip ${item.trace.status}`}>{item.traceLabel}</em>
                  <em className={`queue-state ${queueState}`}>{queueState}</em>
                  {item.badges.length ? (
                    <span className="queue-badges" aria-label="Review signals">
                      {item.badges.map((badge) => (
                        <em key={badge} data-badge={badge}>{badge}</em>
                      ))}
                    </span>
                  ) : null}
                  <small>{reviewReason(detail, node, currentData)}</small>
                  <small className="queue-meta">{item.action} · {item.trace.label} · {item.health}</small>
                  <small className="queue-structure">{item.structuralReason}</small>
                </button>
              </li>
            );
          })}
        </ol>
        {!visibleReviewItems.length ? <p className="empty-review-filter">{emptyReviewFilterMessage(reviewFilter)}</p> : null}
      </aside>

      <aside className="inspector" aria-label="Selected cell details" data-mobile-active={mobilePanel === "inspect"}>
        <div className="panel-heading">
          <h2>Selected item</h2>
          {selectedContext ? (
            <span className="selected-heading-chips">
              <span className={`queue-state ${selectedQueueState}`}>{selectedQueueLabel}</span>
              {selectedIsVerdictTarget ? <span className={`decision-chip ${reviewVerdict.status}`}>verdict</span> : null}
              {selectedIsDecisionTarget ? <span className={`decision-chip ${reviewDecision.status}`}>decision</span> : null}
              {selectedIsProofTarget ? <span className={`decision-chip ${reviewProof.status}`}>proof</span> : null}
              <span className={`health-chip ${selectedContext.health}`}>{selectedContext.healthLabel}</span>
            </span>
          ) : null}
        </div>
        {selectedContext ? (
          <>
            <div className="selected-path" title={selectedContext.path}>{selectedContext.path}</div>
            {selectedIsVerdictTarget ? (
              <div className="selected-verdict" data-status={reviewVerdict.status} aria-label="Why this cell is verdict target">
                <span>{reviewVerdict.label}</span>
                <strong>{reviewVerdict.detail}</strong>
                <em>{reviewVerdict.action}</em>
              </div>
            ) : null}
            {selectedIsNextStep ? (
              <div className="selected-next-step" data-status={reviewNextStep.status} aria-label="Why this cell is next">
                <span>{reviewNextStep.label}</span>
                <strong>{reviewNextStep.action}</strong>
                <em>{reviewNextStep.detail}</em>
                <small>{reviewNextStep.reasons.join(" · ")}</small>
              </div>
            ) : null}
            {selectedIsProofTarget ? (
              <div className="selected-proof" data-status={reviewProof.status} aria-label="Why this cell is proof target">
                <span>{reviewProof.label}</span>
                <strong>{reviewProof.detail}</strong>
                <em>{reviewProof.total ? `${reviewProof.covered}/${reviewProof.total} proof phases` : "no route evidence"}</em>
              </div>
            ) : null}
            {selectedGateMatches.length ? (
              <div className="selected-gates" aria-label="Approval gates for selected cell">
                {selectedGateMatches.slice(0, 2).map((gate) => (
                  <div key={gate.id} data-status={gate.status}>
                    <span>{gate.status}</span>
                    <strong>{gate.label}</strong>
                    <em>{gate.detail}</em>
                  </div>
                ))}
              </div>
            ) : null}
            {inspectionTrail.length > 1 ? (
              <div className="inspection-trail" aria-label="Recent inspected cells">
                <span>Recent</span>
                {inspectionTrail.slice(0, 5).map((path) => (
                  <button key={path} type="button" data-current={path === selectedContext.path} title={path} onClick={() => selectNodeByPath(path, "Inspecting recent cell")}>
                    {shortFileName(path)}
                  </button>
                ))}
                <button type="button" className="copy-trail" onClick={copyInspectionTrailNote}>
                  Copy
                </button>
              </div>
            ) : null}
            <div className="review-state-actions">
              <button type="button" className="inspected-toggle" aria-pressed={selectedInspected} aria-keyshortcuts="R" onClick={() => toggleInspected(selectedContext.path)}>
                {selectedInspected ? "Not done" : "Done"}
              </button>
              <button type="button" className="attention-toggle" aria-pressed={selectedNeedsAttention} aria-keyshortcuts="F" onClick={() => toggleAttention(selectedContext.path)}>
                {selectedNeedsAttention ? "Clear flag" : "Flag"}
              </button>
              {selectedNeedsAttention ? (
                <button type="button" className="resolve-flag" onClick={() => resolveFlagAndAdvance(selectedContext.path)}>
                  Resolve flag + next
                </button>
              ) : null}
              <button type="button" className="advance-review" aria-keyshortcuts="N" disabled={!selectedReviewItem || !selectedNextReviewItem} onClick={() => markReviewedAndAdvance(selectedContext.path)}>
                {selectedNextReviewItem ? "Done + next" : "No next item"}
              </button>
              <button type="button" className="copy-cell-note" aria-keyshortcuts="C" onClick={copySelectedCellNote}>
                Copy note
              </button>
              {selectedContext.sourceUrl ? (
                <a className="source-link" href={selectedContext.sourceUrl} target="_blank" rel="noreferrer">
                  Open source
                </a>
              ) : null}
              {selectedContext.testLinks.slice(0, 2).map((test) => (
                <a key={test.path} className="test-link" href={test.url} target="_blank" rel="noreferrer" title={test.path}>
                  Open test: {shortFileName(test.path)}
                </a>
              ))}
            </div>
            <ol className="review-checklist" aria-label="Review checklist">
              {selectedContext.checklist.map((check, index) => (
                <li key={check}>
                  <span>{index + 1}</span>
                  <strong>{check}</strong>
                </li>
              ))}
            </ol>
            <div className="detail-grid">
              <Detail label="Type" value={selectedContext.type} />
              <Detail label="Status" value={selectedContext.status} />
              <Detail label="Reason" value={selectedContext.reason} />
              <Detail label="Nearby tests" value={selectedContext.tests} />
              <Detail label="Imports" value={selectedContext.imports} />
              <Detail label="Imported by" value={selectedContext.importedBy} />
              <Detail label="Review signal" value={selectedContext.reviewSignal} />
              {selectedContext.timelineSignal ? <Detail label="Timeline" value={selectedContext.timelineSignal} /> : null}
              {selectedReviewSource ? <Detail label="Review source" value={selectedReviewSource} /> : null}
              {selectedDecisionDetail ? <Detail label="Decision" value={selectedDecisionDetail} /> : null}
              {selectedVerdictDetail ? <Detail label="Verdict" value={selectedVerdictDetail} /> : null}
              {selectedProofDetail ? <Detail label="Proof" value={selectedProofDetail} /> : null}
              <Detail label="Review queue" value={selectedQueueLabel} />
              <Detail label="Next action" value={selectedContext.action} />
              <Detail label="Mutation path" value={selectedContext.trace.label} />
              <Detail label="Structure" value={selectedContext.structuralReason} />
              {selectedContext.sequenceIndex !== null ? <Detail label="Sequence" value={selectedContext.sequenceIndex} /> : null}
              {selectedContext.contacts !== null ? <Detail label="Contacts" value={selectedContext.contacts} /> : null}
              {selectedContext.closeness !== null ? <Detail label="Close by" value={selectedContext.closeness} /> : null}
            </div>
            {selectedContext.importPaths.length || selectedContext.importedByPaths.length ? (
              <div className="dependency-neighborhood" aria-label="Dependency neighborhood">
                {selectedContext.importPaths.length ? (
                  <DependencyList title="Imports" paths={selectedContext.importPaths} selectNodeByPath={selectNodeByPath} />
                ) : null}
                {selectedContext.importedByPaths.length ? (
                  <DependencyList title="Callers" paths={selectedContext.importedByPaths} selectNodeByPath={selectNodeByPath} />
                ) : null}
              </div>
            ) : null}
            {selectedContext.trace.steps.length > 1 ? (
              <ol className="trace-path" aria-label="Mutation path trace">
                {selectedContext.trace.steps.map((step, index) => (
                  <li key={`${step.path}-${index}`}>
                    <button type="button" data-current={step.path === selectedContext.path} onClick={() => selectNodeByPath(step.path, `Inspecting path step ${index + 1}`)}>
                      <span>{index + 1}</span>
                      <strong title={step.path}>{step.path}</strong>
                      <small>{step.relation}</small>
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}
          </>
        ) : (
          <p className="empty-detail">Select a cell to inspect its mutation, nerves, tests, and health state.</p>
        )}
      </aside>

      <button type="button" className="review-compass" data-active={mobilePanel === "map"} data-status={reviewCompass.status} onClick={selectReviewCompass}>
        <span>
          <strong>{reviewCompass.label}</strong>
          <em>{reviewCompass.meta}</em>
        </span>
        <b title={reviewCompass.path || reviewCompass.action}>{reviewCompass.path || reviewCompass.action}</b>
        <i>{reviewCompass.reasons.join(" · ") || reviewCompass.detail}</i>
      </button>

      <nav className="mobile-dock" aria-label="Mobile panels">
        <button type="button" aria-pressed={mobilePanel === "map"} onClick={() => setMobilePanel("map")}>
          <MapIcon {...CONTROL_ICON} />
          <span>Map</span>
        </button>
        <button type="button" aria-pressed={mobilePanel === "controls"} onClick={() => setMobilePanel("controls")}>
          <Settings2 {...CONTROL_ICON} />
          <span>Setup</span>
        </button>
        <button type="button" aria-pressed={mobilePanel === "inspect"} onClick={() => setMobilePanel("inspect")}>
          <ScanSearch {...CONTROL_ICON} />
          <span>Details</span>
        </button>
        <button type="button" aria-pressed={mobilePanel === "review"} onClick={() => setMobilePanel("review")}>
          <ClipboardCheck {...CONTROL_ICON} />
          <span>Checks</span>
        </button>
      </nav>

      <div id="tooltip" role="status" />
    </>
  );
}

function Metric({ value, label }) {
  return (
    <div className="metric">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function LegendRow({ color, label, value, filter, activeFilter, setActiveFilter }) {
  const active = activeFilter === filter;
  return (
    <button
      type="button"
      className="legend-row"
      data-filter={filter}
      aria-pressed={active}
      onMouseEnter={() => setActiveFilter(filter)}
      onMouseLeave={() => setActiveFilter(null)}
      onPointerEnter={() => setActiveFilter(filter)}
      onPointerLeave={() => setActiveFilter(null)}
      onFocus={() => setActiveFilter(filter)}
      onBlur={() => setActiveFilter(null)}
    >
      <span>
        <span className="swatch" style={{ background: color }} /> {label}
      </span>
      <span>{value}</span>
    </button>
  );
}

function Detail({ label, value }) {
  return (
    <div className="detail">
      <span>{label}</span>
      <strong title={value}>{value}</strong>
    </div>
  );
}

function repositoryNameFromUrl(sourceUrl) {
  if (!sourceUrl) {
    return "";
  }
  try {
    const url = new URL(sourceUrl);
    const [owner, repo] = url.pathname.split("/").filter(Boolean);
    return owner && repo ? `${owner}/${repo}` : "";
  } catch {
    return "";
  }
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m21 21-4.35-4.35" />
      <circle cx="11" cy="11" r="6" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 7h18s-3 0-3-7" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function BookIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5z" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 6h13" />
      <path d="M8 12h13" />
      <path d="M8 18h13" />
      <path d="M3 6h.01" />
      <path d="M3 12h.01" />
      <path d="M3 18h.01" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M9 13h6" />
      <path d="M9 17h4" />
    </svg>
  );
}

function ExpandIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M16 3h3a2 2 0 0 1 2 2v3" />
      <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

function FocusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M15 3h6v6" />
      <path d="M9 21H3v-6" />
      <path d="M21 3 14 10" />
      <path d="M3 21l7-7" />
    </svg>
  );
}

function TargetIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2" />
      <path d="M12 2v3" />
      <path d="M12 19v3" />
      <path d="M2 12h3" />
      <path d="M19 12h3" />
    </svg>
  );
}

function DependencyList({ title, paths, selectNodeByPath }) {
  const visible = paths.slice(0, 5);
  const hidden = Math.max(0, paths.length - visible.length);
  return (
    <div>
      <span>{title}</span>
      {visible.map((path) => (
        <button key={path} type="button" title={path} onClick={() => selectNodeByPath(path, `Inspecting ${title.toLowerCase()}`)}>
          {path}
        </button>
      ))}
      {hidden ? <small>+{hidden} more</small> : null}
    </div>
  );
}

function fallbackCopyText(text) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}

function readRecentLocalRepos() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_LOCAL_REPOS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((repo) => repo?.path && repo?.name).slice(0, 6) : [];
  } catch {
    return [];
  }
}

function rememberRecentLocalRepo(repo) {
  const next = [repo, ...readRecentLocalRepos().filter((item) => item.path !== repo.path)]
    .map((item) => ({ name: item.name, path: item.path }))
    .slice(0, 6);
  try {
    window.localStorage.setItem(RECENT_LOCAL_REPOS_KEY, JSON.stringify(next));
  } catch {
    // Recent repositories are a convenience only.
  }
  return next;
}

function localRefOptions(refs, selectedValue) {
  const options = [];
  const pushGroup = (items = [], prefix) => {
    for (const item of items) {
      options.push({
        value: item.value,
        label: `${prefix}: ${item.name}`,
      });
    }
  };
  pushGroup(refs?.branches, "branch");
  pushGroup(refs?.remotes, "remote");
  pushGroup(refs?.tags, "tag");
  pushGroup(refs?.commits, "commit");
  if (selectedValue && !options.some((option) => option.value === selectedValue)) {
    options.unshift({ value: selectedValue, label: selectedValue });
  }
  if (!options.length) {
    options.push({ value: "", label: "Select a repo first" });
  }
  return options;
}

function reviewSessionKey(data) {
  return ["impact-organism-review", data.meta?.repository || "local", data.meta?.base || "base", data.meta?.head || "head"].join(":");
}

function readReviewSession(key, validPaths) {
  const valid = new Set(validPaths);
  try {
    const raw = window.localStorage?.getItem(key);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      inspectedPaths: new Set((parsed.inspectedPaths || []).filter((path) => valid.has(path))),
      attentionPaths: new Set((parsed.attentionPaths || []).filter((path) => valid.has(path))),
      resolvedAttentionPaths: new Set((parsed.resolvedAttentionPaths || []).filter((path) => valid.has(path))),
    };
  } catch {
    return { inspectedPaths: new Set(), attentionPaths: new Set(), resolvedAttentionPaths: new Set() };
  }
}

function writeReviewSession(key, inspectedPaths, attentionPaths, resolvedAttentionPaths = new Set()) {
  try {
    if (!inspectedPaths.size && !attentionPaths.size && !resolvedAttentionPaths.size) {
      window.localStorage?.removeItem(key);
      return;
    }
    window.localStorage?.setItem(
      key,
      JSON.stringify({
        inspectedPaths: [...inspectedPaths].sort(),
        attentionPaths: [...attentionPaths].sort(),
        resolvedAttentionPaths: [...resolvedAttentionPaths].sort(),
      }),
    );
  } catch {
    // Non-essential persistence; review state still works for the active session.
  }
}

function removeReviewSession(key) {
  try {
    window.localStorage?.removeItem(key);
  } catch {
    // Non-essential persistence; review state still works for the active session.
  }
}

function emptyReviewFilterMessage(filter) {
  if (filter === "remaining") {
    return "No remaining ranked files.";
  }
  return "No ranked files in this view.";
}

function buildRankReasonFilterOptions(queue, attentionList = []) {
  const counts = new Map([["all", queue.length]]);
  for (const item of queue) {
    const group = rankReasonGroup(item.rankReason);
    counts.set(group, (counts.get(group) || 0) + 1);
  }
  for (const item of attentionList) {
    if (!item.outsideQueue) {
      continue;
    }
    const group = rankReasonGroup(item.rankReason);
    counts.set(group, (counts.get(group) || 0) + 1);
  }
  const order = ["all", "control", "weak tests", "fanout", "mutation", "propagation", "affected", "structural"];
  return order
    .filter((value) => counts.has(value) && (value === "all" || counts.get(value) > 0))
    .map((value) => ({ value, label: rankReasonFilterLabel(value), count: counts.get(value) || 0 }));
}

function rankReasonFilterLabel(value) {
  return {
    all: "All causes",
    control: "Control",
    "weak tests": "Weak tests",
    fanout: "Fanout",
    mutation: "Mutation",
    propagation: "Propagation",
    affected: "Affected",
    structural: "Structural",
  }[value] || value;
}

function isTextEntryTarget(target) {
  const element = target instanceof Element ? target : null;
  if (!element) {
    return false;
  }
  return Boolean(element.closest("input, textarea, select, [contenteditable='true']"));
}

function reviewQueueState(path, inspectedPaths, attentionPaths, resolvedPaths, isRanked) {
  if (attentionPaths.has(path)) {
    return "flagged";
  }
  if (resolvedPaths.has(path)) {
    return "resolved";
  }
  if (inspectedPaths.has(path)) {
    return "reviewed";
  }
  return isRanked ? "open" : "manual";
}

function domainCoverageCue(coverage) {
  if (!coverage?.total) {
    return "no ranked domain sample";
  }
  if (coverage.flaggedDomains?.length) {
    return `follow up ${formatShortList(coverage.flaggedDomains)}`;
  }
  if (coverage.remainingDomains?.length) {
    return `next ${formatShortList(coverage.remainingDomains)}`;
  }
  return `checked ${formatShortList(coverage.sampledDomains)}`;
}

function domainSliceReviewState(slice, coverage, inspectedPaths, attentionPaths) {
  if (!slice?.samplePath) {
    return { status: "empty", label: "no sample" };
  }
  if (attentionPaths.has(slice.samplePath)) {
    return { status: "flagged", label: "flagged" };
  }
  if (inspectedPaths.has(slice.samplePath)) {
    return { status: "sampled", label: "sampled" };
  }
  if (coverage?.nextSamplePath === slice.samplePath) {
    return { status: "next", label: "next" };
  }
  return { status: "open", label: "open" };
}

function formatShortList(items = []) {
  const visible = items.filter(Boolean).slice(0, 3);
  if (!visible.length) {
    return "none";
  }
  return `${visible.join(", ")}${items.length > visible.length ? ` +${items.length - visible.length}` : ""}`;
}

function nextReviewItemAfter(path, queue, inspectedPaths) {
  const reviewed = new Set(inspectedPaths);
  if (path) {
    reviewed.add(path);
  }
  return queue.find((item) => !reviewed.has(item.path)) || null;
}

function reviewSourceForPath(path, gates = [], domainSlices = []) {
  const gate = gates.find((item) => item.samplePath === path);
  if (gate) {
    return `gate: ${gate.label}`;
  }
  const slice = domainSlices.find((item) => item.samplePath === path);
  if (slice) {
    return `domain: ${slice.domain} / ${slice.signal}`;
  }
  return null;
}

function reviewRouteStepForPath(path, route = []) {
  if (!path) {
    return null;
  }
  return route.find((step) => step.samplePath === path) || null;
}

function shortRef(ref) {
  const value = String(ref || "");
  return value.length > 13 ? value.slice(0, 12) : value;
}

function firstReviewNode(data) {
  const firstPath = data.reviewPriority?.[0];
  return data.nodes?.find((node) => node.path === firstPath) || data.nodes?.find((node) => node.role === "changed") || data.nodes?.[0] || null;
}

function isSampleData(data) {
  return data?.meta?.base === "sample-base" && data?.meta?.head === "sample-head";
}

function buildReviewBrief(data) {
  const nodes = data.nodes || [];
  const changed = nodes.filter((node) => node.role === "changed");
  const impacted = nodes.filter((node) => node.role === "impacted");
  const active = [...changed, ...impacted];
  const domains = [...new Set(active.map((node) => node.organ || node.module || "root"))].sort();
  const missingTests = changed.filter((node) => node.coverage?.status === "missing").length;
  const nearbyTests = changed.filter((node) => node.coverage?.status === "nearby" || node.coverage?.status === "changed").length;
  const controlChanges = changed.filter((node) => node.fileRole === "config/build/CI" || node.fileRole === "dependency/lockfile").length;
  const firstReview = data.reviewPriority?.[0];
  const firstNode = nodes.find((node) => node.path === firstReview);
  const spread = impactSpreadLabel(data);
  const domainsLabel = domains.length ? `${domains.length} domain${domains.length === 1 ? "" : "s"}: ${domains.slice(0, 2).join(", ")}${domains.length > 2 ? ` +${domains.length - 2}` : ""}` : "no active domain";
  const tests = missingTests ? `${missingTests} weak test signal${missingTests === 1 ? "" : "s"}` : nearbyTests ? `${nearbyTests} nearby test signal${nearbyTests === 1 ? "" : "s"}` : "test signal unknown";
  const control = controlChanges ? `${controlChanges} control change${controlChanges === 1 ? "" : "s"}` : null;
  const nextAction = firstReview
    ? `Start at ${firstReview}: ${reviewIntelligence(firstNode, data)}${control ? `, ${control}` : ""}.`
    : `No ranked starting point yet; inspect changed residues first${control ? `, including ${control}` : ""}.`;

  return {
    spread,
    domains: domainsLabel,
    tests,
    nextAction,
  };
}

function buildNodeContext(node, data, timelineShift = null) {
  const knownPaths = new Set((data.nodes || []).map((candidate) => candidate.path));
  const imports = [...new Set(data.edges?.filter((edge) => edge.source === node.path && knownPaths.has(edge.target)).map((edge) => edge.target) || [])].sort((a, b) => a.localeCompare(b));
  const importedBy = [...new Set(data.edges?.filter((edge) => edge.target === node.path && knownPaths.has(edge.source)).map((edge) => edge.source) || [])].sort((a, b) => a.localeCompare(b));
  const health = nodeHealthState(node);
  const reviewSignal = reviewIntelligence(node, data);
  const trace = traceMutationPath(node.path, data);
  const action = reviewAction(node, trace);
  const structuralReason = buildStructuralReviewReason(node, trace, data);
  const timelineSignal = timelineCellSignal(node.path, timelineShift);
  return {
    path: node.path,
    type: `${node.organ || node.module || "root"} / ${node.fileRole || "unknown"}`,
    status: node.role === "changed" ? "Mutation origin" : node.role === "impacted" ? `Impacted${node.impactDepth ? ` at depth ${node.impactDepth}` : ""}` : "Unchanged atlas cell",
    reason: impactReason(node),
    tests: summarizeList(node.coverage?.relatedTests, node.coverage?.reason || node.coverage?.status || "not detected"),
    imports: summarizeList(imports, "none recorded"),
    importedBy: summarizeList(importedBy, node.dependentCount ? `${node.dependentCount} dependents` : "none recorded"),
    importPaths: imports,
    importedByPaths: importedBy,
    health,
    healthLabel: health.replace("-", " "),
    reviewSignal,
    timelineSignal: timelineSignal ? `${timelineSignal.label}: ${timelineSignal.detail}` : null,
    action,
    structuralReason,
    checklist: reviewChecklist(node, trace),
    trace,
    sequenceIndex: node.layoutDebug ? `#${node.layoutDebug.sequenceIndex} / ${node.layoutDebug.domainId}` : null,
    contacts: node.layoutDebug ? `${node.layoutDebug.contactEdgeCount} contact bonds` : null,
    closeness: node.layoutDebug?.strongestContacts?.length ? summarizeContactReasons(node.layoutDebug.strongestContacts) : null,
    sourceUrl: githubFileUrl(data, node.path),
    testLinks: githubFileLinks(data, node.coverage?.relatedTests || []),
  };
}

function impactReason(node) {
  if (node.role === "changed") {
    return node.changedLines ? `Changed +${node.added || 0} / -${node.deleted || 0}` : "Changed in diff";
  }
  if (node.role === "impacted") {
    return node.impactDepth ? `Reached through imports at depth ${node.impactDepth}` : "Reached through dependency graph";
  }
  if (node.riskTraits?.length) {
    return node.riskTraits.join(", ");
  }
  return "No active impact signal";
}

function reviewReason(detail, node, data) {
  if (detail?.reasons?.length) {
    return `${detail.reasons.slice(0, 2).join(", ")} · ${reviewIntelligence(node, data)}`;
  }
  if (node?.riskTraits?.length) {
    return `${node.riskTraits.slice(0, 2).join(", ")} · ${reviewIntelligence(node, data)}`;
  }
  return node?.role === "changed" ? `mutation origin · ${reviewIntelligence(node, data)}` : reviewIntelligence(node, data);
}

function summarizeList(values, fallback) {
  if (!values?.length) {
    return fallback;
  }
  if (values.length <= 2) {
    return values.join(", ");
  }
  return `${values.slice(0, 2).join(", ")} +${values.length - 2}`;
}

function summarizeContactReasons(contacts) {
  return contacts
    .slice(0, 2)
    .map((contact) => `${contact.path} (${contact.reasons.join("/")})`)
    .join(", ");
}

function shortFileName(path) {
  return String(path || "").split("/").filter(Boolean).pop() || path;
}

function reviewIntelligence(node, data) {
  if (!node) {
    return "no node signal";
  }
  const importedByCount = data.edges?.filter((edge) => edge.target === node.path).length || node.dependentCount || 0;
  const importsCount = data.edges?.filter((edge) => edge.source === node.path).length || 0;
  const centrality = importedByCount >= 5 ? "high fanout" : importedByCount >= 2 ? "shared dependency" : "local dependency";
  const testSignal = node.coverage?.status === "missing" ? "weak tests" : node.coverage?.status === "nearby" || node.coverage?.status === "changed" ? "test nearby" : node.isTest ? "test file" : "test unknown";
  const riskSignal = node.riskTraits?.length ? node.riskTraits.slice(0, 2).join("/") : node.isBoundary ? "boundary" : node.fileRole === "config/build/CI" || node.fileRole === "dependency/lockfile" ? "control surface" : "low risk";
  const spread = impactSpreadLabel(data);
  return `${centrality}, ${testSignal}, ${riskSignal}, ${spread}`;
}

function impactSpreadLabel(data) {
  const changed = data.summary?.directlyChangedFiles || 0;
  const impacted = data.summary?.indirectlyImpactedFiles || 0;
  const repoFiles = data.summary?.repoFiles || data.nodes?.length || 1;
  const ratio = impacted / Math.max(repoFiles, 1);
  if (ratio > 0.18 || impacted > changed * 4) {
    return "systemic spread";
  }
  if (impacted > 0) {
    return "regional spread";
  }
  return "local spread";
}
