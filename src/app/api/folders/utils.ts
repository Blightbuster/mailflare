import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import type { getDb } from "@/db";
import { folders, messages } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/types";
import { isFolderDescendant } from "@/lib/folders/tree-utils";
import { getMailboxAccessLevel } from "@/lib/mailboxes/access";

type Db = ReturnType<typeof getDb>;

export async function getMailboxFolderAccess(db: Db, user: SessionUser, mailboxId: string) {
	const access = await getMailboxAccessLevel(db, user, mailboxId);
	if (!access?.canRead) return null;
	return { mailboxId: access.mailbox.id, mailboxUserId: access.mailbox.userId, canManage: access.canManage };
}

export function listFoldersForMailbox(db: Db, mailboxId: string) {
	return db
		.select()
		.from(folders)
		.where(eq(folders.mailboxId, mailboxId))
		.orderBy(asc(folders.name));
}

/** Rows per UPDATE; D1 allows 100 bound parameters per statement. */
const ARCHIVE_CHUNK = 90;
const ARCHIVE_BATCH = ARCHIVE_CHUNK * 10;

/**
 * Deletes a folder and every folder below it, deepest first. Received mail in them is archived before each folder
 * goes, because the foreign key would otherwise drop it into the Inbox. Mail that is still snoozed is not archived,
 * so it comes back in the Inbox when due; sent mail, drafts, spam and trash keep their section.
 * Returns the deleted folder ids, or null when the folder is not in this mailbox.
 */
export async function deleteFolderTree(db: Db, mailboxId: string, folderId: string): Promise<string[] | null> {
	const all = await listFoldersForMailbox(db, mailboxId);
	const target = all.find((folder) => folder.id === folderId);
	if (!target) return null;
	const doomed = [target, ...all.filter((folder) => folder.id !== folderId && isFolderDescendant(folder.name, target.name))]
		.sort((a, b) => b.name.length - a.name.length);

	for (const folder of doomed) {
		const now = new Date();
		for (;;) {
			const rows = await db
				.select({ id: messages.id })
				.from(messages)
				.where(and(
					eq(messages.mailboxId, mailboxId),
					eq(messages.folderId, folder.id),
					eq(messages.status, "received"),
					or(isNull(messages.snoozedUntil), lte(messages.snoozedUntil, now)),
				))
				.limit(ARCHIVE_BATCH);
			if (rows.length === 0) break;
			for (let start = 0; start < rows.length; start += ARCHIVE_CHUNK) {
				await db
					.update(messages)
					.set({ status: "archived", folderId: null })
					.where(inArray(messages.id, rows.slice(start, start + ARCHIVE_CHUNK).map((row) => row.id)));
			}
		}
		await db.delete(folders).where(and(eq(folders.id, folder.id), eq(folders.mailboxId, mailboxId)));
	}
	return doomed.map((folder) => folder.id);
}
