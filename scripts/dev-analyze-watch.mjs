#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync, watch } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAppServer } from "./pr-impact-map-server.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DEFAULT_PORT = 8787;
const WATCH_PATHS = [
  join(ROOT, "viewer", "index.html"),
  join(ROOT, "viewer", "vite.config.js"),
  join(ROOT, "viewer", "scripts"),
  join(ROOT, "viewer", "src"),
];

const port = portFromArgs(process.argv.slice(2));
const server = createAppServer();
let buildProcess = null;
let rebuildQueued = false;
let debounceTimer = null;

server.listen(port, "127.0.0.1", () => {
  console.log(`PR Impact Map analyzer running at http://127.0.0.1:${port}`);
  console.log("Watching viewer files. Refresh the browser after rebuilds finish.");
  runBuild();
});

for (const path of WATCH_PATHS) {
  watchPath(path);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function watchPath(path) {
  if (!existsSync(path)) {
    return;
  }

  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.name === "dist" || entry.name === "node_modules") {
        continue;
      }
      if (entry.isDirectory()) {
        watchPath(join(path, entry.name));
      }
    }
  }

  watch(path, { persistent: true }, () => {
    windowedRebuild();
  });
}

function windowedRebuild() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(runBuild, 120);
}

function runBuild() {
  if (buildProcess) {
    rebuildQueued = true;
    return;
  }

  console.log("Building viewer...");
  buildProcess = spawn("npm", ["run", "build:organism-viewer"], {
    cwd: ROOT,
    stdio: "inherit",
  });

  buildProcess.on("exit", (code, signal) => {
    buildProcess = null;
    if (signal) {
      console.log(`Viewer build stopped by ${signal}`);
    } else if (code === 0) {
      console.log("Viewer rebuild complete.");
    } else {
      console.error(`Viewer build failed with exit code ${code}.`);
    }

    if (rebuildQueued) {
      rebuildQueued = false;
      runBuild();
    }
  });
}

function shutdown() {
  clearTimeout(debounceTimer);
  if (buildProcess) {
    buildProcess.kill("SIGTERM");
  }
  server.close(() => process.exit(0));
}

function portFromArgs(argv) {
  const index = argv.indexOf("--port");
  if (index >= 0 && argv[index + 1]) {
    return Number.parseInt(argv[index + 1], 10) || DEFAULT_PORT;
  }
  return Number.parseInt(process.env.PORT || "", 10) || DEFAULT_PORT;
}
