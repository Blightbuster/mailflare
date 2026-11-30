import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { folders } from "@/db/schema";
import { requireSessionUser } from "@/lib/api/auth";
import { requireUser } from "@/lib/auth/cookies";
import { getEnv } from "@/lib/cloudflare";
import { newId } from "@/lib/ids";
import { folderDeleteSchema, folderSchema, folderUpdateSchema } from "@/lib/validators";
import { deleteFolderTree, getMailboxFolderAccess, listFoldersForMailbox } from "./utils";
import { readJsonObject } from "@/lib/http/request";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { planFolderRename } from "@/lib/folders/tree-utils";

export async function GET(request: Request) {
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

export async function POST(request: Request) {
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
		.where(and(eq(folders.mailboxId, parsed.data.mailboxId), eq(folders.name, name)))
		.limit(1);
	if (existing) {
		return NextResponse.json({ error: "Folder already exists" }, { status: 409 });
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

export async function PATCH(request: Request) {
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
	// Subfolders carry their parent's path in their name, so they move along with it.
	const plan = planFolderRename(await listFoldersForMailbox(db, mailboxId), id, name);
	if ("error" in plan) {
		if (plan.error === "missing") return NextResponse.json({ error: "Folder not found" }, { status: 404 });
		if (plan.error === "exists") return NextResponse.json({ error: "Folder already exists" }, { status: 409 });
		return NextResponse.json({ error: plan.error === "inside" ? "A folder cannot be moved into itself" : "Folder path is too long" }, { status: 400 });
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

/** Deletes a folder with its subfolders. The mail in them is kept: it moves to Archive. */
export async function DELETE(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const parsed = folderDeleteSchema.safeParse(await readJsonObject(request));
	if (!parsed.success) {
		return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	}

	const { id, mailboxId } = parsed.data;
	const db = getDb(env);
	const access = await getMailboxFolderAccess(db, auth.user, mailboxId);
	if (!access?.canManage) {
		return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });
	}
	const deleted = await deleteFolderTree(db, mailboxId, id);
	if (!deleted) return NextResponse.json({ error: "Folder not found" }, { status: 404 });
	return NextResponse.json({ ok: true, deleted });
}
