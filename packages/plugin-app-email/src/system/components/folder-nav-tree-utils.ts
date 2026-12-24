import type { FolderOrders } from "@mailflare/plugin-sdk/host/lib/folders/order-types";
import type { FolderLike, FolderTreeNode } from "@mailflare/plugin-sdk/host/lib/folders/tree-types";
import { readStorage, storeLayout } from "@mailflare/plugin-sdk/host/components/reorderable-list-utils";
import type { ReorderableLayout } from "@mailflare/plugin-sdk/host/components/reorderable-list-types";

/** Stable id of a row in the saved folder order. */
export function folderNodeId<T extends FolderLike>(node: FolderTreeNode<T>): string {
	return node.folder?.id ?? `path:${node.path}`;
}

export function treeContainsFolder<T extends FolderLike>(node: FolderTreeNode<T>, matches: (folder: T) => boolean): boolean {
	return (node.folder !== null && matches(node.folder)) || node.children.some((child) => treeContainsFolder(child, matches));
}

/** Unread mail of the row; a collapsed row also counts the subfolders it hides. */
export function folderNodeUnread<T extends FolderLike>(node: FolderTreeNode<T>, collapsed: boolean, unread: (folder: T) => number): number {
	const own = node.folder ? unread(node.folder) : 0;
	return collapsed ? node.children.reduce((total, child) => total + folderNodeUnread(child, true, unread), own) : own;
}

/** The list id inside every saved folder order. */
export const FOLDER_LIST_ID = "folders";

const ORDER_KEY = "mailflare:nav:layout:folders";

/** The level a folder's subfolders are on; "" is the top level. */
export function folderLevelId<T extends FolderLike>(parent?: FolderTreeNode<T>): string {
	return parent ? folderNodeId(parent) : "";
}

/** Where this browser keeps the order of a level. */
export function folderOrderKey(levelId: string): string {
	return levelId ? `${ORDER_KEY}:${levelId}` : ORDER_KEY;
}

/** Every level of the tree that has rows. */
export function folderLevelIds<T extends FolderLike>(roots: FolderTreeNode<T>[]): string[] {
	const below = (node: FolderTreeNode<T>): string[] => (node.children.length > 0 ? [folderLevelId(node), ...node.children.flatMap(below)] : []);
	return ["", ...roots.flatMap(below)];
}

/**
 * Brings this browser's orders in line with the account's. A level the account knows replaces the local one; a level
 * only this browser has ordered is returned so it can be saved, which carries over orders from before they were synced.
 */
export function syncFolderOrders(remote: FolderOrders, levelIds: string[]): { levelId: string; ids: string[] }[] {
	const missing: { levelId: string; ids: string[] }[] = [];
	for (const levelId of new Set([...levelIds, ...Object.keys(remote)])) {
		const key = folderOrderKey(levelId);
		const local = readStorage<ReorderableLayout>(key, {})[FOLDER_LIST_ID];
		const ids = remote[levelId];
		if (!ids) {
			if (local?.length) missing.push({ levelId, ids: local });
		} else if (JSON.stringify(local) !== JSON.stringify(ids)) storeLayout(key, { [FOLDER_LIST_ID]: ids });
	}
	return missing;
}
