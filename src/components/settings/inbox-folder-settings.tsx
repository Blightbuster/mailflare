"use client";

import { useEffect, useState } from "react";
import { Alert, Checkbox, Skeleton } from "@/design-system";
import { useLanguage } from "@/components/language-provider";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { authFetch } from "@/lib/auth/client";
import { getMailboxFolders, invalidateFolderCache } from "@/lib/folders/client";
import { dispatchMessagesChanged } from "@/lib/messages/change-events";
import { folderDisplayPath } from "@/lib/folders/tree-utils";

type InboxFolder = { id: string; name: string; hideFromInbox?: boolean };

/** Settings → Inbox: the Inbox lists all received mail; the folders ticked here keep theirs out of it. */
export function InboxFolderSettings() {
	const { t } = useLanguage();
	const { selectedMailbox } = useSelectedMailbox();
	const mailboxId = selectedMailbox?.id;
	const [loaded, setLoaded] = useState<{ mailboxId: string; folders: InboxFolder[] } | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!mailboxId) return;
		let cancelled = false;
		getMailboxFolders<{ folders?: InboxFolder[] }>(mailboxId)
			.then((data) => { if (!cancelled) setLoaded({ mailboxId, folders: data.folders ?? [] }); })
			.catch(() => { if (!cancelled) setLoaded({ mailboxId, folders: [] }); });
		return () => { cancelled = true; };
	}, [mailboxId]);

	const folders = loaded && loaded.mailboxId === mailboxId ? loaded.folders : null;
	if (!mailboxId || !folders) return <Skeleton className="h-24 w-full" />;
	if (folders.length === 0) return <p className="text-sm text-fg-muted">{t("settings.inboxFolders.none")}</p>;

	async function toggle(id: string, hidden: boolean) {
		if (!mailboxId || !folders) return;
		const previous = folders;
		const next = folders.map((folder) => folder.id === id ? { ...folder, hideFromInbox: hidden } : folder);
		setLoaded({ mailboxId, folders: next });
		setSaving(true);
		setError(null);
		try {
			const response = await authFetch("/api/folders/inbox-visibility", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ mailboxId, hiddenIds: next.filter((folder) => folder.hideFromInbox).map((folder) => folder.id) }),
			});
			if (!response.ok) throw new Error("save failed");
			invalidateFolderCache();
			dispatchMessagesChanged();
		} catch {
			setLoaded({ mailboxId, folders: previous });
			setError(t("settings.inboxFolders.error"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<div className="space-y-3">
			<p className="text-sm text-fg-muted">{t("settings.inboxFolders.help")}</p>
			<ul className="space-y-2">
				{[...folders].sort((a, b) => a.name.localeCompare(b.name)).map((folder) => (
					<li key={folder.id}>
						<label className="flex items-center gap-3 text-sm">
							<Checkbox checked={!!folder.hideFromInbox} disabled={saving} onChange={(event) => void toggle(folder.id, event.target.checked)} />
							<span>{folderDisplayPath(folder.name)}</span>
						</label>
					</li>
				))}
			</ul>
			{error && <Alert tone="danger" role="alert">{error}</Alert>}
		</div>
	);
}
