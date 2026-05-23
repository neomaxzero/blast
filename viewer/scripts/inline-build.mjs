import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const viewerDir = resolve(scriptDir, "..");
const distDir = resolve(viewerDir, "dist");
const inputPath = resolve(distDir, "index.html");
const outputPath = resolve(distDir, "pr-impact-organism.template.html");

let html = await readFile(inputPath, "utf8");

html = await inlineStyles(html);
html = await inlineScripts(html);

if (!html.includes("__PR_IMPACT_DATA__")) {
  throw new Error("Viewer template is missing __PR_IMPACT_DATA__ placeholder");
}

await writeFile(outputPath, html, "utf8");
console.log(`Wrote ${outputPath}`);

async function inlineStyles(markup) {
  return replaceAsync(
    markup,
    /<link rel="stylesheet" crossorigin href="\.\/assets\/([^"]+\.css)">/g,
    async (_match, filename) => {
      const css = await readFile(resolve(distDir, "assets", filename), "utf8");
      return `<style>${css}</style>`;
    },
  );
}

async function inlineScripts(markup) {
  return replaceAsync(
    markup,
    /<script type="module" crossorigin src="\.\/assets\/([^"]+\.js)"><\/script>/g,
    async (_match, filename) => {
      const js = await readFile(resolve(distDir, "assets", filename), "utf8");
      return `<script type="module">${js}</script>`;
    },
  );
}

async function replaceAsync(value, pattern, replacer) {
  const matches = [...value.matchAll(pattern)];
  const replacements = await Promise.all(matches.map((match) => replacer(...match)));
  let index = 0;
  return value.replace(pattern, () => replacements[index++]);
}
