import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@mailflare/plugin-sdk/host/db";
import { folders } from "@mailflare/plugin-sdk/host/db/schema";
import { requireSessionUser } from "@mailflare/plugin-sdk/host/lib/api/auth";
import { requireUser } from "@mailflare/plugin-sdk/host/lib/auth/cookies";
import { getEnv } from "@mailflare/plugin-sdk/host/lib/cloudflare";
import { newId } from "@mailflare/plugin-sdk/host/lib/ids";
import { folderSchema, folderUpdateSchema } from "@mailflare/plugin-sdk/host/lib/validators";
import { deleteFolderTree, getMailboxFolderAccess, listFoldersForMailbox } from "./utils";
import { readJsonObject } from "@mailflare/plugin-sdk/host/lib/http/request";
import { hasValidSessionMutationOrigin } from "@mailflare/plugin-sdk/host/lib/auth/origin";
import { planFolderRename } from "@mailflare/plugin-sdk/host/lib/folders/tree-utils";
import { appGate } from "@mailflare/plugin-sdk/host/lib/apps/gate";

async function getHandler(request: Request) {
	const env = getEnv();
	const user = await requireUser(env, request);
	const url = new URL(request.url);
	const mailboxId = url.searchParams.get("mailboxId");
	if (!mailboxId) {
		return NextResponse.json({ folders: [] });
	}

	const db = getDb(env);
	const access = await getMailboxFolderAccess(db, user, mailboxId);
	if (!access) {
		return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });
	}

	const rows = await listFoldersForMailbox(db, mailboxId);
	return NextResponse.json({ folders: rows });
}

async function postHandler(request: Request) {
	const env = getEnv();
	const user = await requireUser(env, request);
	const parsed = folderSchema.safeParse(await readJsonObject(request));
	if (!parsed.success) {
		return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	}

	const db = getDb(env);
	const access = await getMailboxFolderAccess(db, user, parsed.data.mailboxId);
	if (!access?.canManage) {
		return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });
	}

	const { name } = parsed.data;
	const [existing] = await db
		.select()
		.from(folders)
		.where(and(eq(folders.mailboxId, parsed.data.mailboxId), sql`lower(${folders.name}) = ${name.toLowerCase()}`))
		.limit(1);
	if (existing) {
		return NextResponse.json({ error: "Label already exists" }, { status: 409 });
	}

	const id = newId("fld");
	await db.insert(folders).values({
		id,
		userId: access.mailboxUserId,
		mailboxId: parsed.data.mailboxId,
		name,
		color: parsed.data.color,
	});

	return NextResponse.json({ id, mailboxId: parsed.data.mailboxId, name, color: parsed.data.color });
}

async function patchHandler(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	const parsed = folderUpdateSchema.safeParse(await readJsonObject(request));
	if (!parsed.success) {
		return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	}

	const { id, mailboxId, name, color } = parsed.data;
	const db = getDb(env);
	const access = await getMailboxFolderAccess(db, auth.user, mailboxId);
	if (!access?.canManage) {
		return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });
	}
	// Labels below it carry their parent's path in their name, so they move along with it.
	const plan = planFolderRename(await listFoldersForMailbox(db, mailboxId), id, name);
	if ("error" in plan) {
		if (plan.error === "missing") return NextResponse.json({ error: "Label not found" }, { status: 404 });
		if (plan.error === "exists") return NextResponse.json({ error: "Label already exists" }, { status: 409 });
		return NextResponse.json({ error: plan.error === "inside" ? "A label cannot be moved into itself" : "Label path is too long" }, { status: 400 });
	}

	const [first, ...rest] = plan.renames.map((rename) =>
		db
			.update(folders)
			.set(rename.id === id ? { name: rename.name, color } : { name: rename.name })
			.where(and(eq(folders.id, rename.id), eq(folders.mailboxId, mailboxId))),
	);
	await db.batch([first, ...rest]);

	return NextResponse.json({ id, mailboxId, name, color });
}

/** Deletes a label with the labels below it. Their conversations only lose the label; no mail moves. */
async function deleteHandler(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const id = new URL(request.url).searchParams.get("id");
	if (!id) return NextResponse.json({ error: "Label is required" }, { status: 400 });

	const db = getDb(env);
	const [folder] = await db.select({ mailboxId: folders.mailboxId }).from(folders).where(eq(folders.id, id)).limit(1);
	if (!folder) return NextResponse.json({ error: "Label not found" }, { status: 404 });
	const access = await getMailboxFolderAccess(db, auth.user, folder.mailboxId);
	if (!access?.canManage) return NextResponse.json({ error: "Label not found" }, { status: 404 });
	const deleted = await deleteFolderTree(db, folder.mailboxId, id);
	return NextResponse.json({ id, deleted: deleted ?? [] });
}

export const GET = appGate("app-email", getHandler);
export const POST = appGate("app-email", postHandler);
export const PATCH = appGate("app-email", patchHandler);
export const DELETE = appGate("app-email", deleteHandler);
