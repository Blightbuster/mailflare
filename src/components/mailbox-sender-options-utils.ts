import { AUTH_SESSION_CHANGED_EVENT, authFetch } from "@/lib/auth/client";
import type { MailboxSenderOption } from "./mailbox-provider-types";

let cached: MailboxSenderOption[] | undefined;
let pending: Promise<MailboxSenderOption[]> | undefined;

export function clearMailboxSenderOptions() {
	cached = undefined;
	pending = undefined;
}

if (typeof window !== "undefined") {
	window.addEventListener(AUTH_SESSION_CHANGED_EVENT, clearMailboxSenderOptions);
	window.addEventListener("mailflare:mailbox-options-changed", clearMailboxSenderOptions);
}

/** Catch-all domains by mailbox. The email app's own route does not know them, and without them only custom senders are missing. */
async function fetchCatchAllDomains(): Promise<Map<string, string[]>> {
	try {
		const response = await authFetch("/api/mailboxes/catch-all");
		if (!response.ok) return new Map();
		const { mailboxes = [] } = await response.json() as { mailboxes?: { id: string; catchAllDomains: string[] }[] };
		return new Map(mailboxes.map((mailbox) => [mailbox.id, mailbox.catchAllDomains]));
	} catch {
		return new Map();
	}
}

export function fetchMailboxSenderOptions(): Promise<MailboxSenderOption[]> {
	if (cached) return Promise.resolve(cached);
	if (pending) return pending;
	const catchAll = fetchCatchAllDomains();
	const request = authFetch("/api/mailboxes?view=senders").then(async (response) => {
		if (!response.ok) throw new Error("Unable to load sender addresses");
		const { mailboxes = [] } = await response.json() as { mailboxes?: MailboxSenderOption[] };
		const catchAllDomains = await catchAll;
		if (pending !== request) throw new Error("Sender addresses changed");
		cached = mailboxes.map((mailbox) => ({ ...mailbox, catchAllDomains: catchAllDomains.get(mailbox.id) }));
		return cached;
	}).finally(() => {
		if (pending === request) pending = undefined;
	});
	pending = request;
	return request;
}
