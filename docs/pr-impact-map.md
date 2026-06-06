# PR Impact Map

PR Impact Map is a repo-native CLI that estimates the review blast radius for a pull request. It compares two git refs, builds a conservative file-level dependency graph, and writes a Markdown report plus a Mermaid graph.

It can also generate an abstract Three.js artifact called **Impact Organism**. The organism view turns the repository into tissue-like clusters of file cells so reviewers can quickly see whether a change is isolated, spreading, near a critical boundary, or missing nearby test coverage.

## Run Locally

From the repository root:

```bash
npm ci
npm run build:organism-viewer
```

```bash
python3 scripts/pr-impact-map.py \
  --base origin/main \
  --head HEAD \
  --out pr-impact-map.md \
  --json-out pr-impact-map.json \
  --organism-out pr-impact-organism.html \
  --organism-scope impact \
  --format markdown \
  --max-depth 2
```

Outputs:

- `pr-impact-map.md`: Markdown report suitable for a GitHub PR comment.
- `pr-impact-map.mmd`: Mermaid impact graph.
- `pr-impact-map.json`: Structured impact data used by richer renderers.
- `pr-impact-organism.html`: Standalone Three.js organism view.

Use `--diagram-out <path>` to choose a different Mermaid output path.
Use `--json-out <path>` and `--organism-out <path>` when you want the structured data and Three.js artifact.
Use `--organism-scope full` when you want an atlas view of the whole repo organism instead of the default focused impact view.

The organism renderer is a small Vite/React frontend under `viewer/`. Build it before generating `--organism-out`; the Python CLI injects PR impact data into the built single-file template.

## Paste a GitHub Repository or Commit URL

For local exploration, run the analyzer server:

```bash
npm run dev:analyze
```

Open the printed local URL, paste a GitHub repository URL to analyze the latest commit on its default branch:

```text
https://github.com/facebook/react
```

You can also paste a specific GitHub commit URL like:

```text
https://github.com/facebook/react/commit/b91823e21434ac665450e67ddc6f816710255938
```

The viewer posts to `/api/analyze-commit`, the local server keeps a cached clone of the public repository, compares the resolved commit with its first parent, and returns fresh impact JSON to the TanStack/React viewer. No GitHub PR comment is created.

This mode currently supports public `github.com/<owner>/<repo>` and `github.com/<owner>/<repo>/commit/<sha>` URLs. Standalone HTML artifacts generated in CI still work without a server, but pasted URLs require `npm run dev:analyze`.

Repository clones are cached at `~/.cache/pr-impact-map/repos/<owner>/<repo>` by default, so analyzing a second commit from the same repo fetches into the existing clone instead of cloning again. Set `PR_IMPACT_MAP_CACHE_DIR=/path/to/cache` to use a different location, or delete that cache directory to force fresh clones.

## Pick a Local Repository

You can also map private repositories without GitHub or the CLI:

```bash
npm run dev:analyze
```

Open the printed local URL, switch to **Local repository**, browse to a git repo under your home directory or paste its folder path, then choose base and head refs. The server validates the folder with local `git` commands, runs `scripts/pr-impact-map.py` in that repo, and renders the impact map plus Markdown summary in the existing viewer.

Local mode does not clone, upload, or call GitHub. Recent repos are remembered by the browser on your machine. Dependency graph edges are strongest for JavaScript/TypeScript including aliases, Python, and Go; other tracked files still appear in Atlas even when no dependency edges can be inferred.

## What It Analyzes

The script reads:

- `git diff --name-status BASE...HEAD` for directly changed files.
- `git diff --numstat BASE...HEAD` for changed-line counts.
- `git log --since=90 days ago` for simple churn detection.

Atlas cells come from `git ls-files`, so every tracked file appears in the full organism even when the analyzer cannot infer dependencies for that file type.

Markdown-only runs build a conservative dependency graph centered on the changed source files and the reverse dependents found within `--max-depth`. JSON and organism artifacts parse the whole supported source set so Atlas edges and dependent counts describe the full repo:

