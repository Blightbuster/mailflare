"use client";

import type { FormEvent } from "react";
import { useLanguage } from "@mailflare/plugin-sdk/host/components/language-provider";
import { folderColorKeys } from "@mailflare/plugin-sdk/host/lib/folders/color-keys";
import type { TranslationKey } from "@mailflare/plugin-sdk/host/lib/i18n/types";
import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Archive,
  BellOff,
  CalendarClock,
  Clock,
  FileText,
  Inbox,
  MailPlus,
  Plus,
  Send,
  ShieldAlert,
  Star,
  Tag,
  Trash2,
} from "@mailflare/plugin-sdk/host/components/icons";
import { useSelectedMailbox } from "@mailflare/plugin-sdk/host/components/mailbox-provider";
import { Button } from "@mailflare/plugin-sdk/host/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@mailflare/plugin-sdk/host/components/ui/dialog";
import { Input } from "@mailflare/plugin-sdk/host/components/ui/input";
import { alertDialog, confirmDestructive, Select } from "@mailflare/plugin-sdk/host/design-system";
import { Label } from "@mailflare/plugin-sdk/host/components/ui/label";
import { useMessageCounts } from "@mailflare/plugin-sdk/host/hooks/use-message-counts";
import { hasActivePromotions } from "@mailflare/plugin-sdk/host/lib/promotions/ui-utils";
import { AUTH_SESSION_CHANGED_EVENT, authFetch } from "@mailflare/plugin-sdk/host/lib/auth/client";
import { buildFolderTree, folderDisplayPath, folderLabel, folderOptions, folderParentPath, isFolderDescendant, joinFolderPath } from "@mailflare/plugin-sdk/host/lib/folders/tree-utils";
import { loadFolderOrders, saveFolderOrderRemote } from "@mailflare/plugin-sdk/host/lib/folders/order-client";
import { getMailboxFolders, invalidateFolderCache } from "@mailflare/plugin-sdk/host/lib/folders/client";
import {
  DEFAULT_FOLDER_COLOR,
  FOLDER_COLOR_OPTIONS,
} from "@mailflare/plugin-sdk/host/lib/folders/colors";
import type { FolderColor } from "@mailflare/plugin-sdk/host/lib/folders/types";
import { NavItem } from "@mailflare/plugin-sdk/host/components/components-nav";
import { FolderNavTree } from "./folder-nav-tree";
import { FOLDER_LIST_ID, folderLevelIds, folderNodeId, folderOrderKey, syncFolderOrders, treeContainsFolder } from "./folder-nav-tree-utils";
import type { NavLink } from "@mailflare/plugin-sdk/host/components/components-nav-types";
import type { CustomFolder } from "./dashboard-nav-types";
import {
  getFolderNavCount,
  moveMessagesToSystemFolder,
} from "./dashboard-nav-utils";
import { NavSectionHeader, useSectionOpen } from "@mailflare/plugin-sdk/host/components/nav-section-header";
import { ReorderableList } from "./reorderable-list";
import { readStorage, writeStorage } from "@mailflare/plugin-sdk/host/components/reorderable-list-utils";
import { SidebarFooter } from "@mailflare/plugin-sdk/host/components/sidebar-footer";
import { SidebarHeader } from "@mailflare/plugin-sdk/host/components/sidebar-header";
import { SidebarScaffold } from "@mailflare/plugin-sdk/host/components/sidebar-scaffold";
import { useSidebar } from "@mailflare/plugin-sdk/host/components/sidebar-state";

const links = [
  { href: "/compose", labelKey: "navigation.compose", icon: MailPlus, primary: true },
  { href: "/inbox", labelKey: "navigation.inbox", icon: Inbox, preloadMessages: true },
  { href: "/promotions", labelKey: "navigation.promotions", icon: Tag, preloadMessages: true },
  { href: "/starred", labelKey: "navigation.starred", icon: Star, preloadMessages: true },
  { href: "/snoozed", labelKey: "navigation.snoozed", icon: Clock, preloadMessages: true },
  { href: "/sent", labelKey: "navigation.sent", icon: Send, preloadMessages: true },
  { href: "/scheduled", labelKey: "navigation.scheduled", icon: CalendarClock, preloadMessages: true },
  { href: "/drafts", labelKey: "navigation.drafts", icon: FileText, preloadMessages: true },
  {
    href: "/archived",
    labelKey: "navigation.archived",
    icon: Archive,
    preloadMessages: true,
  },
  { href: "/spam", labelKey: "navigation.spam", icon: ShieldAlert, preloadMessages: true },
  { href: "/trash", labelKey: "navigation.trash", icon: Trash2, preloadMessages: true },
  { href: "/subscriptions", labelKey: "navigation.subscriptions", icon: BellOff },
] satisfies (Omit<NavLink, "label"> & { labelKey: TranslationKey })[];


