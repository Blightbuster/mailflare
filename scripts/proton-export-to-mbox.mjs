/**
 * Converts a Proton Mail Export Tool folder (<id>.eml, <id>.metadata.json, labels.json) into one mbox file
 * that scripts/import-gmail-takeout.mjs can import, with Proton's folders kept as X-Gmail-Labels.
 *
 *   node scripts/proton-export-to-mbox.mjs <export folder> <output.mbox>
 *
 * Mailflare imports each Message-ID once. A later message that repeats one gets a new, stable Message-ID (the
 * original is kept as X-Original-Message-ID), so no message is lost and running the import again adds nothing.
 *
 * Reads the export only; refuses to overwrite an existing output file.
 */
import { createHash } from "node:crypto";
import { createWriteStream, readFileSync, readdirSync } from "node:fs";
import { once } from "node:events";
import { join } from "node:path";

const SECTIONS = [["3", "Trash"], ["4", "Spam"], ["8", "Drafts"], ["7", "Sent"], ["0", "Inbox"]];
const STARRED = "10";
const FOLDER_TYPE = 3;

const readJson = (path) => JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, "")).Payload;

/** The label header: quoted when the name holds a comma, RFC 2047 encoded when it is not plain ASCII. */
function labelHeader(labels) {
	const value = labels.map((label) => (label.includes(",") ? `"${label.replaceAll('"', "")}"` : label)).join(",");
	const text = /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
	return `X-Gmail-Labels: ${text}\r\n`;
}

/** mboxrd quoting on raw bytes: every line that is "From " after any number of ">" gets one more ">". */
function escapeFromLines(raw) {
	const parts = [];
	let start = 0;
	for (let line = 0; line < raw.length; ) {
		let at = line;
		while (raw[at] === 62) at += 1;
		if (raw.subarray(at, at + 5).equals(FROM)) {
			parts.push(raw.subarray(start, line), GT);
			start = line;
		}
		const next = raw.indexOf(10, line);
		if (next === -1) break;
		line = next + 1;
	}
	parts.push(raw.subarray(start));
	return Buffer.concat(parts);
}
const FROM = Buffer.from("From ");
const GT = Buffer.from(">");

/** Splits a message into its header block (latin1, so bytes survive) and the rest. */
function splitHeaders(raw) {
	const match = /\r?\n\r?\n/.exec(raw.toString("latin1"));
	const end = match ? match.index : raw.length;
	return { headers: raw.subarray(0, end).toString("latin1"), rest: raw.subarray(end) };
}
const MESSAGE_ID = /^message-id:[ \t]*((?:.|\r?\n[ \t])*)$/im;

/** Renames a Message-ID that an earlier message already used. */
function uniqueMessageId(raw, id, seen) {
	const { headers, rest } = splitHeaders(raw);
	const original = MESSAGE_ID.exec(headers)?.[1].trim();
	if (!original) return { raw, renamed: false };
	if (!seen.has(original)) {
		seen.add(original);
		return { raw, renamed: false };
	}
	const fresh = `<proton-${createHash("sha256").update(id).digest("hex").slice(0, 32)}@import.invalid>`;
	seen.add(fresh);
	const changed = headers.replace(MESSAGE_ID, () => `Message-ID: ${fresh}\r\nX-Original-Message-ID: ${original}`);
	return { raw: Buffer.concat([Buffer.from(changed, "latin1"), rest]), renamed: true };
}

const [source, output] = process.argv.slice(2);
if (!source || !output) {
	console.error("Usage: node scripts/proton-export-to-mbox.mjs <export folder> <output.mbox>");
	process.exit(1);
}
const folders = new Map(readJson(join(source, "labels.json")).filter((label) => label.Type === FOLDER_TYPE).map((label) => [label.ID, label.Path]));
// Newest last, so threads are imported in order.
const messages = readdirSync(source)
	.filter((name) => name.endsWith(".metadata.json"))
	.map((name) => ({ id: name.slice(0, -".metadata.json".length), meta: readJson(join(source, name)) }))
	.sort((a, b) => a.meta.Time - b.meta.Time);

const stream = createWriteStream(output, { flags: "wx", mode: 0o600 });
const counts = new Map();
const seen = new Set();
let renamedCount = 0;
for (const { id, meta } of messages) {
	const ids = new Set(meta.LabelIDs);
	const section = SECTIONS.find(([label]) => ids.has(label))?.[1];
	const folder = section ? undefined : [...ids].map((label) => folders.get(label)).filter(Boolean).sort((a, b) => b.length - a.length)[0];
	const destination = section ?? folder;
	const labels = [destination, ids.has(STARRED) && "Starred", meta.Unread && "Unread"].filter(Boolean);
	counts.set(destination ?? "(archived)", (counts.get(destination ?? "(archived)") ?? 0) + 1);

	const { raw, renamed } = uniqueMessageId(readFileSync(join(source, `${id}.eml`)), id, seen);
	if (renamed) renamedCount += 1;
	const chunk = Buffer.concat([
		Buffer.from(`From proton@export ${new Date(meta.Time * 1000).toUTCString()}\r\n${labelHeader(labels)}`),
		escapeFromLines(raw),
		Buffer.from("\r\n\r\n"),
	]);
	if (!stream.write(chunk)) await once(stream, "drain");
}
stream.end();
await once(stream, "finish");
console.log(`${messages.length} messages written to ${output}, ${renamedCount} repeated Message-IDs renamed`);
for (const [name, count] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${String(count).padStart(7)}  ${name}`);
