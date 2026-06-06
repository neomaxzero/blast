#!/usr/bin/env node
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, mkdtempSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TEMPLATE_PATH = join(ROOT, "viewer", "dist", "pr-impact-organism.template.html");
const SCRIPT_PATH = join(ROOT, "scripts", "pr-impact-map.py");
const DEFAULT_PORT = 8787;
const MAX_BODY_BYTES = 16 * 1024;
const COMMAND_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_CACHE_DIR = join(homedir(), ".cache", "pr-impact-map", "repos");
const DEFAULT_HISTORY_COMMITS = 8;
const MAX_HISTORY_COMMITS = 20;
const MAX_RECENT_COMMITS = 16;

export function parseGitHubCommitUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Paste a valid GitHub repository or commit URL.");
  }

  if (url.hostname !== "github.com") {
    throw new Error("Only github.com repository and commit URLs are supported right now.");
  }

  const commitMatch = url.pathname.match(/^\/([^/]+)\/([^/]+)\/commit\/([0-9a-fA-F]{7,40})\/?$/);
  if (commitMatch) {
    return {
      owner: commitMatch[1],
      repo: commitMatch[2],
      sha: commitMatch[3],
      repositoryUrl: `https://github.com/${commitMatch[1]}/${commitMatch[2]}.git`,
      commitUrl: `https://github.com/${commitMatch[1]}/${commitMatch[2]}/commit/${commitMatch[3]}`,
      inputType: "commit",
    };
  }

  const repoMatch = url.pathname.match(/^\/([^/]+)\/([^/]+?)\/?$/);
  if (!repoMatch) {
    throw new Error("Use a URL like https://github.com/owner/repo or https://github.com/owner/repo/commit/sha.");
  }
  const repo = repoMatch[2].replace(/\.git$/, "");
  if (!repo) {
    throw new Error("Use a URL like https://github.com/owner/repo or https://github.com/owner/repo/commit/sha.");
  }
  return {
    owner: repoMatch[1],
    repo,
    sha: null,
    repositoryUrl: `https://github.com/${repoMatch[1]}/${repo}.git`,
    commitUrl: null,
    inputType: "repository",
  };
}

export function repositoryCacheDir(commit, cacheRoot = cacheRootDir()) {
  return join(cacheRoot, sanitizePathSegment(commit.owner), sanitizePathSegment(commit.repo));
}

export function cacheRootDir() {
  return process.env.PR_IMPACT_MAP_CACHE_DIR || DEFAULT_CACHE_DIR;
}

export function localBrowseRoot() {
  return realpathSync(resolve(process.env.PR_IMPACT_MAP_BROWSE_ROOT || homedir()));
}

