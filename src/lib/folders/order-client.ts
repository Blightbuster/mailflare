"use client";

import { authFetch } from "@/lib/auth/client";
import type { FolderOrders } from "./order-types";

/** Saves run one after another, so the last change wins. */
let saving: Promise<unknown> = Promise.resolve();
let pending = 0;

export function saveFolderOrderRemote(parentId: string, ids: string[]): void {
	pending += 1;
	saving = saving
		.then(() => authFetch("/api/settings/folder-order", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ parentId, ids }),
		}))
		// The browser keeps its own copy, so a failed save only means other devices do not see it.
		.catch(() => {})
		.finally(() => { pending -= 1; });
}

/** The saved orders, or null when the server has none to offer or this browser is still saving a newer one. */
export async function loadFolderOrders(): Promise<FolderOrders | null> {
	if (pending > 0) return null;
	const response = await authFetch("/api/settings/folder-order", { cache: "no-store" });
	if (!response.ok || pending > 0) return null;
	const { orders } = (await response.json()) as { orders: FolderOrders | null };
	return pending > 0 ? null : orders;
}
