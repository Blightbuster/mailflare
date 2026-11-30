export type FolderLike = { id: string; name: string };

/** One row of the folder tree. `folder` is null when only deeper folders exist ("a/b" without "a"). */
export type FolderTreeNode<T extends FolderLike> = {
	/** Full path, which is also the folder's name. */
	path: string;
	/** Last path segment, what the tree shows. */
	label: string;
	depth: number;
	folder: T | null;
	children: FolderTreeNode<T>[];
};

export type FolderRename = { id: string; name: string };