export function analyzeGitHubCommit({ url, maxDepth = 2, scope = "impact" }) {
  const startedAt = Date.now();
  const commit = parseGitHubCommitUrl(url);
  const depth = normalizeMaxDepth(maxDepth);
  const organismScope = normalizeOrganismScope(scope);
  const workspace = mkdtempSync(join(tmpdir(), "pr-impact-map-output-"));
  const { cloneDir, cacheHit } = ensureCachedRepository(commit);
  const outPath = join(workspace, "pr-impact-map.md");
  const jsonPath = join(workspace, "pr-impact-map.json");

  try {
    run("git", ["remote", "set-url", "origin", commit.repositoryUrl], cloneDir);
    const fetchRef = commit.sha || "HEAD";
    run("git", ["fetch", "--depth=2", "--quiet", "origin", fetchRef], cloneDir);
    const resolvedSha = run("git", ["rev-parse", "FETCH_HEAD"], cloneDir).trim();
    run("git", ["checkout", "--force", "--quiet", resolvedSha], cloneDir);
    const parent = run("git", ["rev-parse", `${resolvedSha}^`], cloneDir).trim();

    run(
      "python3",
      [
        SCRIPT_PATH,
        "--base",
        parent,
        "--head",
        resolvedSha,
        "--out",
        outPath,
        "--json-out",
        jsonPath,
        "--organism-scope",
        organismScope,
        "--max-depth",
        String(depth),
      ],
      cloneDir,
    );

    const data = JSON.parse(readFileSync(jsonPath, "utf8"));
    data.meta = {
      ...data.meta,
      sourceUrl: `https://github.com/${commit.owner}/${commit.repo}/commit/${resolvedSha}`,
      repository: `${commit.owner}/${commit.repo}`,
      commit: resolvedSha,
      analyzedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      cache: {
        hit: cacheHit,
        path: cloneDir,
      },
    };

    return {
      data,
      markdown: readFileSync(outPath, "utf8"),
    };
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

export function analyzeGitHubBranchHistory({ url, branch = "HEAD", maxCommits = DEFAULT_HISTORY_COMMITS, maxDepth = 2, scope = "impact" }) {
  const startedAt = Date.now();
  const commit = parseGitHubCommitUrl(url);
  const depth = normalizeMaxDepth(maxDepth);
  const count = normalizeHistoryCommits(maxCommits);
  const organismScope = normalizeOrganismScope(scope);
  const workspace = mkdtempSync(join(tmpdir(), "pr-impact-map-history-"));
  const { cloneDir, cacheHit } = ensureCachedRepository(commit);
  const ref = normalizeBranchRef(branch);

  try {
    run("git", ["remote", "set-url", "origin", commit.repositoryUrl], cloneDir);
    run("git", ["fetch", "--depth", String(count + 1), "--quiet", "origin", ref], cloneDir);
    const fetchedHead = run("git", ["rev-parse", "FETCH_HEAD"], cloneDir).trim();
    const commits = run("git", ["rev-list", "--first-parent", "--reverse", "--max-count", String(count), fetchedHead], cloneDir)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    if (!commits.length) {
      throw new Error("No commits found for that branch/ref.");
    }

    const frames = [];
    for (const [index, sha] of commits.entries()) {
      const parent = run("git", ["rev-parse", `${sha}^`], cloneDir, { allowFailure: true }).trim();
      if (!parent) {
        continue;
      }

      const outPath = join(workspace, `frame-${index}.md`);
      const jsonPath = join(workspace, `frame-${index}.json`);
      run("git", ["checkout", "--force", "--quiet", sha], cloneDir);
      run(
        "python3",
        [
          SCRIPT_PATH,
          "--base",
          parent,
          "--head",
          sha,
          "--out",
          outPath,
          "--json-out",
          jsonPath,
          "--organism-scope",
          organismScope,
          "--max-depth",
          String(depth),
        ],
        cloneDir,
      );

      const data = JSON.parse(readFileSync(jsonPath, "utf8"));
      const subject = run("git", ["show", "-s", "--format=%s", sha], cloneDir).trim();
      const authoredAt = run("git", ["show", "-s", "--format=%cI", sha], cloneDir).trim();
      data.meta = {
        ...data.meta,
        sourceUrl: `https://github.com/${commit.owner}/${commit.repo}/commit/${sha}`,
        repository: `${commit.owner}/${commit.repo}`,
        branch: ref,
        commit: sha,
        commitSubject: subject,
        committedAt: authoredAt,
        analyzedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        timeline: {
          index: frames.length,
          total: null,
          branch: ref,
        },
        cache: {
          hit: cacheHit,
          path: cloneDir,
        },
      };
      frames.push({ sha, parent, subject, committedAt: authoredAt, data });
    }

    if (!frames.length) {
      throw new Error("No analyzable commits found. Try a ref with at least one parent commit.");
    }

    frames.forEach((frame, index) => {
      frame.data.meta.timeline = {
        ...frame.data.meta.timeline,
        index,
        total: frames.length,
      };
    });

    return {
      meta: {
        repository: `${commit.owner}/${commit.repo}`,
        branch: ref,
        requestedCommits: count,
        analyzedCommits: frames.length,
        durationMs: Date.now() - startedAt,
        cache: {
          hit: cacheHit,
          path: cloneDir,
        },
      },
      frames,
    };
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

export function browseLocalDirectories(rawPath = localBrowseRoot()) {
  const root = localBrowseRoot();
  const directory = resolveLocalPath(rawPath, root);
  const entries = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => {
      const path = join(directory, entry.name);
      return {
        name: entry.name,
        path,
        isGitRepo: existsSync(join(path, ".git")),
      };
    })
    .sort((a, b) => Number(b.isGitRepo) - Number(a.isGitRepo) || a.name.localeCompare(b.name));

  return {
    root,
    path: directory,
    parent: directory === root ? null : dirname(directory),
    entries,
  };
}

export function validateLocalRepository(rawPath) {
  const root = localBrowseRoot();
  const inputPath = resolveLocalPath(rawPath, root);
  const repoRoot = run("git", ["rev-parse", "--show-toplevel"], inputPath).trim();
  const normalizedRepoRoot = assertWithinLocalRoot(realpathSync(repoRoot), root);
  const currentBranch = run("git", ["branch", "--show-current"], normalizedRepoRoot, { allowFailure: true }).trim();
  const head = run("git", ["rev-parse", "--short", "HEAD"], normalizedRepoRoot, { allowFailure: true }).trim();

  return {
    name: basename(normalizedRepoRoot),
    path: normalizedRepoRoot,
    currentBranch: currentBranch || null,
    head: head || null,
  };
}

export function listLocalRepositoryRefs(rawRepoPath) {
  const repo = validateLocalRepository(rawRepoPath);
  const branches = listRefs(repo.path, "refs/heads", "branch");
  const remotes = listRefs(repo.path, "refs/remotes", "remote").filter((ref) => !ref.name.endsWith("/HEAD"));
  const tags = listRefs(repo.path, "refs/tags", "tag");
  const commits = listRecentCommits(repo.path);
  const defaults = defaultLocalRefs(repo.path, branches, remotes, repo.currentBranch);

  return {
    repo,
    defaults,
    refs: {
      branches,
      remotes,
      tags,
      commits,
    },
  };
}

export function analyzeLocalRepository({ repoPath, base, head, maxDepth = 2, scope = "impact" }) {
  const startedAt = Date.now();
  const repo = validateLocalRepository(repoPath);
  const depth = normalizeMaxDepth(maxDepth);
  const organismScope = normalizeOrganismScope(scope);
  const baseRef = normalizeLocalRef(base || "HEAD~1");
  const headRef = normalizeLocalRef(head || "HEAD");
  const workspace = mkdtempSync(join(tmpdir(), "pr-impact-map-local-"));
  const outPath = join(workspace, "pr-impact-map.md");
  const jsonPath = join(workspace, "pr-impact-map.json");

  try {
    run("git", ["rev-parse", "--verify", `${baseRef}^{commit}`], repo.path);
    run("git", ["rev-parse", "--verify", `${headRef}^{commit}`], repo.path);
    run(
      "python3",
      [
        SCRIPT_PATH,
        "--base",
        baseRef,
        "--head",
        headRef,
        "--out",
        outPath,
        "--json-out",
        jsonPath,
        "--organism-scope",
        organismScope,
        "--max-depth",
        String(depth),
      ],
      repo.path,
    );

    const data = JSON.parse(readFileSync(jsonPath, "utf8"));
    data.meta = {
      ...data.meta,
      sourceType: "local",
      repository: repo.name,
      repoPath: repo.path,
      base: baseRef,
      head: headRef,
      analyzedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    };

    return {
      data,
      markdown: readFileSync(outPath, "utf8"),
    };
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

function ensureCachedRepository(commit) {
  const cacheRoot = cacheRootDir();
  const cloneDir = repositoryCacheDir(commit, cacheRoot);
  mkdirSync(cacheRoot, { recursive: true });

  if (existsSync(join(cloneDir, ".git"))) {
    return { cloneDir, cacheHit: true };
  }

  rmSync(cloneDir, { recursive: true, force: true });
  mkdirSync(dirname(cloneDir), { recursive: true });
  run("git", ["clone", "--filter=blob:none", "--no-checkout", "--quiet", commit.repositoryUrl, cloneDir], cacheRoot);
  return { cloneDir, cacheHit: false };
}

function resolveLocalPath(rawPath, root = localBrowseRoot()) {
  const candidate = resolve(String(rawPath || root).replace(/^~(?=$|\/)/, homedir()));
  const real = realpathSync(candidate);
  const stat = statSync(real);
  if (!stat.isDirectory()) {
    throw new Error("Choose a folder.");
  }
  return assertWithinLocalRoot(real, root);
}

function assertWithinLocalRoot(path, root = localBrowseRoot()) {
  const rel = relative(root, path);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    return path;
  }
  throw new Error("Local repository picker is limited to the configured browse root.");
}

function listRefs(repoPath, namespace, kind) {
  const raw = run(
    "git",
    ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)%00%(objectname:short)%00%(committerdate:iso8601)%00%(subject)", namespace],
    repoPath,
    { allowFailure: true },
  );
  return raw
    .split("\n")
    .map((line) => {
      const [name, shortSha, date, subject] = line.split("\0");
      if (!name) {
        return null;
      }
      return {
        kind,
        name,
        value: name,
        shortSha: shortSha || null,
        date: date || null,
        subject: subject || "",
      };
    })
    .filter(Boolean);
}

function listRecentCommits(repoPath) {
  const raw = run("git", ["log", `--max-count=${MAX_RECENT_COMMITS}`, "--format=%H%x00%h%x00%cI%x00%s"], repoPath, { allowFailure: true });
  return raw
    .split("\n")
    .map((line) => {
      const [sha, shortSha, date, subject] = line.split("\0");
      if (!sha) {
        return null;
      }
      return {
        kind: "commit",
        name: `${shortSha} ${subject || "Commit"}`,
        value: sha,
        shortSha,
        date: date || null,
        subject: subject || "",
      };
    })
    .filter(Boolean);
}

function defaultLocalRefs(repoPath, branches, remotes, currentBranch) {
  const branchNames = new Set(branches.map((ref) => ref.name));
  const remoteNames = new Set(remotes.map((ref) => ref.name));
  const originHead = run("git", ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], repoPath, { allowFailure: true }).trim();
  const upstream = run("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], repoPath, { allowFailure: true }).trim();
  const base = [originHead, branchNames.has("main") ? "main" : "", branchNames.has("master") ? "master" : "", upstream, remoteNames.has("origin/main") ? "origin/main" : "", remoteNames.has("origin/master") ? "origin/master" : "", "HEAD~1"].find(Boolean);
  const head = currentBranch || "HEAD";
  return { base, head };
}

function sanitizePathSegment(value) {
  return String(value).replace(/[^A-Za-z0-9._-]/g, "-");
}

export function createAppServer() {
  return createServer(async (request, response) => {
    const requestUrl = new URL(request.url || "/", `http://${request.headers.host || "127.0.0.1"}`);

    if (requestUrl.pathname === "/healthz") {
      sendJson(response, 200, { ok: true });
      return;
    }

    if (requestUrl.pathname === "/api/analyze-commit") {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST for commit analysis." });
        return;
      }

      try {
        const body = await readJsonBody(request);
        const result = analyzeGitHubCommit({
          url: body.url,
          maxDepth: body.maxDepth,
          scope: body.scope,
        });
        sendJson(response, 200, result);
      } catch (error) {
        sendJson(response, 400, { error: error.message || "Commit analysis failed." });
      }
      return;
    }

    if (requestUrl.pathname === "/api/analyze-history") {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST for history analysis." });
        return;
      }

      try {
        const body = await readJsonBody(request);
        const result = analyzeGitHubBranchHistory({
          url: body.url,
          branch: body.branch,
          maxCommits: body.maxCommits,
          maxDepth: body.maxDepth,
          scope: body.scope,
        });
        sendJson(response, 200, result);
      } catch (error) {
        sendJson(response, 400, { error: error.message || "Branch history analysis failed." });
      }
      return;
    }

    if (requestUrl.pathname === "/api/local/browse") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET for local browsing." });
        return;
      }

      try {
        sendJson(response, 200, browseLocalDirectories(requestUrl.searchParams.get("path") || undefined));
      } catch (error) {
        sendJson(response, 400, { error: error.message || "Could not browse that folder." });
      }
      return;
    }

    if (requestUrl.pathname === "/api/local/repo") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET for local repo validation." });
        return;
      }

      try {
        const repoPath = requestUrl.searchParams.get("path");
        if (!repoPath) {
          throw new Error("Choose a local repository path.");
        }
        sendJson(response, 200, validateLocalRepository(repoPath));
      } catch (error) {
        sendJson(response, 400, { error: error.message || "That folder is not a git repository." });
      }
      return;
    }

    if (requestUrl.pathname === "/api/local/refs") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET for local refs." });
        return;
      }

      try {
        const repoPath = requestUrl.searchParams.get("repoPath");
        if (!repoPath) {
          throw new Error("Choose a local repository path.");
        }
        sendJson(response, 200, listLocalRepositoryRefs(repoPath));
      } catch (error) {
        sendJson(response, 400, { error: error.message || "Could not read refs for that repository." });
      }
      return;
    }

    if (requestUrl.pathname === "/api/analyze-local") {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST for local analysis." });
        return;
      }

      try {
        const body = await readJsonBody(request);
        const result = analyzeLocalRepository({
          repoPath: body.repoPath,
          base: body.base,
          head: body.head,
          maxDepth: body.maxDepth,
          scope: body.scope,
        });
        sendJson(response, 200, result);
      } catch (error) {
        sendJson(response, 400, { error: error.message || "Local repository analysis failed." });
      }
      return;
    }

    let template;
    try {
      template = readFileSync(TEMPLATE_PATH, "utf8");
    } catch {
      sendPlainText(response, 503, "Viewer template is not built yet. Wait for the dev build to finish, then refresh.");
      return;
    }

    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(template);
  });
}

