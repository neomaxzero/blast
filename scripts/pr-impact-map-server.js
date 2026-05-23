#!/usr/bin/env node
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TEMPLATE_PATH = join(ROOT, "viewer", "dist", "pr-impact-organism.template.html");
const SCRIPT_PATH = join(ROOT, "scripts", "pr-impact-map.py");
const DEFAULT_PORT = 8787;
const MAX_BODY_BYTES = 16 * 1024;
const COMMAND_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_CACHE_DIR = join(homedir(), ".cache", "pr-impact-map", "repos");

export function parseGitHubCommitUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Paste a valid GitHub commit URL.");
  }

  if (url.hostname !== "github.com") {
    throw new Error("Only github.com commit URLs are supported right now.");
  }

  const match = url.pathname.match(/^\/([^/]+)\/([^/]+)\/commit\/([0-9a-fA-F]{7,40})\/?$/);
  if (!match) {
    throw new Error("Use a URL like https://github.com/owner/repo/commit/sha.");
  }

  return {
    owner: match[1],
    repo: match[2],
    sha: match[3],
    repositoryUrl: `https://github.com/${match[1]}/${match[2]}.git`,
    commitUrl: `https://github.com/${match[1]}/${match[2]}/commit/${match[3]}`,
  };
}

export function repositoryCacheDir(commit, cacheRoot = cacheRootDir()) {
  return join(cacheRoot, sanitizePathSegment(commit.owner), sanitizePathSegment(commit.repo));
}

export function cacheRootDir() {
  return process.env.PR_IMPACT_MAP_CACHE_DIR || DEFAULT_CACHE_DIR;
}

export function analyzeGitHubCommit({ url, maxDepth = 2, scope = "impact" }) {
  const startedAt = Date.now();
  const commit = parseGitHubCommitUrl(url);
  const depth = normalizeMaxDepth(maxDepth);
  const organismScope = scope === "full" ? "full" : "impact";
  const workspace = mkdtempSync(join(tmpdir(), "pr-impact-map-output-"));
  const { cloneDir, cacheHit } = ensureCachedRepository(commit);
  const outPath = join(workspace, "pr-impact-map.md");
  const jsonPath = join(workspace, "pr-impact-map.json");

  try {
    run("git", ["remote", "set-url", "origin", commit.repositoryUrl], cloneDir);
    run("git", ["fetch", "--depth=2", "--quiet", "origin", commit.sha], cloneDir);
    run("git", ["checkout", "--force", "--quiet", commit.sha], cloneDir);
    const parent = run("git", ["rev-parse", `${commit.sha}^`], cloneDir).trim();

    run(
      "python3",
      [
        SCRIPT_PATH,
        "--base",
        parent,
        "--head",
        commit.sha,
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
      sourceUrl: commit.commitUrl,
      repository: `${commit.owner}/${commit.repo}`,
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

function sanitizePathSegment(value) {
  return String(value).replace(/[^A-Za-z0-9._-]/g, "-");
}

export function createAppServer() {
  const template = readFileSync(TEMPLATE_PATH, "utf8");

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

function run(command, args, cwd) {
  try {
    return execFileSync(command, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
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
