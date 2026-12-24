import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "../../../tests/helpers/real-db.mjs";

const { app, newDatabase } = await loadApp("delete-own-mail", `
	export { applyMessageActionForUser, undoMessageActionForUser } from "./src/lib/messages/actions/service.ts";
	export { users } from "./src/db/schema/index.ts";
`);

async function fixture(t) {
	const { env, db, sqlite } = await newDatabase(t, `
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES ('u', 'me@one.test', 'h', 'Me', 'admin', 1, 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('d', 'u', 'one.test', 'z', 'active', 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('m', 'u', 'd', 'me', 1);
		INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, status, private_draft, created_at) VALUES
			('sent', 'u', 'm', 'outbound', 'me@one.test', 'x@y.test', 'sent', 0, 1),
			('draft', 'u', 'm', 'outbound', 'me@one.test', 'x@y.test', 'draft', 1, 1),
			('later', 'u', 'm', 'outbound', 'me@one.test', 'x@y.test', 'queued', 0, 1);
		INSERT INTO outbound_jobs (id, user_id, message_id, status, payload, scheduled_at, created_at, updated_at) VALUES ('job', 'u', 'later', 'queued', '{}', 4000000000, 1, 1);
	`);
	const [user] = await db.select().from(app.users);
	const statusOf = (id) => sqlite.prepare("SELECT status FROM messages WHERE id = ?").get(id).status;
	const run = (action, ...messageIds) => app.applyMessageActionForUser({ ...env, INBOUND_WEBHOOK_SECRET: "test" }, user, { action, messageIds });
	return { sqlite, statusOf, run };
}

test("restoring our own mail from Trash puts it back in Sent or Drafts", async (t) => {
	const { statusOf, run } = await fixture(t);
	await run("trash", "sent", "draft");
	assert.deepEqual([statusOf("sent"), statusOf("draft")], ["trash", "trash"]);
	await run("inbox", "sent", "draft");
	assert.deepEqual([statusOf("sent"), statusOf("draft")], ["sent", "draft"]);
});

test("deleting a scheduled mail stops it from being sent; restoring gives a draft", async (t) => {
	const { sqlite, statusOf, run } = await fixture(t);
	const result = await run("trash", "later");
	assert.equal(statusOf("later"), "trash");
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM outbound_jobs").get().n, 0);
	assert.equal(result.applied[0].previous.status, "draft", "undo cannot bring back a queued mail without its job");
	await run("inbox", "later");
	assert.equal(statusOf("later"), "draft");
});