- JavaScript/TypeScript: `import`, `export ... from`, `require(...)`, and static dynamic `import(...)` with relative path resolution, local `tsconfig.json` / `jsconfig.json` path aliases, and root `package.json` workspaces for `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, and `index` files.
- Python: `import x`, `from x import y`, and relative imports where they can be mapped to local files.
- Go: package imports when they can be matched to local `.go` files.

Non-relative package imports are skipped unless they resolve confidently through local JS/TS path aliases or package workspaces. Confidently resolved local imports are drawn as solid dependency arteries; unresolved or ambiguous local best-effort matches are retained as inferred edges.

File roles are generic:

- `source`: supported JS/TS, Python, or Go source files.
- `test`: test/spec files or files under common test directories.
- `config/build/CI`: CI, deployment, build, lint, app, and environment config files.
- `docs`: Markdown and common text documentation.
- `asset`: images, fonts, media, and other visual/static assets.
- `dependency/lockfile`: package manifests and lockfiles.
- `generated`: generated/build-output-like paths.
- `unknown`: tracked files that do not fit the above categories.

## Risk Score

The report emits `LOW`, `MEDIUM`, or `HIGH` with the score and top drivers.

Current model:

- `+1` per directly changed production file.
- `+1` per 100 changed lines.
- `+2` when changed files touch API, route, handler, database, auth, security, permissions, config, CI, or deployment boundaries.
- `+1` when changed files touch dependency/package files or shared/public/generated utility boundaries.
- `+1` per 5 indirectly impacted files.
- `+2` when 3 or more production files changed and no test files changed.
- `+1` when a changed file has 10 or more commits in the last 90 days.

Levels:

- `LOW`: score 0-3
- `MEDIUM`: score 4-7
- `HIGH`: score 8+

## Reviewer Guidance

Start with the `Reviewer Starting Points` section. It prioritizes directly changed files that match boundary heuristics, have many dependents, have high churn, or have larger diffs. The `Indirect Impact` section lists files that depend on changed files up to `--max-depth`.

The Mermaid diagram uses:

- Red nodes for directly changed files.
- Blue nodes for indirectly impacted files.

Solid edges are confidently resolved local dependencies; dashed edges are inferred local best-effort matches.

## Impact Organism

The organism view is a static HTML artifact powered by a TanStack Router + React + Three.js viewer. It is meant for local inspection or CI artifact download, not direct embedding in a GitHub PR comment.

Scopes:

- `impact`: the default focused view. It shows only directly changed files and indirectly impacted files.
- `full`: atlas view. It renders every tracked repo file as the primary organism using opaque `THREE.InstancedMesh` cells. Cells are colored by generic file role, spatially grouped by repo organ, and dependency edges are drawn across the whole parsed repo.

Inside the generated HTML, use the `Impact` / `Atlas` toggle in the summary panel to switch views. You can also open a specific scope directly with `?scope=impact` or `?scope=full`.

Atlas starts farther back for large repositories and allows a wider wheel-zoom range, so large organisms such as React can be viewed as a whole before zooming into individual organs.

Visual encoding:

- Generic organs come from stable paths: `packages/<name>`, `apps/<name>`, `src/features/<name>`, top-level folders, or `root`.
- Files become cells, including docs, assets, configs, lockfiles, generated files, and unknown tracked files.
- In impact view, directly changed files pulse warm red/orange.
- In impact view, indirectly impacted files glow blue.
- In impact view, boundary files get a gold nucleus/ring.
- In impact view, test files get a pale immune-cell satellite.
- In atlas view, all tracked files are visible as solid, colorful organism cells, with role colors and blended changed/impacted tinting.
- In atlas view, local imports/dependencies are drawn across the organism so the full codebase structure remains connected.
- Review priority cells get a light ring and the priority path is drawn through the organism.
- Changed source files get a coverage aura: changed related tests, nearby related tests, or missing nearby tests.
- Risk heat appears on cells with generic risk traits such as large diff, many dependents, public interface, dependency/config/CI touch, missing tests, or high churn.
- Imports become vein-like connections.
- Higher risk increases the warmth and pulse intensity.
- Hover or keyboard-focus legend rows to dim unrelated cells and highlight the cells or connections matching that encoding.

The layout is deterministic from file paths, so the same diff produces a stable organism shape. The view supports hover details, drag rotation, and wheel zoom.

GitHub PR comments cannot execute Three.js. The workflow therefore comments with Markdown and Mermaid, then uploads `pr-impact-organism.html` as an artifact for the richer view.

## CI

`.github/workflows/pr-impact-map.yml` runs on `pull_request`, builds the organism viewer, generates the report, uploads `pr-impact-map.md`, `pr-impact-map.mmd`, `pr-impact-map.json`, and `pr-impact-organism.html`, and creates or updates one PR comment marked with `<!-- pr-impact-map -->`.

The workflow uses Python plus Node.js from the GitHub runner. The generated organism HTML is self-contained after the viewer build; it does not need a dev server or CDN when opened.

## Tests

Run the smoke test:

```bash
npm ci
npm test
```

The test creates a temporary git repo, modifies a shared TypeScript file, and verifies the report finds a reverse dependency. It also checks that the JSON and Three.js organism artifacts are generated.
