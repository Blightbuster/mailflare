/**
 * Parallel upload for scripts/import-gmail-takeout.mjs (--parallel). Several small batches are in flight at once.
 *
 * Threads stay intact: a reply only joins a conversation whose parent is already stored, so messages are sent in
 * waves. A wave holds messages whose parents are all in earlier waves (or already imported), and the next wave
 * starts when the previous one is done.
 */
import PostalMime from "postal-mime";
import { mapGmailLabels, parseGmailLabels, splitMbox, takeoutDestinationKey, TAKEOUT_MAX_MESSAGE_BYTES } from "../src/lib/import/gmail-takeout-utils.ts";

const MAX_BATCH_MESSAGES = 25;
const MAX_BATCH_BYTES = 3 * 1024 * 1024;
/** Parallel requests can share one Worker isolate's 128 MB. */
const MAX_INFLIGHT_BYTES = 24 * 1024 * 1024;
const MAX_ATTEMPTS = 5;
const MAX_KEPT_ERRORS = 50;

const bare = (id) => (id ?? "").trim().replace(/^<|>$/g, "").trim();

/** The ids threading compares, read from the header block only. */
export async function readIds(raw) {
	const buffer = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
	const ends = [buffer.indexOf("\r\n\r\n"), buffer.indexOf("\n\n")].filter((end) => end !== -1);
	const header = ends.length ? buffer.subarray(0, Math.min(...ends)) : buffer;
	const parsed = await PostalMime.parse(Buffer.concat([header, Buffer.from("\r\n\r\n")]));
	const parents = [parsed.inReplyTo, ...(parsed.references ?? "").split(/[\s,]+/)].map(bare).filter(Boolean);
	return { id: bare(parsed.messageId), parents };
}

/** Wave number of every message still to import; 0 needs no other one first. */
export function planWaves(entries, imported) {
	const pending = new Map(entries.filter((entry) => entry.id && !imported.has(entry.id)).map((entry) => [entry.id, entry]));
	const waves = new Map();
	for (const start of pending.keys()) {
		// Depth first without recursion; a parent on the current path is a cycle and is ignored.
		const path = new Set();
		const stack = [start];
		while (stack.length > 0) {
			const id = stack.at(-1);
			if (waves.has(id)) {
				stack.pop();
				continue;
			}
			const parents = pending.get(id).parents.filter((parent) => parent !== id && pending.has(parent));
			const open = path.has(id) ? [] : parents.filter((parent) => !waves.has(parent) && !path.has(parent));
			if (open.length > 0) {
				path.add(id);
				stack.push(...open);
				continue;
			}
			waves.set(id, parents.reduce((wave, parent) => Math.max(wave, (waves.get(parent) ?? -1) + 1), 0));
			path.delete(id);
			stack.pop();
		}
	}
	return waves;
}

/** Runs tasks at once, bounded by count and by total bytes. A task larger than the byte limit runs alone. */
export function createLimiter(maxTasks, maxBytes) {
	let tasks = 0;
	let bytes = 0;
	let failure = null;
	let wake = [];
	const changed = () => new Promise((resolve) => wake.push(resolve));
	const notify = () => {
		const waiting = wake;
		wake = [];
		for (const resolve of waiting) resolve();
	};
	return {
		async run(size, task) {
			while (!failure && tasks > 0 && (tasks >= maxTasks || bytes + size > maxBytes)) await changed();
			if (failure) throw failure;
			tasks += 1;
			bytes += size;
			task()
				.catch((error) => { failure ??= error; })
				.finally(() => {
					tasks -= 1;
					bytes -= size;
					notify();
				});
		},
		async drain() {
			while (tasks > 0) await changed();
			if (failure) throw failure;
		},
	};
}

/**
 * @param openStream returns a fresh byte stream of the mbox; it is read twice
 * @param imported bare Message-IDs already in the mailbox, which are not uploaded again
 */
