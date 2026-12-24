import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const temp = mkdtempSync(join(root, "node_modules", "mailflare-list-window-"));
after(() => rmSync(temp, { recursive: true, force: true }));
await build({ entryPoints: [join(root, "packages/plugin-app-email/src/system/components/messages/message-list-window-utils.ts")], outfile: join(temp, "w.mjs"), bundle: true, platform: "node", format: "esm", logLevel: "silent" });
const { getPageHeights, getActivePages, MAX_ACTIVE_PAGES } = await import(pathToFileURL(join(temp, "w.mjs")).href);

test("a first page measured with too few rows cannot make every page of a large Inbox load", () => {
	// 7,827 conversations, first page measured at 12 px (e.g. while its rows were not rendered yet).
	const heights = getPageHeights({ 0: 12 }, 25, 7827);
	const active = getActivePages(heights, 0, 1200, new Set());
	assert.ok(active.length <= MAX_ACTIVE_PAGES, `loaded ${active.length} pages`);
	assert.equal(active[0], 0);
});

test("the window still follows the scroll position and keeps pinned pages", () => {
	const heights = getPageHeights({ 0: 25 * 86 }, 25, 7827);
	const active = getActivePages(heights, 100 * 25 * 86, 1200, new Set([0]));
	assert.ok(active.includes(0));
	assert.ok(active.includes(100));
	assert.ok(active.length <= MAX_ACTIVE_PAGES + 1);
});
