import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { userFolderOrders } from "@/db/schema";
import { isMissingTableError } from "@/lib/database-errors";
import type { FolderOrders } from "./order-types";

/** The user's folder order per level; null before migration 0107, when orders only live in the browser. */
export async function getFolderOrders(env: CloudflareEnv, userId: string): Promise<FolderOrders | null> {
	try {
		const rows = await getDb(env)
			.select({ parentId: userFolderOrders.parentId, folderIds: userFolderOrders.folderIds })
			.from(userFolderOrders)
			.where(eq(userFolderOrders.userId, userId));
		return Object.fromEntries(rows.map((row) => [row.parentId, JSON.parse(row.folderIds) as string[]]));
	} catch (error) {
		if (isMissingTableError(error)) return null;
		throw error;
	}
}

/** Returns false when migration 0107 is not applied yet. */
export async function saveFolderOrder(env: CloudflareEnv, userId: string, parentId: string, ids: string[]): Promise<boolean> {
	const values = { folderIds: JSON.stringify(ids), updatedAt: new Date() };
	try {
		await getDb(env)
			.insert(userFolderOrders)
			.values({ id: `${userId}:${parentId}`, userId, parentId, ...values })
			.onConflictDoUpdate({ target: userFolderOrders.id, set: values });
		return true;
	} catch (error) {
		if (isMissingTableError(error)) return false;
		throw error;
	}
}
