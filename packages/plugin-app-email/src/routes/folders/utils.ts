import { and, asc, eq } from "drizzle-orm";
import type { getDb } from "@mailflare/plugin-sdk/host/db";
import { conversationLabels, folders } from "@mailflare/plugin-sdk/host/db/schema";
import type { SessionUser } from "@mailflare/plugin-sdk/host/lib/auth/types";
import { isFolderDescendant } from "@mailflare/plugin-sdk/host/lib/folders/tree-utils";
import { getMailboxAccessLevel } from "@mailflare/plugin-sdk/host/lib/mailboxes/access";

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

/**
 * Deletes a label and every label below it, deepest first. Conversations only lose the label: no mail moves, and mail
 * a hidden label kept out of the Inbox shows there again. The label rows go first in a statement of their own, because
 * MySQL runs no triggers for rows a foreign key removes, and mail apps learn of the change from those triggers.
 * Returns the deleted ids, or null when the label is not in this mailbox.
 */
export async function deleteFolderTree(db: Db, mailboxId: string, folderId: string): Promise<string[] | null> {
	const all = await listFoldersForMailbox(db, mailboxId);
	const target = all.find((folder) => folder.id === folderId);
	if (!target) return null;
	const doomed = [target, ...all.filter((folder) => folder.id !== folderId && isFolderDescendant(folder.name, target.name))]
		.sort((a, b) => b.name.length - a.name.length);
	for (const folder of doomed) {
		await db.delete(conversationLabels).where(eq(conversationLabels.folderId, folder.id));
		await db.delete(folders).where(and(eq(folders.id, folder.id), eq(folders.mailboxId, mailboxId)));
	}
	return doomed.map((folder) => folder.id);
}
