import type { FolderTreeNode } from "@mailflare/plugin-sdk/host/lib/folders/tree-types";
import type { CustomFolder } from "./dashboard-nav-types";

export type FolderNavTreeProps = {
	node: FolderTreeNode<CustomFolder>;
	/** The row above and everything in it, which this row is ordered within; none at the top level. */
	parent?: FolderTreeNode<CustomFolder>;
	/** The rows on the same level, this one included. */
	siblings: FolderTreeNode<CustomFolder>[];
	/** The icon rail lists every folder without nesting. */
	flat?: boolean;
	collapsedPaths: string[];
	unread: (folder: CustomFolder) => number;
	onToggle: (path: string) => void;
	onEdit: (folder: CustomFolder) => void;
	onCreateChild: (path: string) => void;
	onDelete: (folder: CustomFolder) => void;
};
