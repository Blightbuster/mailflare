import { and, eq, exists, inArray, not, sql, aliasedTable } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { conversationLabels, folders, messages } from "@/db/schema";
import { concatText, startsWith } from "@/db/sql";
import { isMissingColumnError, isMissingTableError } from "@/lib/database-errors";
import { labelledMessages } from "@/lib/labels/conditions";
import { hiddenFolderIds } from "./tree-utils";

/**
 * The Inbox lists every received message, labelled or not, except conversations with a label marked "hide from
 * Inbox" or one below it in the tree. Before migration 0108 no label can be marked, so the Inbox shows everything.
 */
export async function loadInboxHiddenFolderIds(db: AppDatabase, mailboxIds: string[]): Promise<string[]> {
	if (mailboxIds.length === 0) return [];
	try {
		const inScope = inArray(folders.mailboxId, mailboxIds);
		const marked = await db.select({ id: folders.id }).from(folders).where(and(inScope, eq(folders.hideFromInbox, true))).limit(1);
		if (marked.length === 0) return [];
		const rows = await db
			.select({ id: folders.id, name: folders.name, mailboxId: folders.mailboxId, hideFromInbox: folders.hideFromInbox })
			.from(folders)
			.where(inScope);
		return mailboxIds.flatMap((mailboxId) => hiddenFolderIds(rows.filter((row) => row.mailboxId === mailboxId)));
	} catch (error) {
		if (isMissingColumnError(error) || isMissingTableError(error)) return [];
		throw error;
	}
}

const child = aliasedTable(folders, "hidden_label");
const marked = aliasedTable(folders, "marked_label");

/**
 * Whether the message's conversation carries a hidden label. It looks the marks up itself instead of taking the ids,
 * so it binds no parameters however many labels are hidden (D1 allows 100 per statement). Only for databases where
 * `loadInboxHiddenFolderIds` found something: the column may be missing before its migration.
 */
export function hiddenFromInbox(): SQL {
	const below = startsWith(child.name, concatText(sql`${marked.name}`, "/"));
	const isMarked = exists(sql`(SELECT 1 FROM ${folders} AS ${sql.identifier("marked_label")} WHERE ${marked.mailboxId} = ${child.mailboxId} AND ${marked.hideFromInbox} AND (${marked.id} = ${child.id} OR ${below}))`);
	const hiddenLabels = sql`(SELECT ${child.id} FROM ${folders} AS ${sql.identifier("hidden_label")} WHERE ${isMarked})`;
	return inArray(messages.id, sql`(${labelledMessages(sql`${messages.id}`, sql`${conversationLabels.folderId} IN ${hiddenLabels}`)})`);
}

/** What the Inbox leaves out because of hidden labels; undefined when nothing is hidden. */
export async function inboxFolderCondition(db: AppDatabase, mailboxIds: string[]): Promise<SQL | undefined> {
	return (await loadInboxHiddenFolderIds(db, mailboxIds)).length === 0 ? undefined : not(hiddenFromInbox());
}
