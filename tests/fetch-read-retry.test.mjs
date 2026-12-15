import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = mkdtempSync(join(root, "node_modules", "mailflare-read-retry-"));
after(() => rmSync(temp, { recursive: true, force: true }));
await build({
	entryPoints: [join(root, "src/lib/auth/fetch-retry-utils.ts")],
	outfile: join(temp, "retry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	logLevel: "silent",
});
const { fetchWithReadRetry, isRetryableRead } = await import(pathToFileURL(join(temp, "retry.mjs")).href);
const noWait = async () => {};

test("only reads without a body are retried", () => {
	assert.equal(isRetryableRead("/api/messages"), true);
	assert.equal(isRetryableRead("/api/messages", { method: "head" }), true);
	assert.equal(isRetryableRead("/api/messages", { method: "POST", body: "{}" }), false);
	assert.equal(isRetryableRead("/api/messages", { method: "DELETE" }), false);
});

test("a network failure after waking is retried until a response arrives", async () => {
	let calls = 0;
	const response = await fetchWithReadRetry(async () => {
		calls++;
		if (calls === 1) throw new TypeError("Load failed");
		return new Response("ok", { status: 200 });
	}, undefined, noWait);
	assert.equal(response.status, 200);
	assert.equal(calls, 2);
});

test("a temporary 503 is retried, a 500 or 401 is returned as is", async () => {
	let calls = 0;
	const ok = await fetchWithReadRetry(async () => new Response("", { status: ++calls < 3 ? 503 : 200 }), undefined, noWait);
	assert.equal(ok.status, 200);
	assert.equal(calls, 3);
	for (const status of [500, 401]) {
		let tries = 0;
		const response = await fetchWithReadRetry(async () => { tries++; return new Response("", { status }); }, undefined, noWait);
		assert.equal(response.status, status);
		assert.equal(tries, 1);
	}
});

test("it gives up after two retries and never retries an abort", async () => {
	let calls = 0;
	await assert.rejects(fetchWithReadRetry(async () => { calls++; throw new TypeError("Failed to fetch"); }, undefined, noWait), TypeError);
	assert.equal(calls, 3);
	let aborted = 0;
	await assert.rejects(fetchWithReadRetry(async () => { aborted++; throw new DOMException("Aborted", "AbortError"); }, undefined, noWait));
	assert.equal(aborted, 1);
});
