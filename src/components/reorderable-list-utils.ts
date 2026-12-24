import type { ReorderableLayout } from "./reorderable-list-types";

/**
 * Saved placement first (dropping ids that no longer exist or repeat), then any item the
 * layout has never seen goes at the end of its default list.
 */
export function resolveLayout(defaults: ReorderableLayout, stored: ReorderableLayout): ReorderableLayout {
	const known = new Set(Object.values(defaults).flat());
	const placed = new Set<string>();
	const layout: ReorderableLayout = {};
	for (const listId of Object.keys(defaults)) {
		layout[listId] = (stored[listId] ?? []).filter((id) => known.has(id) && !placed.has(id) && !!placed.add(id));
	}
	for (const [listId, ids] of Object.entries(defaults)) {
		for (const id of ids) if (!placed.has(id)) layout[listId].push(id);
	}
	return layout;
}

/** Take `id` out of whichever list holds it and insert it into `listId` before `beforeId` (end when null). */
export function moveItem(layout: ReorderableLayout, id: string, listId: string, beforeId: string | null): ReorderableLayout {
	const next: ReorderableLayout = {};
	for (const [key, ids] of Object.entries(layout)) next[key] = ids.filter((item) => item !== id);
	const target = next[listId] ?? [];
	const index = beforeId === null ? -1 : target.indexOf(beforeId);
	if (index < 0) target.push(id);
	else target.splice(index, 0, id);
	next[listId] = target;
	return next;
}

export function readStorage<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(key);
		return raw === null ? fallback : (JSON.parse(raw) as T);
	} catch {
		return fallback;
	}
}

export function writeStorage(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Storage can be unavailable (private windows); the setting just won't persist.
	}
}

/** Sent on `window` when a saved layout changes outside the list that shows it. */
export const LAYOUT_CHANGED_EVENT = "mailflare:nav-layout-changed";

/** `layout` with `id` one place up or down its list; null when it is already at that end. */
export function stepItem(layout: ReorderableLayout, listId: string, id: string, step: -1 | 1): ReorderableLayout | null {
	const ids = layout[listId] ?? [];
	const index = ids.indexOf(id);
	const target = index + step;
	if (index < 0 || target < 0 || target >= ids.length) return null;
	const next = [...ids];
	[next[index], next[target]] = [next[target], next[index]];
	return { ...layout, [listId]: next };
}

/** Replaces a saved layout and tells the list showing it. */
export function storeLayout(storageKey: string, layout: ReorderableLayout) {
	writeStorage(storageKey, layout);
	window.dispatchEvent(new CustomEvent(LAYOUT_CHANGED_EVENT, { detail: { storageKey, layout } }));
}

/** Moves an item of a saved list one place without dragging; `ids` is the list's default order. Returns the new layout. */
export function stepStoredItem(storageKey: string, listId: string, ids: string[], id: string, step: -1 | 1): ReorderableLayout | null {
	const next = stepItem(resolveLayout({ [listId]: ids }, readStorage<ReorderableLayout>(storageKey, {})), listId, id, step);
	if (next) storeLayout(storageKey, next);
	return next;
}
