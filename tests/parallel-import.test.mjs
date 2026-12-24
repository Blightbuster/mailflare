import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { createLimiter, planWaves, runParallelImport } from "../scripts/parallel-import.mjs";

const mail = (id, { parent, label = "Shop", size = 10 } = {}) =>
	`From x@y Mon Jan 01 00:00:00 2024\r\nX-Gmail-Labels: ${label}\r\nMessage-ID: <${id}>\r\n${parent ? `In-Reply-To: <${parent}>\r\nReferences: <${parent}>\r\n` : ""}Subject: s\r\n\r\n${"a".repeat(size)}\r\n\r\n`;
const opener = (parts) => () => Readable.from([Buffer.from(parts.join(""))]);
const idOf = (message) => /Message-ID: <(.+?)>/.exec(Buffer.from(message.raw).toString())[1];

function server({ delay = 2, respond } = {}) {
	const state = { stored: new Set(), order: [], calls: 0, running: 0, peak: 0, destinations: new Map() };
	state.upload = async (destination, messages) => {
		state.calls += 1;
		state.running += 1;
		state.peak = Math.max(state.peak, state.running);
		await new Promise((resolve) => setTimeout(resolve, delay));
		state.running -= 1;
		const special = respond?.(state, messages);
		if (special) return special;
		for (const message of messages) {
			state.stored.add(idOf(message));
			state.order.push(idOf(message));
			state.destinations.set(idOf(message), destination);
		}
		return { status: 200, data: { imported: messages.length, skipped: 0, errors: [] } };
	};
	return state;
}
const options = (state, extra = {}) => ({ imported: new Set(), parallel: 4, upload: state.upload, resolveFolder: async (name) => `id-${name}`, wait: async () => {}, ...extra });

test("waves put replies after their parents, ignore cycles and imported parents", () => {
	const entry = (id, ...parents) => ({ id, parents });
	const waves = planWaves([entry("c", "b", "a"), entry("b", "a"), entry("a"), entry("d", "done"), entry("x", "y"), entry("y", "x"), entry("self", "self")], new Set(["done"]));
	assert.deepEqual([waves.get("a"), waves.get("b"), waves.get("c"), waves.get("d"), waves.get("self")], [0, 1, 2, 0, 0]);
	assert.equal(waves.has("x") && waves.has("y"), true);
	const chain = Array.from({ length: 20000 }, (_, index) => entry(`m${index}`, `m${index + 1}`));
	assert.equal(planWaves(chain, new Set()).get("m0"), 19999);
});

test("every message is uploaded once, in parallel, parents stored first, imported ones skipped", async () => {
	const parts = [];
	for (let index = 0; index < 400; index++) parts.push(mail(`reply${index}`, { parent: `root${index}`, label: "Sent" }));
	for (let index = 0; index < 400; index++) parts.push(mail(`root${index}`, { label: index % 2 ? "Uni/RWTH" : "Shop" }));
	const state = server();
	const summary = await runParallelImport(opener(parts), options(state, { imported: new Set(["root0"]) }));
	assert.equal(state.order.length, 799);
	assert.equal(state.stored.size, 799);
	assert.equal(summary.imported, 799);
	assert.equal(summary.present, 1);
	assert.ok(state.peak > 1 && state.peak <= 4);
	for (let index = 1; index < 400; index++) assert.ok(state.order.indexOf(`root${index}`) < state.order.indexOf(`reply${index}`));
	assert.equal(state.destinations.get("root1"), "folder:id-Uni/RWTH");
	assert.equal(state.destinations.get("reply1"), "system:sent");
});

test("server errors are retried and split, and losing one message does not lose the batch", async () => {
	const parts = Array.from({ length: 60 }, (_, index) => mail(`m${index}`));
	const flaky = server({ respond: (state) => (state.calls % 3 === 0 ? { status: 503, data: { error: "busy" } } : null) });
	const summary = await runParallelImport(opener(parts), options(flaky));
	assert.equal(flaky.stored.size, 60);
	assert.equal(summary.imported, 60);
	const picky = server({ respond: (_, messages) => (messages.some((message) => idOf(message) === "m7") ? { status: 413, data: {} } : null) });
	const partial = await runParallelImport(opener(parts), options(picky));
	assert.equal(picky.stored.size, 59);
	assert.equal(partial.failed, 1);
});

test("messages the server failed are reported as failed, not as already present", async () => {
	const state = server({ respond: (_, messages) => ({ status: 200, data: { imported: messages.length - 1, skipped: 1, errors: ["x: broken"] } }) });
	const summary = await runParallelImport(opener([mail("a"), mail("b")]), options(state));
	assert.deepEqual([summary.imported, summary.skipped, summary.failed], [1, 0, 1]);
});

test("a sign-in error stops the run after the running uploads", async () => {
	const state = server({ respond: () => ({ status: 401, data: { error: "Unauthorized" } }) });
	await assert.rejects(runParallelImport(opener(Array.from({ length: 300 }, (_, index) => mail(`m${index}`))), options(state)), /401/);
	assert.equal(state.running, 0);
});

test("the byte limit holds, and an oversized task runs alone", async () => {
	const limiter = createLimiter(10, 100);
	let bytes = 0;
	let peak = 0;
	for (const size of [60, 60, 30, 500, 10, 90, 10]) {
		await limiter.run(size, async () => {
			bytes += size;
			peak = Math.max(peak, size === 500 ? (assert.equal(bytes, 500), 0) : bytes);
			await new Promise((resolve) => setTimeout(resolve, 3));
			bytes -= size;
		});
	}
	await limiter.drain();
	assert.ok(peak <= 100);
});
