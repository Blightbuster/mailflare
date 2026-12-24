import { loadInboxHiddenFolderIds } from "@mailflare/plugin-sdk/host/lib/folders/inbox-scope";
import { labelsForRows } from "@mailflare/plugin-sdk/host/lib/labels/service";
import { listAccessibleMailboxIdSet } from "./access";
import type { JmapContext } from "./types";

/** Statuses whose mail is listed under its labels; drafts, archive, spam and trash are only in their own Mailbox. */
export const LABELLED_STATUSES = ["received", "sent", "queued", "failed"];

export function showsLabels(status: string): boolean {
	return LABELLED_STATUSES.includes(status);
}

/** What `mailboxIds` needs besides the row: the label ids of each message, and the labels that keep mail out of the Inbox. */
export type LabelView = { labels: ReadonlyMap<string, readonly string[]>; hidden: ReadonlySet<string> };

/** Labels hidden from the Inbox in the account's mailboxes, with those below them. */
export function hiddenLabelIds(ctx: JmapContext): Promise<string[]> {
	if (ctx.memo === null) return loadHidden(ctx);
	const memo = (ctx.memo ??= {});
	if (!memo.hiddenLabels) {
		const pending = loadHidden(ctx);
		memo.hiddenLabels = pending;
		pending.catch(() => {
			if (memo.hiddenLabels === pending) memo.hiddenLabels = undefined;
		});
	}
	return memo.hiddenLabels;
}

async function loadHidden(ctx: JmapContext): Promise<string[]> {
	return loadInboxHiddenFolderIds(ctx.db, [...(await listAccessibleMailboxIdSet(ctx))]);
}

export async function loadLabelView(ctx: JmapContext, rows: Parameters<typeof labelsForRows>[1]): Promise<LabelView> {
	const [chips, hidden] = await Promise.all([labelsForRows(ctx.db, rows), hiddenLabelIds(ctx)]);
	return { labels: new Map([...chips].map(([id, labels]) => [id, labels.map((label) => label.id)])), hidden: new Set(hidden) };
}
