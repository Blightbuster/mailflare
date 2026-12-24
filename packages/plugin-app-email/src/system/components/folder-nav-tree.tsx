"use client";

import { ArrowDown, ArrowUp, ChevronRight, Edit02, FolderPlus, MoreVertical, Tag, Trash2 } from "@mailflare/plugin-sdk/host/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton } from "@mailflare/plugin-sdk/host/design-system";
import { saveFolderOrderRemote } from "@mailflare/plugin-sdk/host/lib/folders/order-client";
import { cn } from "@mailflare/plugin-sdk/host/lib/utils";
import { NAV_INDENT, NavItem } from "@mailflare/plugin-sdk/host/components/components-nav";
import { setConversationLabel } from "../lib/labels/client";
import type { FolderNavTreeProps } from "./folder-nav-tree-types";
import { FOLDER_LIST_ID, folderLevelId, folderNodeId, folderNodeUnread, folderOrderKey } from "./folder-nav-tree-utils";
import { useLanguage } from "@mailflare/plugin-sdk/host/components/language-provider";
import { ReorderableList } from "./reorderable-list";
import { stepStoredItem } from "@mailflare/plugin-sdk/host/components/reorderable-list-utils";

/** A folder row with its subfolders below it, to any depth. */
export function FolderNavTree(props: FolderNavTreeProps) {
	const { node, parent, siblings, flat, collapsedPaths, unread, onToggle, onEdit, onCreateChild, onDelete } = props;
	const { t } = useLanguage();
	const { folder } = node;
	const hasChildren = node.children.length > 0;
	const collapsed = hasChildren && !flat && collapsedPaths.includes(node.path);
	const count = folderNodeUnread(node, collapsed, unread);

	const step = (by: -1 | 1) => {
		const levelId = folderLevelId(parent);
		const layout = stepStoredItem(folderOrderKey(levelId), FOLDER_LIST_ID, siblings.map(folderNodeId), folderNodeId(node), by);
		if (layout) saveFolderOrderRemote(levelId, layout[FOLDER_LIST_ID]);
	};

	const menu = (
		// The rows reorder on press-and-hold; a press in this menu (also in its portal) must not start that.
		<span className="contents" onPointerDown={(event) => event.stopPropagation()}>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<IconButton
						aria-label={t("navigation.folderActions", { name: node.label })}
						className="absolute right-2 top-1/2 h-7 w-7 -translate-y-1/2 p-0 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/nav:opacity-100 [@media(hover:hover)]:group-hover/nav:opacity-100"
					>
						<MoreVertical className="h-4 w-4" />
					</IconButton>
				</DropdownMenuTrigger>
				<DropdownMenuContent>
					<DropdownMenuItem icon={<FolderPlus className="h-4 w-4" />} onSelect={() => onCreateChild(node.path)}>{t("navigation.createSubfolder")}</DropdownMenuItem>
					{folder && <DropdownMenuItem icon={<Edit02 className="h-4 w-4" />} onSelect={() => onEdit(folder)}>{t("navigation.editFolder")}</DropdownMenuItem>}
					{siblings.length > 1 && <DropdownMenuItem icon={<ArrowUp className="h-4 w-4" />} onSelect={() => step(-1)}>{t("navigation.moveFolderUp")}</DropdownMenuItem>}
					{siblings.length > 1 && <DropdownMenuItem icon={<ArrowDown className="h-4 w-4" />} onSelect={() => step(1)}>{t("navigation.moveFolderDown")}</DropdownMenuItem>}
					{folder && <DropdownMenuItem destructive icon={<Trash2 className="h-4 w-4" />} onSelect={() => onDelete(folder)}>{t("navigation.deleteFolder")}</DropdownMenuItem>}
				</DropdownMenuContent>
			</DropdownMenu>
		</span>
	);

	return (
		<>
			<div className="relative">
				{folder ? (
					<NavItem
						wrap
						boldActive={false}
						depth={node.depth}
						onEdit={() => onEdit(folder)}
						editLabel={t("navigation.editFolder")}
						menu={menu}
						link={{
							href: `/labels/${folder.id}`,
							label: flat ? folder.name : node.label,
							icon: Tag,
							preloadMessages: true,
							iconColor: folder.color,
							count,
							onMessageDrop: (messageIds: string[]) => void Promise.all(messageIds.map((messageId) => setConversationLabel(messageId, folder.id, true))).catch(() => {}),
						}}
					/>
				) : !flat && (
					// No folder of this name exists, only deeper ones: a heading for them.
					<div
						className="group/nav relative flex min-h-9 items-center gap-3 pr-11 text-sm text-fg-muted max-md:min-h-11 max-md:text-base"
						style={{ paddingLeft: `calc(1.75rem + ${node.depth} * ${NAV_INDENT})` }}
					>
						<Tag size={16} strokeWidth={2} className="shrink-0 max-md:h-5 max-md:w-5" />
						<span className="min-w-0 flex-1 break-words">{node.label}</span>
						{menu}
					</div>
				)}
				{/* After the row, so it stays clickable on top of it. */}
				{hasChildren && !flat && (
					<span className="absolute inset-y-0 left-0 flex items-center" style={{ paddingLeft: `calc(${node.depth} * ${NAV_INDENT})` }}>
						<IconButton
							aria-label={t(collapsed ? "navigation.expandFolder" : "navigation.collapseFolder", { name: node.label })}
							aria-expanded={!collapsed}
							className="h-6 w-6 p-0"
							onClick={() => onToggle(node.path)}
						>
							<ChevronRight className={cn("h-3.5 w-3.5 transition-transform", !collapsed && "rotate-90")} />
						</IconButton>
					</span>
				)}
			</div>
			{hasChildren && !collapsed && (
				<ReorderableList
					storageKey={folderOrderKey(folderLevelId(node))}
					onLayoutChange={(layout) => saveFolderOrderRemote(folderLevelId(node), layout[FOLDER_LIST_ID])}
					enabled={!flat}
					lists={[{
						id: FOLDER_LIST_ID,
						items: node.children.map((child) => ({
							id: folderNodeId(child),
							node: <FolderNavTree {...props} node={child} parent={node} siblings={node.children} />,
						})),
					}]}
				/>
			)}
		</>
	);
}
