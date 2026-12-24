import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const directory = mkdtempSync(join(root, "node_modules", "mailflare-label-tree-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { getDb } from "./src/db/index.ts";
			export { deleteFolderTree } from "./packages/plugin-app-email/src/routes/folders/utils.ts";
			export { PATCH, DELETE, POST } from "./packages/plugin-app-email/src/routes/folders/route.ts";
			export { PUT as putVisibility } from "./packages/plugin-app-email/src/routes/folders/inbox-visibility/route.ts";
			export { GET as listMessages } from "./packages/plugin-app-email/src/routes/messages/route.ts";
			export { GET as getCounts } from "./packages/plugin-app-email/src/routes/messages/counts/route.ts";
			export { GET as navigate } from "./packages/plugin-app-email/src/routes/messages/navigation/route.ts";
			export { createSession } from "./src/lib/auth/session.ts";
			export { folderSchema } from "./src/lib/validators.ts";
			export * from "./src/lib/folders/tree-utils.ts";
			export { stepItem } from "./src/components/reorderable-list-utils.ts";
			export { GET as getOrder, PUT as putOrder } from "./src/app/api/settings/folder-order/route.ts";
			export { folderNodeUnread } from "./packages/plugin-app-email/src/system/components/folder-nav-tree-utils.ts";
		`,
		resolveDir: root,
		sourcefile: "label-tree-entry.ts",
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

const label = (database, folderId, mailboxId, threadKey) => database.db.prepare("INSERT INTO conversation_labels (id, folder_id, mailbox_id, thread_key, created_at) VALUES (?, ?, ?, ?, 1)").run(`${folderId}-${threadKey}`, folderId, mailboxId, threadKey);

test("deleting a label removes the labels below it and moves no mail", async (t) => {
	const { database, db, insert, rows, folderNames } = await fixture(t);
	for (const [id, mailbox, status, folder] of [["top", "m", "received", "uni"], ["deep", "m", "received", "job"], ["archived", "m", "archived", "rwth"], ["sibling", "m", "received", "unix"], ["foreign", "n", "received", "foreign"]]) {
		insert.run(id, mailbox, "inbound", status, null, null);
		label(database, folder, mailbox, id);
	}
	const before = rows();
	assert.equal(await lib.deleteFolderTree(db, "n", "uni"), null);
	assert.deepEqual(await lib.deleteFolderTree(db, "m", "uni"), ["job", "rwth", "uni"]);
	assert.deepEqual(folderNames(), { unix: "Unix", foreign: "Uni/RWTH" });
	assert.deepEqual(rows(), before);
	assert.deepEqual(database.db.prepare("SELECT folder_id FROM conversation_labels ORDER BY 1").all().map((row) => row.folder_id), ["foreign", "unix"]);
});

test("the Inbox shows labelled mail, except under a hidden label or one below it", async (t) => {
	const { database, env, insert } = await fixture(t);
	const previous = globalThis.__mailflareNodeEnv;
	globalThis.__mailflareNodeEnv = { ...env, APP_URL: "https://app.test" };
	t.after(() => { globalThis.__mailflareNodeEnv = previous; });
	for (const id of ["plain", "uni1", "deep1", "unix1"]) insert.run(id, "m", "inbound", "received", null, null);
	insert.run("other1", "n", "inbound", "received", null, null);
	for (const [folder, mailbox, id] of [["uni", "m", "uni1"], ["job", "m", "deep1"], ["unix", "m", "unix1"], ["foreign", "n", "other1"]]) label(database, folder, mailbox, id);
	const tokens = { u: await lib.createSession(env, "u"), v: await lib.createSession(env, "v") };
	const call = (handler, path, { method = "GET", body, user = "u" } = {}) => handler(new Request(`https://app.test${path}`, { method, headers: { Authorization: `Bearer ${tokens[user]}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }));
	const list = async (query) => (await (await call(lib.listMessages, `/api/messages?status=received&direction=inbound&${query}`)).json()).messages.map((row) => row.id).sort();
	const inbox = async () => (await (await call(lib.getCounts, "/api/messages/counts?mailboxId=m")).json()).counts;

	assert.deepEqual(await list("mailboxId=m"), ["deep1", "plain", "uni1", "unix1"]);
	const hide = (hiddenIds, user) => call(lib.putVisibility, "/api/folders/inbox-visibility", { method: "PUT", body: { mailboxId: "m", hiddenIds }, user });
	assert.equal((await hide(["uni"], "v")).status, 404);
	assert.equal((await hide(["uni"])).status, 200);
	assert.deepEqual(await list("mailboxId=m"), ["plain", "unix1"], "Uni/RWTH/Jobspam is hidden with Uni, Unix is not below Uni");
	assert.deepEqual(await list(""), ["other1", "plain", "unix1"], "the same name in another mailbox is not hidden");
	assert.deepEqual(await list("mailboxId=m&labelId=uni"), ["uni1"], "the label itself still lists its mail");
	const counts = await inbox();
	assert.equal(counts.folders.inbox.total, 2);
	assert.equal(counts.folders.inbox.unread, 2);
	assert.equal(counts.customFolders.uni.unread, 1);
	assert.equal((await call(lib.navigate, "/api/messages/navigation?folder=inbox&mailboxId=m")).status, 200);
	assert.equal((await hide([])).status, 200);
	assert.equal((await inbox()).folders.inbox.total, 4);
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

	const remove = (id, { token = owner } = {}) => lib.DELETE(new Request(`https://app.test/api/folders?id=${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }));

	const renamed = await call(lib.PATCH, "PATCH", { id: "uni", mailboxId: "m", name: "School", color: "#2563eb" });
	assert.equal(renamed.status, 200);
	assert.equal(folderNames().job, "School/RWTH/Jobspam");
	assert.equal(folderNames().unix, "Unix");
	assert.equal((await call(lib.PATCH, "PATCH", { id: "uni", mailboxId: "m", name: "School/RWTH", color: "#2563eb" })).status, 400);
	assert.equal((await call(lib.POST, "POST", { mailboxId: "m", name: "School/RWTH/Jobspam/Deep" })).status, 200);
	assert.equal((await remove("uni", { token: stranger })).status, 404);
	assert.equal((await remove("uni", { token: "bad" })).status, 401);
	assert.equal((await remove("missing")).status, 404);
	const deleted = await remove("uni");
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
