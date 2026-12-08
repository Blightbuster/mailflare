import { and, eq, inArray, notInArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { folders } from "@/db/schema";
import { requireSessionUser } from "@/lib/api/auth";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { isMissingColumnError } from "@/lib/database-errors";
import { readJsonObject } from "@/lib/http/request";
import { folderInboxVisibilitySchema } from "@/lib/validators";
import { getMailboxFolderAccess } from "../utils";

/** Sets which folders of a mailbox keep their mail out of the Inbox; every other folder's mail shows there too. */
export async function PUT(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const parsed = folderInboxVisibilitySchema.safeParse(await readJsonObject(request));
	if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

	const { mailboxId, hiddenIds } = parsed.data;
	const db = getDb(env);
	const access = await getMailboxFolderAccess(db, auth.user, mailboxId);
	if (!access?.canManage) return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });

	try {
		const inMailbox = eq(folders.mailboxId, mailboxId);
		const [first, ...rest] = [
			db.update(folders).set({ hideFromInbox: false }).where(hiddenIds.length ? and(inMailbox, notInArray(folders.id, hiddenIds)) : inMailbox),
			...(hiddenIds.length ? [db.update(folders).set({ hideFromInbox: true }).where(and(inMailbox, inArray(folders.id, hiddenIds)))] : []),
		];
		await db.batch([first, ...rest]);
	} catch (error) {
		if (isMissingColumnError(error)) {
			return NextResponse.json({ error: "Apply pending database migrations first", code: "MIGRATION_REQUIRED" }, { status: 409 });
		}
		throw error;
	}
	return NextResponse.json({ ok: true, hiddenIds });
}