function normalizeMaxDepth(value) {
  const depth = Number.parseInt(String(value ?? 2), 10);
  if (!Number.isFinite(depth)) {
    return 2;
  }
  return Math.max(1, Math.min(depth, 5));
}

function normalizeOrganismScope(value) {
  return value === "full" || value === "health" ? "full" : "impact";
}

export function normalizeHistoryCommits(value) {
  const count = Number.parseInt(String(value ?? DEFAULT_HISTORY_COMMITS), 10);
  if (!Number.isFinite(count)) {
    return DEFAULT_HISTORY_COMMITS;
  }
  return Math.max(2, Math.min(count, MAX_HISTORY_COMMITS));
}

export function normalizeBranchRef(value) {
  let ref = String(value || "HEAD").trim();
  if (ref.startsWith("origin/")) {
    ref = ref.slice("origin/".length);
  }
  if (!ref) {
    return "HEAD";
  }
  if (!/^[A-Za-z0-9._/@-]+$/.test(ref) || ref.includes("..") || ref.includes("@{") || ref.startsWith("-")) {
    throw new Error("Branch/ref contains unsupported characters.");
  }
  return ref;
}

export function normalizeLocalRef(value) {
  const ref = String(value || "").trim();
  if (!ref) {
    throw new Error("Choose both base and head refs.");
  }
  if (!/^[A-Za-z0-9._/@~^:-]+$/.test(ref) || ref.includes("..") || ref.includes("@{") || ref.startsWith("-")) {
    throw new Error("Ref contains unsupported characters.");
  }
  return ref;
}

function run(command, args, cwd, options = {}) {
  try {
    return execFileSync(command, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    if (options.allowFailure) {
      return "";
    }
    const stderr = String(error.stderr || "").trim();
    const stdout = String(error.stdout || "").trim();
    throw new Error(stderr || stdout || `${command} ${args.join(" ")} failed`);
  }
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) {
        reject(new Error("Request body is too large."));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(raw || "{}"));
      } catch {
        reject(new Error("Request body must be JSON."));
      }
    });
    request.on("error", reject);
  });
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function sendPlainText(response, status, message) {
  response.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(message);
}

function portFromArgs(argv) {
  const index = argv.indexOf("--port");
  if (index >= 0 && argv[index + 1]) {
    return Number.parseInt(argv[index + 1], 10) || DEFAULT_PORT;
  }
  return Number.parseInt(process.env.PORT || "", 10) || DEFAULT_PORT;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = portFromArgs(process.argv.slice(2));
  const server = createAppServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`PR Impact Map analyzer running at http://127.0.0.1:${port}`);
  });
}