// Drafts, Archived, Spam, Trash and Subscriptions start tucked under "More...".
const MORE_LINK_HREFS = ["/drafts", "/archived", "/spam", "/trash", "/subscriptions"];
const MAX_VISIBLE_FOLDERS = 3;
const MORE_OPEN_KEY = "mailflare:nav:more-open";
const COLLAPSED_FOLDERS_KEY = "mailflare:nav:folders-collapsed";
const FOLDERS_OPEN_KEY = "mailflare:nav:folders-open";

const subscribeNothing = () => () => {};
const hydratedOnClient = () => true;
const hydratedOnServer = () => false;

function NavToggle({ expanded, onClick, collapsedLabel, expandedLabel }: { expanded: boolean; onClick: () => void; collapsedLabel?: string; expandedLabel?: string }) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      className="flex h-8 w-full items-center rounded-r-full pl-15.5 text-left text-[13.6px] text-neutral-700 transition-colors hover:bg-stone-200/60 max-md:min-h-11 max-md:pl-14 max-md:text-base font-[450]"
    >
      {expanded ? (expandedLabel ?? t("navigation.less")) : (collapsedLabel ?? t("navigation.more"))}
    </button>
  );
}

export function DashboardNav({ className }: { className?: string }) {
  const { t } = useLanguage();
  const { minimal, mobile } = useSidebar();
  const pathname = usePathname();
  const router = useRouter();
  // Storage is read after hydration so the server and first client render agree.
  const hydrated = useSyncExternalStore(subscribeNothing, hydratedOnClient, hydratedOnServer);
  const [moreOpenChoice, setMoreOpen] = useState<boolean | null>(null);
  const [foldersOpenChoice, setFoldersOpen] = useState<boolean | null>(null);
  const moreOpen = moreOpenChoice ?? (hydrated && readStorage(MORE_OPEN_KEY, false));
  const foldersOpen = foldersOpenChoice ?? (hydrated && readStorage(FOLDERS_OPEN_KEY, false));
  const [foldersSectionOpen, toggleFoldersSection] = useSectionOpen("mailflare:nav:folders-section-open");
  const { selectedMailbox, isLoading } = useSelectedMailbox();
  const { counts } = useMessageCounts(selectedMailbox?.id, !isLoading);
  const [folders, setFolders] = useState<CustomFolder[]>([]);
  const [foldersMailboxId, setFoldersMailboxId] = useState(selectedMailbox?.id);
  if (foldersMailboxId !== selectedMailbox?.id) {
    setFoldersMailboxId(selectedMailbox?.id);
    if (!selectedMailbox?.id) setFolders([]);
  }
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderParent, setNewFolderParent] = useState("");
  const [collapsedChoice, setCollapsedPaths] = useState<string[] | null>(null);
  const collapsedPaths = collapsedChoice ?? (hydrated ? readStorage<string[]>(COLLAPSED_FOLDERS_KEY, []) : []);
  const [newFolderColor, setNewFolderColor] =
    useState<FolderColor>(DEFAULT_FOLDER_COLOR);
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const promotionsOn = hasActivePromotions(counts.promotionModes);
  const linksWithCounts: NavLink[] = links.filter((link) => (link.href !== "/scheduled" || counts.folders.scheduled.total > 0) && (link.href !== "/promotions" || promotionsOn) && (link.href !== "/subscriptions" || promotionsOn)).map(({ labelKey, ...rest }): NavLink => {
    const link = { ...rest, label: t(labelKey) };
    if (link.href === "/inbox") {
      return { ...link, count: getFolderNavCount("inbox", counts.folders) };
    }
    if (link.href === "/promotions") {
      return { ...link, count: getFolderNavCount("promotions", counts.folders) };
    }
    if (link.href === "/snoozed") {
      return { ...link, count: getFolderNavCount("snoozed", counts.folders) };
    }
    if (link.href === "/sent") {
      return { ...link, count: getFolderNavCount("sent", counts.folders) };
    }
    if (link.href === "/scheduled") {
      return { ...link, count: counts.folders.scheduled.total };
    }
    if (link.href === "/drafts") {
      return { ...link, count: getFolderNavCount("drafts", counts.folders) };
    }
    if (link.href === "/archived") {
      return {
        ...link,
        count: getFolderNavCount("archived", counts.folders),
        onMessageDrop: (messageIds: string[]) =>
          void moveMessagesToSystemFolder(messageIds, "archive"),
      };
    }
    if (link.href === "/spam") {
      return {
        ...link,
        count: getFolderNavCount("spam", counts.folders),
        onMessageDrop: (messageIds: string[]) =>
          void moveMessagesToSystemFolder(messageIds, "spam"),
      };
    }
    if (link.href === "/trash") {
      return {
        ...link,
        count: getFolderNavCount("trash", counts.folders),
        onMessageDrop: (messageIds: string[]) =>
          void moveMessagesToSystemFolder(messageIds, "trash"),
      };
    }
    return link;
  });

  useEffect(() => {
    const reset = () => setFolders([]);
    window.addEventListener(AUTH_SESSION_CHANGED_EVENT, reset);
    return () => window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, reset);
  }, []);

  function toggleMore() {
    writeStorage(MORE_OPEN_KEY, !moreOpen);
    setMoreOpen(!moreOpen);
  }

  function toggleFolders() {
    writeStorage(FOLDERS_OPEN_KEY, !foldersOpen);
    setFoldersOpen(!foldersOpen);
  }

  const isActiveHref = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const composeLink = linksWithCounts.find((link) => link.href === "/compose");
  const mainLinks = linksWithCounts.filter((link) => link.href !== "/compose" && !MORE_LINK_HREFS.includes(link.href!));
  const moreLinks = linksWithCounts.filter((link) => MORE_LINK_HREFS.includes(link.href!));
  // The icon rail has no room for text toggles. When collapsed, the page you are on stays listed on its own.
  const showAllMoreLinks = minimal || moreOpen;
  const folderTree = buildFolderTree(folders);
  const foldersOverflow = !minimal && folderTree.length > MAX_VISIBLE_FOLDERS;
  const editingFolder = folders.find((folder) => folder.id === editingFolderId);
  // A folder cannot move into itself or one of its own subfolders.
  const parentOptions = folderOptions(folders.filter((folder) => !editingFolder ||
    (folder.id !== editingFolder.id && !isFolderDescendant(folder.name, editingFolder.name))));
  // The parent can be missing from the list: "a/b" exists without "a".
  const parentListed = !newFolderParent || parentOptions.some(({ folder }) => folder.name === newFolderParent);

  useEffect(() => {
    if (!selectedMailbox?.id) return;

    let cancelled = false;
    const load = () => {
      getMailboxFolders<{ folders?: CustomFolder[] }>(selectedMailbox.id)
        .then((data) => {
          if (!cancelled) setFolders(data.folders ?? []);
        })
        .catch(() => {
          if (!cancelled) setFolders([]);
        });
    };
    load();
    window.addEventListener("mailflare:folders-changed", load);
    return () => {
      cancelled = true;
      window.removeEventListener("mailflare:folders-changed", load);
    };
  }, [selectedMailbox?.id]);

  // The order belongs to the account. Coming back to the tab picks up changes from another device.
  useEffect(() => {
    if (folders.length === 0) return;
    let cancelled = false;
    const sync = () => {
      if (document.visibilityState !== "visible") return;
      loadFolderOrders()
        .then((orders) => {
          if (cancelled || !orders) return;
          for (const { levelId, ids } of syncFolderOrders(orders, folderLevelIds(buildFolderTree(folders)))) saveFolderOrderRemote(levelId, ids);
        })
        .catch(() => {});
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", sync);
    };
  }, [folders]);

  function toggleFolderPath(path: string) {
    const next = collapsedPaths.includes(path) ? collapsedPaths.filter((item) => item !== path) : [...collapsedPaths, path];
    writeStorage(COLLAPSED_FOLDERS_KEY, next);
    setCollapsedPaths(next);
  }

  async function reloadFolders(mailboxId: string) {
    invalidateFolderCache();
    const data = await getMailboxFolders<{ folders?: CustomFolder[] }>(mailboxId);
    setFolders(data.folders ?? []);
  }

  function openFolderDialog(folder?: CustomFolder, parent = "") {
    setEditingFolderId(folder?.id ?? null);
    setNewFolderName(folder ? folderLabel(folder.name) : "");
    setNewFolderParent(folder ? folderParentPath(folder.name) : parent);
    setNewFolderColor(FOLDER_COLOR_OPTIONS.find((option) => option.value === folder?.color)?.value ?? DEFAULT_FOLDER_COLOR);
    setFolderError(null);
    setFolderDialogOpen(true);
  }

  async function deleteFolder(folder: CustomFolder) {
    if (!selectedMailbox?.id) return;
    const mailboxId = selectedMailbox.id;
    const subfolders = folders.filter((item) => isFolderDescendant(item.name, folder.name)).length;
    const confirmed = await confirmDestructive({
      title: t("navigation.deleteFolder"),
      message: subfolders > 0
        ? t("navigation.deleteFolderTreeConfirm", { name: folderLabel(folder.name), count: subfolders })
        : t("navigation.deleteFolderConfirm", { name: folderLabel(folder.name) }),
      confirmLabel: t("navigation.deleteFolder"),
    });
    if (!confirmed) return;
    try {
      const response = await authFetch(`/api/folders?id=${encodeURIComponent(folder.id)}`, { method: "DELETE" });
      const body = (await response.json().catch(() => null)) as { deleted?: string[]; error?: unknown } | null;
      if (!response.ok) {
        await alertDialog(typeof body?.error === "string" ? body.error : t("navigation.deleteFolderFailed"));
        return;
      }
      if (body?.deleted?.some((id) => isActiveHref(`/labels/${id}`))) router.push("/inbox");
      await reloadFolders(mailboxId);
      window.dispatchEvent(new Event("mailflare:folders-changed"));
      window.dispatchEvent(new Event("mailflare:messages-changed"));
    } catch {
      await alertDialog(t("auth.serverUnreachable"));
    }
  }

  async function saveFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedMailbox?.id || !newFolderName.trim()) return;

    setAddingFolder(true);
    setFolderError(null);
    try {
      const response = await authFetch("/api/folders", {
        method: editingFolderId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingFolderId ?? undefined,
          mailboxId: selectedMailbox.id,
          name: joinFolderPath(newFolderParent, newFolderName),
          color: newFolderColor,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        setFolderError(typeof body?.error === "string" ? body.error : t(editingFolderId ? "navigation.updateFolderFailed" : "navigation.createFolderFailed"));
        return;
      }
      // A rename also renames the subfolders, so read the list again.
      await reloadFolders(selectedMailbox.id);
      window.dispatchEvent(new Event("mailflare:folders-changed"));
      setNewFolderName("");
      setNewFolderColor(DEFAULT_FOLDER_COLOR);
      setFolderDialogOpen(false);
    } catch {
      setFolderError(t("auth.serverUnreachable"));
    } finally {
      setAddingFolder(false);
    }
  }

  return (
    <SidebarScaffold className={className} header={<SidebarHeader href="/inbox" />} footer={<SidebarFooter />}>
      {composeLink && !mobile && <NavItem labelClassName="font-medium" link={composeLink} />}
      {minimal && <hr className="mx-6 my-2 border-neutral-200/70" />}
      <ReorderableList
        storageKey="mailflare:nav:layout"
        enabled={!minimal}
        lists={[
          { id: "main", items: mainLinks.map((link) => ({ id: link.href!, node: <NavItem link={link} /> })) },
          {
            id: "more",
            before: minimal ? undefined : <NavToggle expanded={moreOpen} onClick={toggleMore} />,
            visibleIds: (ordered) => showAllMoreLinks ? ordered : ordered.filter((id) => isActiveHref(id)),
            items: moreLinks.map((link) => ({ id: link.href!, node: <NavItem link={link} /> })),
          },
        ]}
      />
      {minimal && <hr className="mx-6 my-2 border-neutral-200/70" />}
      {!minimal && (
        <NavSectionHeader label={t("navigation.folders")} open={foldersSectionOpen} onToggle={toggleFoldersSection}>
          {selectedMailbox && (
            <Dialog open={folderDialogOpen} onOpenChange={(open) => { if (open) openFolderDialog(); else { setFolderDialogOpen(false); setFolderError(null); } }}>
              <DialogTrigger asChild>
                <button
                  type="button"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-500 hover:bg-blue-50 hover:text-blue-700"
                  aria-label={t("navigation.createFolder")}
                >
                  <Plus className="h-4 w-4" />
                </button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t(editingFolderId ? "navigation.editFolder" : "navigation.createFolder")}</DialogTitle>
                  <DialogDescription>
                    {t(editingFolderId ? "navigation.editFolderDescription" : "navigation.folderDescription")}
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={saveFolder} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="folderName">{t("navigation.folderName")}</Label>
                    <Input
                      id="folderName"
                      value={newFolderName}
                      onChange={(event) => setNewFolderName(event.target.value)}
                      placeholder={t("navigation.folderExample")}
                      autoFocus
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="folderParent">{t("navigation.parentFolder")}</Label>
                    <Select id="folderParent" containerClassName="h-10 w-full" className="px-3 text-sm" value={newFolderParent} onChange={(event) => setNewFolderParent(event.target.value)}>
                      <option value="">{t("navigation.noParentFolder")}</option>
                      {!parentListed && <option value={newFolderParent}>{folderDisplayPath(newFolderParent)}</option>}
                      {parentOptions.map(({ folder }) => (
                        <option key={folder.id} value={folder.name}>{folderDisplayPath(folder.name)}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>{t("navigation.color")}</Label>
                    <div
                      className="flex flex-wrap gap-2"
                      role="radiogroup"
                      aria-label={t("navigation.folderColor")}
                    >
                      {FOLDER_COLOR_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={newFolderColor === option.value}
                          aria-label={t(folderColorKeys[option.value])}
                          title={t(folderColorKeys[option.value])}
                          onClick={() => setNewFolderColor(option.value)}
                          className={`h-8 w-8 rounded-full border-2 transition-transform hover:scale-110 ${
                            newFolderColor === option.value
                              ? "border-neutral-900 ring-2 ring-neutral-300 ring-offset-2"
                              : "border-transparent"
                          }`}
                          style={{ backgroundColor: option.value }}
                        />
                      ))}
                    </div>
                  </div>
                  {folderError && <p role="alert" className="text-sm text-red-600">{folderError}</p>}
                  <Button
                    type="submit"
                    disabled={addingFolder || !newFolderName.trim()}
                  >
                    {editingFolderId
                      ? t(addingFolder ? "common.saving" : "common.save")
                      : t(addingFolder ? "navigation.creating" : "navigation.createFolder")}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          )}
        </NavSectionHeader>
      )}
      
      {!minimal && foldersSectionOpen && folders.length === 0 && (
        <div className="px-4 py-1.5 text-xs text-neutral-500">
          {t("navigation.noFolders")}
        </div>
      )}
      {(minimal || foldersSectionOpen) && <ReorderableList
        storageKey={folderOrderKey("")}
        onLayoutChange={(layout) => saveFolderOrderRemote("", layout[FOLDER_LIST_ID])}
        enabled={!minimal}
        lists={[{
          id: FOLDER_LIST_ID,
          visibleIds: (ordered) => {
            if (!foldersOverflow || foldersOpen) return ordered;
            const first = ordered.slice(0, MAX_VISIBLE_FOLDERS);
            const activeRoots = new Set(folderTree.filter((node) => treeContainsFolder(node, (folder) => isActiveHref(`/labels/${folder.id}`))).map(folderNodeId));
            const active = ordered.slice(MAX_VISIBLE_FOLDERS).find((id) => activeRoots.has(id));
            return active ? [...first, active] : first;
          },
          items: folderTree.map((node) => ({
            id: folderNodeId(node),
            node: (
              <FolderNavTree
                node={node}
                siblings={folderTree}
                flat={minimal}
                collapsedPaths={collapsedPaths}
                unread={(folder) => counts.customFolders[folder.id]?.unread ?? 0}
                onToggle={toggleFolderPath}
                onEdit={openFolderDialog}
                onCreateChild={(path) => openFolderDialog(undefined, path)}
                onDelete={(folder) => void deleteFolder(folder)}
              />
            ),
          })),
        }]}
      />}
      {foldersSectionOpen && foldersOverflow && <NavToggle expanded={foldersOpen} onClick={toggleFolders} />}
    </SidebarScaffold>
  );
}
