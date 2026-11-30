import type { FolderLike, FolderTreeNode } from "@/lib/folders/tree-types";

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

/** Where the order of a folder's subfolders is saved; without a parent, that of the top level. */
export function folderOrderKey<T extends FolderLike>(parent?: FolderTreeNode<T>): string {
	return parent ? `mailflare:nav:layout:folders:${folderNodeId(parent)}` : "mailflare:nav:layout:folders";
}
