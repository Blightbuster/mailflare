import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailflare-catchall-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { getDb } from "./src/db/index.ts";
			export { canMailboxSendAs, getMailboxCatchAllHostnames } from "./src/lib/mailboxes/domain-addresses.ts";
			export { resolveLocalPartFolder, isLocalPartFolderSortingEnabled } from "./src/lib/email/routing.ts";
			export { createOwnAddressMatcher } from "./src/lib/email/address.ts";
			export { getOwnAddressForMessage } from "./src/app/(dashboard)/inbox/[messageId]/utils.ts";
			export { getReplyRecipients } from "./src/components/message-actions/utils.ts";
		`,
		resolveDir: root,
		sourcefile: "catchall-test-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "next/headers": "next/headers.js", "next/server": "next/server.js", "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" },
	logLevel: "silent",
});
const {
	SqliteDatabase, applyMigrations, getDb, canMailboxSendAs, getMailboxCatchAllHostnames,
	resolveLocalPartFolder, isLocalPartFolderSortingEnabled, createOwnAddressMatcher, getOwnAddressForMessage, getReplyRecipients,
} = await import(pathToFileURL(join(directory, "entry.mjs")).href);

async function fixture(t) {
	const database = new SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	database.db.exec(`
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES
			('admin', 'me@one.test', 'hash', 'Me', 'admin', 1, 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES
			('one', 'admin', 'one.test', 'zone-one', 'active', 1),
			('two', 'admin', 'two.test', 'zone-two', 'active', 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES
			('me', 'admin', 'one', 'me', 1),
			('team', 'admin', 'one', 'team', 1);
		INSERT INTO mailbox_aliases (id, mailbox_id, domain_id, local_part, created_at) VALUES
			('alias', 'team', 'one', 'billing', 1);
		INSERT INTO mailbox_aliases (id, mailbox_id, domain_id, local_part, enabled, created_at) VALUES
			('dead', 'me', 'one', 'dead', 0, 1);
		INSERT INTO routing_rules (id, user_id, domain_id, scope, mailbox_id, pattern, match_field, match_operator, match_value, action, enabled, priority, created_at)
			VALUES ('catchall', 'admin', 'one', 'domain', 'me', '*', 'recipient', 'contains', '*', 'store', 1, 0, 1);
		INSERT INTO folders (id, user_id, mailbox_id, name, created_at) VALUES
			('f-money', 'admin', 'me', 'Money', 1),
			('f-paypal', 'admin', 'me', 'money/paypal', 1),
			('f-other', 'admin', 'me', 'Other', 1),
			('f-team', 'admin', 'team', 'shop', 1);
	`);
	return getDb({ DB: database, MAILFLARE_RUNTIME: "node" });
}

const me = { id: "me", domainId: "one", localPart: "me", useAllDomains: false };

test("a catch-all mailbox can send as any unclaimed address on its domain only", async (t) => {
	const db = await fixture(t);
	assert.deepEqual(await getMailboxCatchAllHostnames(db, "me"), ["one.test"]);
	assert.deepEqual(await getMailboxCatchAllHostnames(db, "team"), []);
	assert.equal(await canMailboxSendAs(db, me, "me@one.test"), true);
	assert.equal(await canMailboxSendAs(db, me, "money.paypal@one.test"), true);
	assert.equal(await canMailboxSendAs(db, me, "Brand.New@ONE.test"), true);
	// Owned by another mailbox or its alias.
	assert.equal(await canMailboxSendAs(db, me, "team@one.test"), false);
	assert.equal(await canMailboxSendAs(db, me, "billing@one.test"), false);
	// Its own disabled alias stays blocked.
	assert.equal(await canMailboxSendAs(db, me, "dead@one.test"), false);
	// Other domain, no catch-all there.
	assert.equal(await canMailboxSendAs(db, me, "x@two.test"), false);
	// The non-catch-all mailbox keeps the old behaviour.
	const team = { id: "team", domainId: "one", localPart: "team", useAllDomains: false };
	assert.equal(await canMailboxSendAs(db, team, "billing@one.test"), true);
	assert.equal(await canMailboxSendAs(db, team, "random@one.test"), false);
});

test("local-part folders cascade to the most specific existing folder", async (t) => {
	const db = await fixture(t);
	assert.equal(await resolveLocalPartFolder(db, "me", "money.paypal@one.test", "Other"), "f-paypal");
	assert.equal(await resolveLocalPartFolder(db, "me", "money.paypal.invoice.2026@one.test", "Other"), "f-paypal");
	assert.equal(await resolveLocalPartFolder(db, "me", "money.stripe@one.test", "Other"), "f-money");
	assert.equal(await resolveLocalPartFolder(db, "me", "Money+tag@one.test", "Other"), "f-money");
	assert.equal(await resolveLocalPartFolder(db, "me", "shop.amazon@one.test", "Other"), "f-other");
	assert.equal(await resolveLocalPartFolder(db, "me", "shop.amazon@one.test"), null);
	assert.equal(await resolveLocalPartFolder(db, "me", "Some Body <money.paypal@one.test>"), "f-paypal");
	// Folders of another mailbox are never used.
	assert.equal(await resolveLocalPartFolder(db, "team", "money@one.test"), null);
	assert.equal(isLocalPartFolderSortingEnabled("true"), true);
	assert.equal(isLocalPartFolderSortingEnabled(undefined), false);
});

test("replies keep the catch-all alias the mail arrived on", () => {
	const own = ["me@one.test", "*@one.test"];
	assert.equal(createOwnAddressMatcher(own)("x.y@one.test"), true);
	assert.equal(createOwnAddressMatcher(own)("x@two.test"), false);
	const message = { direction: "inbound", toAddr: "Shop <money.paypal@one.test>", ccAddr: "friend@two.test", fromAddr: "paypal@paypal.test" };
	assert.equal(getOwnAddressForMessage(message, own), "money.paypal@one.test");
	assert.equal(getOwnAddressForMessage({ ...message, toAddr: "list@lists.test" }, own), "me@one.test");
	assert.equal(getOwnAddressForMessage({ ...message, toAddr: "a@one.test, me@one.test" }, own), "me@one.test");
	const recipients = getReplyRecipients({ ...message, replyTo: null }, own, "replyAll");
	assert.deepEqual(recipients, { to: ["paypal@paypal.test"], cc: ["friend@two.test"] });
});
