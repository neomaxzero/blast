import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { parseGitHubCommitUrl, repositoryCacheDir } from "../scripts/pr-impact-map-server.js";
import { atlasCellColor, cameraDistanceBounds } from "../viewer/src/organismScene.js";

test("parses GitHub commit URLs", () => {
  const parsed = parseGitHubCommitUrl("https://github.com/facebook/react/commit/b91823e21434ac665450e67ddc6f816710255938");

  assert.equal(parsed.owner, "facebook");
  assert.equal(parsed.repo, "react");
  assert.equal(parsed.sha, "b91823e21434ac665450e67ddc6f816710255938");
  assert.equal(parsed.repositoryUrl, "https://github.com/facebook/react.git");
});

test("rejects non-commit URLs", () => {
  assert.throws(() => parseGitHubCommitUrl("https://github.com/facebook/react/pull/1"), /owner\/repo\/commit\/sha/);
});

test("rejects non-GitHub URLs", () => {
  assert.throws(() => parseGitHubCommitUrl("https://example.com/facebook/react/commit/b91823e"), /github.com/);
});

test("builds stable repository cache paths", () => {
  const parsed = parseGitHubCommitUrl("https://github.com/facebook/react/commit/b91823e21434ac665450e67ddc6f816710255938");

  assert.equal(repositoryCacheDir(parsed, "/tmp/pr-impact-map-cache"), join("/tmp/pr-impact-map-cache", "facebook", "react"));
});

test("allows large atlas views to zoom out far enough to frame dense repos", () => {
  const smallAtlas = cameraDistanceBounds(true, 300, 30, 20);
  const reactScaleAtlas = cameraDistanceBounds(true, 8000, 140, 900);

  assert.equal(cameraDistanceBounds(false, 8000, 140, 900).max, 180);
  assert.ok(reactScaleAtlas.max > smallAtlas.max);
  assert.ok(reactScaleAtlas.max >= 650);
  assert.ok(reactScaleAtlas.initial < reactScaleAtlas.max);
});

test("uses visible colors for passive atlas cells", () => {
  const sourceColor = atlasCellColor({ path: "packages/react/src/React.js", module: "packages/react", fileRole: "source", role: "unchanged" });
  const docsColor = atlasCellColor({ path: "docs/reference.md", module: "docs", fileRole: "docs", role: "unchanged" });

  assert.notEqual(sourceColor, docsColor);
  assert.ok(sourceColor > 0x303030);
  assert.ok(docsColor > 0x303030);
});
