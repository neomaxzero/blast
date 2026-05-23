import React, { useEffect, useRef, useState } from "react";
import { createOrganismScene } from "./organismScene.js";

const DEFAULT_COMMIT_URL = "https://github.com/facebook/react/commit/b91823e21434ac665450e67ddc6f816710255938";

export function OrganismPage({ data, scope, setScope }) {
  const canvasRef = useRef(null);
  const [currentData, setCurrentData] = useState(data);
  const [commitUrl, setCommitUrl] = useState(DEFAULT_COMMIT_URL);
  const [analysisState, setAnalysisState] = useState({ kind: "idle", message: "" });
  const [activeLegendFilter, setActiveLegendFilter] = useState(null);
  const activeScope = scope === "full" || scope === "impact" ? scope : currentData.meta.organismScope || "impact";
  const isAtlas = activeScope === "full";
  const isLoading = analysisState.kind === "loading";
  const viewLabel = isAtlas ? "full organism, all connections" : "impact set only";

  useEffect(() => {
    if (!canvasRef.current) {
      return undefined;
    }

    const scene = createOrganismScene({
      canvas: canvasRef.current,
      data: currentData,
      scope: activeScope,
    });

    return () => scene.dispose();
  }, [currentData, activeScope]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pr-impact-map:legend-highlight", { detail: { filter: activeLegendFilter } }));
    return () => {
      window.dispatchEvent(new CustomEvent("pr-impact-map:legend-highlight", { detail: { filter: null } }));
    };
  }, [activeLegendFilter, activeScope, currentData]);

  async function handleCommitSubmit(event) {
    event.preventDefault();
    const url = commitUrl.trim();
    if (!url) {
      setAnalysisState({ kind: "error", message: "Paste a GitHub commit URL first." });
      return;
    }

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

      setCurrentData(payload.data);
      const cacheLabel = payload.data.meta.cache?.hit ? "cached clone" : "new clone";
      setAnalysisState({
        kind: "success",
        message: `${payload.data.meta.repository || "Repository"} mapped in ${Math.round((payload.data.meta.durationMs || 0) / 1000)}s · ${cacheLabel}.`,
      });
    } catch (error) {
      setAnalysisState({
        kind: "error",
        message: `${error.message || "Analysis failed"} Run npm run dev:analyze and open the local URL.`,
      });
    }
  }

  return (
    <>
      <canvas ref={canvasRef} id="organism-canvas" aria-label="Three.js PR impact organism" />

      <section className="hud" aria-label="Impact summary">
        <div className="risk" id="risk-pill">
          {currentData.risk.level} / {currentData.risk.score}
        </div>
        <h1>Impact Organism</h1>
        <div className="subtle" id="comparison">
          {shortRef(currentData.meta.base)} -&gt; {shortRef(currentData.meta.head)} · {viewLabel}
        </div>
        <div className="scope-toggle" aria-label="Organism scope">
          <button type="button" data-scope="impact" aria-pressed={activeScope === "impact"} onClick={() => setScope("impact")}>
            Impact
          </button>
          <button type="button" data-scope="full" aria-pressed={activeScope === "full"} onClick={() => setScope("full")}>
            Atlas
          </button>
        </div>
        <div className="meta">
          <Metric value={currentData.summary.directlyChangedFiles} label="changed" />
          <Metric value={currentData.summary.indirectlyImpactedFiles} label="impacted" />
          <Metric value={isAtlas ? currentData.summary.repoFiles || currentData.summary.repoSourceFiles : currentData.summary.touchedModules} label={isAtlas ? "repo cells" : "areas"} />
        </div>
        <form className="commit-form" onSubmit={handleCommitSubmit}>
          <label htmlFor="commit-url">Analyze GitHub commit</label>
          <div className="commit-control">
            <input
              id="commit-url"
              type="url"
              inputMode="url"
              value={commitUrl}
              placeholder="https://github.com/owner/repo/commit/sha"
              disabled={isLoading}
              onChange={(event) => setCommitUrl(event.target.value)}
            />
            <button type="submit" disabled={isLoading || !commitUrl.trim()}>
              {isLoading ? "Mapping" : "Analyze"}
            </button>
          </div>
          <div className={`analysis-status ${analysisState.kind}`} aria-live="polite">
            {analysisState.message || "Local analyzer required for pasted URLs."}
          </div>
        </form>
      </section>

      <aside className="legend" aria-label="Visual encoding">
        <h2>Cell encoding</h2>
        {isAtlas ? (
          <>
            <LegendRow color="#4f95d4" label="Source" value="code tissue" filter="fileRole:source" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#68b985" label="Test" value="coverage" filter="fileRole:test" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#c79a43" label="Config / CI" value="boundary" filter="fileRole:config/build/CI" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#8977c8" label="Docs" value="knowledge" filter="fileRole:docs" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#b57f3d" label="Asset" value="media" filter="fileRole:asset" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#d47f54" label="Dependency" value="lockfile" filter="fileRole:dependency/lockfile" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#d47f54" label="Changed tint" value="warm cell" filter="impact:changed" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#4d9ab0" label="Impacted tint" value="cool cell" filter="impact:impacted" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#ff7043" label="Risk heat" value="review risk" filter="signal:risk" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#fff2bd" label="Review path" value="inspect order" filter="signal:review" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#6e8794" label="Connection" value="local import" filter="edge:dependency" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
          </>
        ) : (
          <>
            <LegendRow color="var(--warm)" label="Changed cell" value="warm pulse" filter="impact:changed" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--blue)" label="Impacted cell" value="blue glow" filter="impact:impacted" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--vital)" label="Boundary" value="nucleus ring" filter="signal:boundary" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="var(--immune)" label="Test" value="immune tint" filter="signal:test" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#ff7043" label="Coverage aura" value="test signal" filter="signal:coverage" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
            <LegendRow color="#fff2bd" label="Review path" value="inspect order" filter="signal:review" activeFilter={activeLegendFilter} setActiveFilter={setActiveLegendFilter} />
          </>
        )}
      </aside>

      <aside className="review" aria-label="Reviewer starting points">
        <h2>Inspect first</h2>
        <ol>
          {currentData.reviewPriority.map((path) => (
            <li key={path} title={path}>
              {path}
            </li>
          ))}
        </ol>
      </aside>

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

function shortRef(ref) {
  const value = String(ref || "");
  return value.length > 13 ? value.slice(0, 12) : value;
}
