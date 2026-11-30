import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailflare-folder-tree-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { getDb } from "./src/db/index.ts";
			export { deleteFolderTree } from "./src/app/api/folders/utils.ts";
			export { PATCH, DELETE, POST } from "./src/app/api/folders/route.ts";
			export { createSession } from "./src/lib/auth/session.ts";
			export { folderSchema } from "./src/lib/validators.ts";
			export * from "./src/lib/folders/tree-utils.ts";
			export { stepItem } from "./src/components/reorderable-list-utils.ts";
			export { GET as getOrder, PUT as putOrder } from "./src/app/api/settings/folder-order/route.ts";
			export { folderNodeUnread } from "./src/components/folder-nav-tree-utils.ts";
		`,
		resolveDir: root,
		sourcefile: "folder-tree-entry.ts",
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
const lib = await import(pathToFileURL(join(directory, "entry.mjs")).href);

const names = (list) => list.map((name, index) => ({ id: String(index), name }));

async function fixture(t) {
	const database = new lib.SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await lib.applyMigrations(database, join(root, "drizzle/migrations"));
	database.db.exec(`
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES ('u', 'me@one.test', 'h', 'Me', 'admin', 1, 1), ('v', 'x@one.test', 'h', 'X', 'user', 0, 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('d', 'u', 'one.test', 'z', 'active', 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('m', 'u', 'd', 'me', 1), ('n', 'u', 'd', 'other', 1);
		INSERT INTO folders (id, user_id, mailbox_id, name, created_at) VALUES
			('uni', 'u', 'm', 'Uni', 1), ('rwth', 'u', 'm', 'Uni/RWTH', 1), ('job', 'u', 'm', 'Uni/RWTH/Jobspam', 1),
			('unix', 'u', 'm', 'Unix', 1), ('foreign', 'u', 'n', 'Uni/RWTH', 1);
	`);
	const env = { DB: database, MAILFLARE_RUNTIME: "node" };
	const insert = database.db.prepare(`INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, status, folder_id, snoozed_until, created_at) VALUES (?, 'u', ?, ?, 'a@b.test', 'me@one.test', ?, ?, ?, 1)`);
	const rows = () => Object.fromEntries(database.db.prepare("SELECT id, status, folder_id FROM messages").all().map((row) => [row.id, `${row.status}:${row.folder_id ?? ""}`]));
	const folderNames = () => Object.fromEntries(database.db.prepare("SELECT id, name FROM folders").all().map((row) => [row.id, row.name]));
	return { database, env, db: lib.getDb(env), insert, rows, folderNames };
}

test("names nest to any depth, siblings sort by name, missing parents become headings", () => {
	const deep = Array.from({ length: 20 }, (_, index) => `l${index}`).join("/");
	const tree = lib.buildFolderTree(names(["Uni/RWTH/Jobspam", "Shop", "Uni", "Uni-x", "Uni/RWTH", "Lost/Child", deep]));
	assert.deepEqual(tree.map((node) => node.label), ["l0", "Lost", "Shop", "Uni", "Uni-x"]);
	const uni = tree.find((node) => node.label === "Uni");
	assert.equal(uni.children[0].children[0].label, "Jobspam");
	assert.equal(uni.children[0].children[0].depth, 2);
	assert.equal(tree.find((node) => node.label === "Lost").folder, null);
	assert.equal(lib.flattenFolderTree(tree).at(0).depth, 0);
	assert.equal(Math.max(...lib.flattenFolderTree(tree).map((node) => node.depth)), 19);
	assert.deepEqual(lib.folderOptions(names(["Uni/RWTH", "Uni", "Shop"])).map(({ label, depth }) => [label, depth]), [["Shop", 0], ["Uni", 0], ["RWTH", 1]]);
});

test("no folder is lost when two names normalize to one path", () => {
	const tree = lib.buildFolderTree(names(["Shop/A", "Shop / A", "/"]));
	assert.equal(lib.flattenFolderTree(tree).filter((node) => node.folder).length, 3);
});

test("a collapsed row counts the unread mail it hides", () => {
	const [uni] = lib.buildFolderTree(names(["Uni", "Uni/RWTH", "Uni/RWTH/Job"]));
	assert.equal(lib.folderNodeUnread(uni, false, () => 2), 2);
	assert.equal(lib.folderNodeUnread(uni, true, () => 2), 6);
});

test("a folder steps up and down among its siblings only", () => {
	assert.deepEqual(lib.stepItem({ folders: ["a", "b", "c"] }, "folders", "b", -1), { folders: ["b", "a", "c"] });
	assert.deepEqual(lib.stepItem({ folders: ["a", "b", "c"] }, "folders", "b", 1), { folders: ["a", "c", "b"] });
	assert.equal(lib.stepItem({ folders: ["a", "b"] }, "folders", "a", -1), null);
	assert.equal(lib.stepItem({ folders: ["a", "b"] }, "folders", "b", 1), null);
});

test("paths are normalized and bounded", () => {
	assert.equal(lib.folderSchema.parse({ mailboxId: "m", name: " / Shop // Amazon /" }).name, "Shop/Amazon");
	assert.equal(lib.folderSchema.safeParse({ mailboxId: "m", name: " / " }).success, false);
	assert.equal(lib.folderSchema.safeParse({ mailboxId: "m", name: "x".repeat(256) }).success, false);
});

test("renaming a folder renames its subfolders and nothing else", () => {
	const folders = [{ id: "uni", name: "Uni" }, { id: "rwth", name: "Uni/RWTH" }, { id: "unix", name: "Unix" }, { id: "shop", name: "Shop" }];
	assert.deepEqual(lib.planFolderRename(folders, "uni", "Old/Uni").renames, [{ id: "uni", name: "Old/Uni" }, { id: "rwth", name: "Old/Uni/RWTH" }]);
	assert.deepEqual(lib.planFolderRename(folders, "uni", "Uni/RWTH/x"), { error: "inside" });
	assert.deepEqual(lib.planFolderRename(folders, "uni", "Shop"), { error: "exists" });
	assert.deepEqual(lib.planFolderRename([...folders, { id: "s2", name: "Shop2/RWTH" }], "uni", "Shop2"), { error: "exists" });
	assert.deepEqual(lib.planFolderRename(folders, "uni", "x".repeat(252)), { error: "long" });
	assert.deepEqual(lib.planFolderRename(folders, "nope", "x"), { error: "missing" });
});

test("deleting a folder removes its subfolders and archives their mail, losing none", async (t) => {
	const { db, insert, rows, folderNames } = await fixture(t);
	for (let index = 0; index < 1000; index++) insert.run(`bulk${index}`, "m", "inbound", "received", "job", null);
	insert.run("top", "m", "inbound", "received", "uni", null);
	insert.run("sent", "m", "outbound", "sent", "rwth", null);
	insert.run("spam", "m", "inbound", "spam", "rwth", null);
	insert.run("snoozed", "m", "inbound", "received", "rwth", Math.floor(Date.now() / 1000) + 86400);
	insert.run("sibling", "m", "inbound", "received", "unix", null);
	insert.run("foreign", "n", "inbound", "received", "foreign", null);
	assert.equal(await lib.deleteFolderTree(db, "n", "uni"), null);
	assert.deepEqual(await lib.deleteFolderTree(db, "m", "uni"), ["job", "rwth", "uni"]);
	assert.deepEqual(folderNames(), { unix: "Unix", foreign: "Uni/RWTH" });
	const after = rows();
	assert.equal(Object.keys(after).length, 1006);
	assert.equal(Object.entries(after).filter(([id, value]) => id.startsWith("bulk") && value === "archived:").length, 1000);
	assert.equal(after.top, "archived:");
	assert.equal(after.sent, "sent:");
	assert.equal(after.spam, "spam:");
	assert.equal(after.snoozed, "received:");
	assert.equal(after.sibling, "received:unix");
	assert.equal(after.foreign, "received:foreign");
});

test("the API renames and deletes trees, and refuses other accounts", async (t) => {
	const { env, folderNames } = await fixture(t);
	const previous = globalThis.__mailflareNodeEnv;
	globalThis.__mailflareNodeEnv = { ...env, APP_URL: "https://app.test" };
	t.after(() => { globalThis.__mailflareNodeEnv = previous; });
	const owner = await lib.createSession(env, "u");
	const stranger = await lib.createSession(env, "v");
	const call = (handler, method, body, { token = owner } = {}) =>
		handler(new Request("https://app.test/api/folders", { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));

	const renamed = await call(lib.PATCH, "PATCH", { id: "uni", mailboxId: "m", name: "School", color: "#2563eb" });
	assert.equal(renamed.status, 200);
	assert.equal(folderNames().job, "School/RWTH/Jobspam");
	assert.equal(folderNames().unix, "Unix");
	assert.equal((await call(lib.PATCH, "PATCH", { id: "uni", mailboxId: "m", name: "School/RWTH", color: "#2563eb" })).status, 400);
	assert.equal((await call(lib.POST, "POST", { mailboxId: "m", name: "School/RWTH/Jobspam/Deep" })).status, 200);
	assert.equal((await call(lib.DELETE, "DELETE", { id: "uni", mailboxId: "m" }, { token: stranger })).status, 404);
	assert.equal((await call(lib.DELETE, "DELETE", { id: "uni", mailboxId: "m" }, { token: "bad" })).status, 401);
	assert.equal((await call(lib.DELETE, "DELETE", { id: "foreign", mailboxId: "m" })).status, 404);
	const deleted = await call(lib.DELETE, "DELETE", { id: "uni", mailboxId: "m" });
	assert.equal(deleted.status, 200);
	assert.deepEqual(Object.keys(folderNames()).sort(), ["foreign", "unix"]);
});

test("the folder order is saved per user and level, and works before its migration", async (t) => {
	const { env, database } = await fixture(t);
	const previous = globalThis.__mailflareNodeEnv;
	globalThis.__mailflareNodeEnv = { ...env, APP_URL: "https://app.test" };
	t.after(() => { globalThis.__mailflareNodeEnv = previous; });
	const tokens = { u: await lib.createSession(env, "u"), v: await lib.createSession(env, "v") };
	const request = (user, body) => new Request("https://app.test/api/settings/folder-order", { method: body ? "PUT" : "GET", headers: { Authorization: `Bearer ${tokens[user] ?? "bad"}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
	const orders = async (user) => (await (await lib.getOrder(request(user))).json()).orders;
	assert.deepEqual(await orders("u"), {});
	assert.equal((await lib.putOrder(request("u", { parentId: "", ids: ["unix", "uni"] }))).status, 200);
	assert.equal((await lib.putOrder(request("u", { parentId: "uni", ids: ["rwth"] }))).status, 200);
	assert.equal((await lib.putOrder(request("u", { parentId: "", ids: ["uni", "unix"] }))).status, 200);
	assert.equal((await lib.putOrder(request("v", { parentId: "", ids: ["x"] }))).status, 200);
	assert.deepEqual(await orders("u"), { "": ["uni", "unix"], uni: ["rwth"] });
	assert.deepEqual(await orders("v"), { "": ["x"] });
	assert.equal((await lib.putOrder(request("u", { parentId: "", ids: "no" }))).status, 400);
	assert.equal((await lib.putOrder(request("nobody", { parentId: "", ids: [] }))).status, 401);
	database.db.exec("DROP TABLE user_folder_orders");
	assert.equal(await orders("u"), null);
	assert.equal((await lib.putOrder(request("u", { parentId: "", ids: [] }))).status, 409);
});
