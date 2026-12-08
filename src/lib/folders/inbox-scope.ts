import { and, eq, inArray, isNull, notInArray, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { getDb } from "@/db";
import { folders, messages } from "@/db/schema";
import { isMissingColumnError } from "@/lib/database-errors";

type Db = ReturnType<typeof getDb>;

/**
 * The Inbox lists every received message, filed or not, except mail in folders marked "hide from Inbox".
 * Before migration 0108 no folder can be marked, so the Inbox shows everything.
 */
export async function loadInboxHiddenFolderIds(db: Db, mailboxIds: string[]): Promise<string[]> {
	if (mailboxIds.length === 0) return [];
	try {
		const rows = await db
			.select({ id: folders.id })
			.from(folders)
			.where(and(inArray(folders.mailboxId, mailboxIds), eq(folders.hideFromInbox, true)));
		return rows.map((row) => row.id);
	} catch (error) {
		if (isMissingColumnError(error)) return [];
		throw error;
	}
}

export async function inboxFolderCondition(db: Db, mailboxIds: string[]): Promise<SQL | undefined> {
	const hidden = await loadInboxHiddenFolderIds(db, mailboxIds);
	return hidden.length === 0 ? undefined : or(isNull(messages.folderId), notInArray(messages.folderId, hidden))!;
}
