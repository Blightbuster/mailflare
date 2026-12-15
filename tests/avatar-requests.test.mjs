import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the reader asks for a sender picture only when the server says one exists", () => {
	const page = read("src/app/(dashboard)/inbox/[messageId]/page.tsx");
	assert.match(page, /hasManagedAvatar=\{message\.direction === "inbound" && !!message\.fromContactHasAvatar\}/);
	assert.match(page, /messageMailbox\.hasAvatar\s*\n\s*\? `\/api\/mailboxes\/\$\{message\.mailboxId\}\/avatar`/);
	const loader = read("src/lib/email/inbound.ts");
	assert.match(loader, /hasSenderAvatar\(env, message\.userId, message\.fromAddr\)/);
	assert.match(loader, /fromContactHasAvatar \}/);
});

test("conversation cards ask for the mailbox picture only when it has one", () => {
	const card = read("src/components/messages/conversation-thread.tsx");
	assert.match(card, /outbound && mailboxId && mailboxHasAvatar \? `\/api\/mailboxes\/\$\{mailboxId\}\/avatar`/);
});
