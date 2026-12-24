import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadApp } from "../../../tests/helpers/real-db.mjs";

const { app, newDatabase } = await loadApp("jmap-labels", `
	export { mailboxGet } from "./packages/plugin-app-email/src/jmap/mailboxes.ts";
	export { emailSet, emailGet, emailQuery, emailChanges } from "./packages/plugin-app-email/src/jmap/emails.ts";
	export { users } from "./src/db/schema/index.ts";
`);

const seed = `
	INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES ('u', 'me@one.test', 'h', 'Me', 'admin', 1, 1);
	INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('d', 'u', 'one.test', 'z', 'active', 1);
	INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('m', 'u', 'd', 'me', 1);
	INSERT INTO folders (id, user_id, mailbox_id, name, created_at) VALUES ('shop', 'u', 'm', 'Shop', 1), ('noise', 'u', 'm', 'Noise', 1), ('deep', 'u', 'm', 'Noise/Deep', 1);
	INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, status, thread_id, created_at) VALUES
		('a1', 'u', 'm', 'inbound', 'x@y.test', 'me@one.test', 'received', 'ta', 1),
		('a2', 'u', 'm', 'outbound', 'me@one.test', 'x@y.test', 'sent', 'ta', 2),
		('b1', 'u', 'm', 'inbound', 'x@y.test', 'me@one.test', 'received', NULL, 3),
		('c1', 'u', 'm', 'inbound', 'x@y.test', 'me@one.test', 'received', NULL, 4);
`;

async function fixture(t) {
	const { env, db, sqlite } = await newDatabase(t, seed);
	sqlite.exec(readFileSync(new URL("../migrations/sqlite/0001_label_changes.sql", import.meta.url), "utf8").replaceAll("--> statement-breakpoint", ";"));
	const [user] = await db.select().from(app.users);
	// A context per call: `memo` caches label settings across the reads of one request.
	const ctx = () => ({ env, db, accountId: "acct", origin: "http://localhost", createdIds: {}, memo: undefined, auth: { userId: "u", user, email: user.email, scopes: ["jmap"], mailboxIds: null } });
	const boxes = async (id) => {
		const { list } = await app.emailGet(ctx(), { ids: [id], properties: ["mailboxIds"] });
		return Object.keys(list[0].mailboxIds).map((value) => value.slice(2)).sort();
	};
	const inBox = async (ref) => (await app.emailQuery(ctx(), { filter: { inMailbox: `m~${ref}` } })).ids.sort();
	const total = async (ref) => (await app.mailboxGet(ctx(), { ids: [`m~${ref}`] })).list[0].totalEmails;
	const move = async (id, patch) => {
		const result = await app.emailSet({ ...ctx(), memo: null }, { update: { [id]: patch } });
		assert.deepEqual(result.updated, { [id]: null }, JSON.stringify(result.notUpdated));
		return result;
	};
	const state = async () => (await app.emailGet(ctx(), { ids: [] })).state;
	const statusOf = (id) => sqlite.prepare("SELECT status FROM messages WHERE id = ?").get(id).status;
	return { ctx, sqlite, boxes, inBox, total, move, state, statusOf };
}

test("moving mail to a folder on the phone labels the conversation and keeps it in the Inbox", async (t) => {
	const { ctx, boxes, inBox, total, move, state, statusOf } = await fixture(t);
	const before = await state();
	await move("a1", { mailboxIds: { "m~f~shop": true } });
	assert.deepEqual(await boxes("a1"), ["f~shop", "inbox"]);
	assert.deepEqual(await boxes("a2"), ["f~shop", "sent"], "a label covers the whole conversation");
	assert.equal(statusOf("a1"), "received");
	assert.equal(statusOf("a2"), "sent");
	assert.deepEqual(await inBox("f~shop"), ["a1", "a2"]);
	assert.deepEqual(await inBox("inbox"), ["a1", "b1", "c1"]);
	assert.equal(await total("f~shop"), 2);
	assert.equal(await total("inbox"), 3);
	const changes = await app.emailChanges(ctx(), { sinceState: before });
	assert.deepEqual(changes.updated.sort(), ["a1", "a2"], "the change feed names every message of the conversation");
	await move("a1", { "mailboxIds/m~f~shop": null });
	assert.deepEqual(await boxes("a1"), ["inbox"]);
});

test("a label hidden from the Inbox keeps its mail, and that of labels below it, out of the phone Inbox", async (t) => {
	const { ctx, sqlite, boxes, inBox, total, move, state } = await fixture(t);
	await move("b1", { mailboxIds: { "m~f~deep": true } });
	const before = await state();
	sqlite.exec("UPDATE folders SET hide_from_inbox = 1 WHERE id = 'noise'");
	assert.equal((await app.emailChanges(ctx(), { sinceState: before })).type, "cannotCalculateChanges", "the phone reloads after the setting changes");
	assert.deepEqual(await boxes("b1"), ["f~deep"]);
	assert.deepEqual(await inBox("inbox"), ["a1", "c1"]);
	assert.equal(await total("inbox"), 2);
	assert.equal(await total("f~deep"), 1);
	await move("b1", { mailboxIds: { "m~inbox": true } });
	assert.deepEqual(await boxes("b1"), ["inbox"], "moving it back to the Inbox takes the hidden label off");
});

test("archiving and trashing keep the labels, and only one system mailbox is allowed", async (t) => {
	const { ctx, boxes, move, statusOf } = await fixture(t);
	await move("c1", { mailboxIds: { "m~f~shop": true } });
	await move("c1", { mailboxIds: { "m~trash": true } });
	assert.deepEqual(await boxes("c1"), ["trash"]);
	await move("c1", { mailboxIds: { "m~inbox": true } });
	assert.deepEqual(await boxes("c1"), ["f~shop", "inbox"]);
	await move("c1", { mailboxIds: { "m~archive": true } });
	await move("c1", { mailboxIds: { "m~f~noise": true } });
	assert.equal(statusOf("c1"), "received", "filing archived mail brings it back");
	for (const mailboxIds of [{}, { "m~inbox": true, "m~trash": true }, { "m~f~nope": true }, { m: true }]) {
		const result = await app.emailSet({ ...ctx(), memo: null }, { update: { c1: { mailboxIds } } });
		assert.equal(result.notUpdated.c1?.type, "invalidProperties", JSON.stringify(mailboxIds));
	}
});