export async function runParallelImport(openStream, { imported, parallel, labels, skipSpam, skipTrash, dryRun, upload, resolveFolder, onProgress, shouldStop = () => false, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	const summary = { read: 0, total: 0, present: 0, imported: 0, skipped: 0, failed: 0, errors: [], tooLarge: 0, ignored: 0, destinations: {}, waves: 0, stopped: false };
	const entries = [];
	for await (const raw of splitMbox(openStream())) entries.push(await readIds(raw));
	summary.total = entries.length;
	const waves = planWaves(entries, imported);
	summary.waves = Math.max(0, ...waves.values()) + 1;

	const limiter = createLimiter(parallel, MAX_INFLIGHT_BYTES);
	const folderIds = new Map();
	const destinationValue = async (destination) => {
		if (destination.type === "system") return `system:${destination.section}`;
		const key = destination.name.toLowerCase();
		if (!folderIds.has(key)) folderIds.set(key, resolveFolder(destination.name));
		return `folder:${await folderIds.get(key)}`;
	};
	const fail = (message) => {
		summary.failed += 1;
		if (summary.errors.length < MAX_KEPT_ERRORS) summary.errors.push(message);
	};

	async function send(destination, batch) {
		for (let attempt = 1; ; attempt += 1) {
			let status = 0;
			let data = {};
			try {
				({ status, data } = await upload(destination, batch));
			} catch (error) {
				data = { error: error instanceof Error ? error.message : String(error) };
			}
			if (status >= 200 && status < 300) {
				const errors = data.errors ?? [];
				summary.imported += data.imported ?? 0;
				// The server counts failed messages as skipped too.
				summary.skipped += Math.max(0, (data.skipped ?? 0) - errors.length);
				for (const error of errors) fail(error);
				onProgress?.(summary);
				return;
			}
			const retryable = status === 0 || status === 429 || status >= 500;
			if (batch.length > 1 && (status === 413 || (status >= 500 && attempt >= 2))) {
				const middle = Math.ceil(batch.length / 2);
				await send(destination, batch.slice(0, middle));
				await send(destination, batch.slice(middle));
				return;
			}
			const reason = typeof data.error === "string" ? data.error : JSON.stringify(data.error ?? data);
			if (status === 413) return fail(`${batch[0].filename}: too large for one upload`);
			if (!retryable || attempt >= MAX_ATTEMPTS) throw new Error(`Upload failed (${status || "network error"}): ${reason}`);
			await wait(2000 * 2 ** (attempt - 1));
		}
	}

	const groups = new Map();
	async function flush(key) {
		const group = groups.get(key);
		if (!group) return;
		groups.delete(key);
		await limiter.run(group.bytes, async () => send(await destinationValue(group.destination), group.messages));
	}
	async function add(index, raw) {
		const { destination, read, starred } = mapGmailLabels(parseGmailLabels(raw), labels);
		const section = destination.type === "system" ? destination.section : null;
		if ((skipSpam && section === "spam") || (skipTrash && section === "trash")) {
			summary.ignored += 1;
			return;
		}
		if (raw.length > TAKEOUT_MAX_MESSAGE_BYTES) {
			summary.tooLarge += 1;
			return;
		}
		const key = takeoutDestinationKey(destination);
		summary.destinations[key] = (summary.destinations[key] ?? 0) + 1;
		if (dryRun) return;
		const existing = groups.get(key);
		if (existing && (existing.messages.length >= MAX_BATCH_MESSAGES || existing.bytes + raw.length > MAX_BATCH_BYTES)) await flush(key);
		const group = groups.get(key) ?? { destination, messages: [], bytes: 0 };
		group.messages.push({ filename: `takeout-${index + 1}.eml`, raw, read, starred });
		group.bytes += raw.length;
		groups.set(key, group);
	}
	async function finishWave() {
		for (const key of [...groups.keys()]) await flush(key);
		await limiter.drain();
	}

	// Most mail is in the first wave and is streamed; the few replies of later waves wait in memory.
	const later = [];
	try {
		let index = -1;
		for await (const raw of splitMbox(openStream())) {
			index += 1;
			summary.read += 1;
			if (shouldStop()) break;
			const { id } = entries[index];
			if (id && imported.has(id)) {
				summary.present += 1;
				continue;
			}
			const wave = id ? waves.get(id) : 0;
			if (wave > 0) (later[wave] ??= []).push({ index, raw });
			else await add(index, raw);
		}
		await finishWave();
		for (const wave of later) {
			if (!wave || shouldStop()) continue;
			for (const { index, raw } of wave) {
				if (shouldStop()) break;
				await add(index, raw);
			}
			await finishWave();
		}
	} catch (error) {
		// Let requests that are already running finish, so no message is left half stored.
		await limiter.drain().catch(() => {});
		throw error;
	}
	summary.stopped = shouldStop();
	onProgress?.(summary);
	return summary;
}
