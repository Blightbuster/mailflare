import type { FolderLike, FolderRename, FolderTreeNode } from "./tree-types";

/** Folders nest by name: "Shop/Amazon" is the subfolder "Amazon" of "Shop". */
export const FOLDER_SEPARATOR = "/";
/** Longest full path. The MySQL schema keeps the name in a VARCHAR(255). */
export const MAX_FOLDER_PATH = 255;

export function folderSegments(name: string): string[] {
	return name.split(FOLDER_SEPARATOR).map((segment) => segment.trim()).filter(Boolean);
}

/** Trims every segment and drops empty ones, so "/ Shop // Amazon" is stored as "Shop/Amazon". */
export function normalizeFolderPath(name: string): string {
	return folderSegments(name).join(FOLDER_SEPARATOR);
}

export function folderLabel(name: string): string {
	return folderSegments(name).at(-1) ?? name;
}

/** The path for places without a tree, such as selects: "Uni / RWTH". */
export function folderDisplayPath(name: string): string {
	return folderSegments(name).join(` ${FOLDER_SEPARATOR} `) || name;
}

export function folderParentPath(name: string): string {
	return folderSegments(name).slice(0, -1).join(FOLDER_SEPARATOR);
}

export function joinFolderPath(parent: string, name: string): string {
	return normalizeFolderPath(parent ? `${parent}${FOLDER_SEPARATOR}${name}` : name);
}

export function isFolderDescendant(name: string, ancestor: string): boolean {
	return name.startsWith(`${ancestor}${FOLDER_SEPARATOR}`);
}

/** Builds the tree, siblings sorted by name. Names that normalize to one path keep a row each. */
export function buildFolderTree<T extends FolderLike>(folders: T[]): FolderTreeNode<T>[] {
	const roots: FolderTreeNode<T>[] = [];
	const byPath = new Map<string, FolderTreeNode<T>>();

	function ensure(segments: string[]): FolderTreeNode<T> {
		const path = segments.join(FOLDER_SEPARATOR);
		const known = byPath.get(path);
		if (known) return known;
		const node: FolderTreeNode<T> = { path, label: segments.at(-1)!, depth: segments.length - 1, folder: null, children: [] };
		byPath.set(path, node);
		(segments.length > 1 ? ensure(segments.slice(0, -1)).children : roots).push(node);
		return node;
	}

	for (const folder of folders) {
		const segments = folderSegments(folder.name);
		const node = ensure(segments.length > 0 ? segments : [folder.name]);
		if (!node.folder) node.folder = folder;
		else {
			const siblings = segments.length > 1 ? ensure(segments.slice(0, -1)).children : roots;
			siblings.push({ ...node, folder, children: [] });
		}
	}

	const sort = (nodes: FolderTreeNode<T>[]) => {
		nodes.sort((a, b) => a.label.localeCompare(b.label));
		for (const node of nodes) sort(node.children);
	};
	sort(roots);
	return roots;
}

/** The tree top to bottom, parents before their subfolders. */
export function flattenFolderTree<T extends FolderLike>(nodes: FolderTreeNode<T>[]): FolderTreeNode<T>[] {
	return nodes.flatMap((node) => [node, ...flattenFolderTree(node.children)]);
}

/** Existing folders in tree order with the depth to indent them by, for menus and selects. */
export function folderOptions<T extends FolderLike>(folders: T[]): { folder: T; label: string; depth: number }[] {
	return flattenFolderTree(buildFolderTree(folders)).flatMap(({ folder, label, depth }) => (folder ? [{ folder, label, depth }] : []));
}

/**
 * Renaming or moving a folder takes its subfolders along. Returns every row to write, shallowest first,
 * or why the change is not possible.
 */
export function planFolderRename(folders: FolderLike[], id: string, newName: string): { renames: FolderRename[] } | { error: "missing" | "inside" | "exists" | "long" } {
	const current = folders.find((folder) => folder.id === id);
	if (!current) return { error: "missing" };
	if (isFolderDescendant(newName, current.name)) return { error: "inside" };
	const moved = [current, ...folders.filter((folder) => folder.id !== id && isFolderDescendant(folder.name, current.name))];
	const renames = moved
		.map((folder) => ({ id: folder.id, name: `${newName}${folder.name.slice(current.name.length)}` }))
		.sort((a, b) => a.name.length - b.name.length);
	if (renames.some((rename) => rename.name.length > MAX_FOLDER_PATH)) return { error: "long" };
	const movedIds = new Set(renames.map((rename) => rename.id));
	const taken = new Set(folders.filter((folder) => !movedIds.has(folder.id)).map((folder) => folder.name.toLowerCase()));
	if (renames.some((rename) => taken.has(rename.name.toLowerCase()))) return { error: "exists" };
	return { renames };
}

/** The folders of one mailbox that stay out of the Inbox: the marked ones and everything below them. */
export function hiddenFolderIds(folders: (FolderLike & { hideFromInbox?: boolean | null })[]): string[] {
	const marked = folders.filter((folder) => folder.hideFromInbox);
	return folders.filter((folder) => folder.hideFromInbox || marked.some((parent) => isFolderDescendant(folder.name, parent.name))).map((folder) => folder.id);
}
