import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../src/system/components/${path}`, import.meta.url), "utf8");

test("the reader asks for a sender picture only when the server says one exists", () => {
	const page = read("messages/message-detail-page.tsx");
	assert.match(page, /hasManagedAvatar=\{message\.direction === "inbound" && !!message\.fromContactHasAvatar\}/);
	assert.match(page, /messageMailbox\.hasAvatar\s*\n\s*\? `\/api\/mailboxes\/\$\{message\.mailboxId\}\/avatar`/);
	assert.match(read("messages/conversation-thread.tsx"), /outbound && mailboxId && mailboxHasAvatar \? `\/api\/mailboxes\/\$\{mailboxId\}\/avatar`/);
});

test("every reply toolbar offers the AI reply only when the assistant is on", () => {
	for (const file of ["message-actions/message-actions.tsx", "message-actions/message-reply-bar.tsx", "messages/thread-message-actions.tsx"]) {
		const source = read(file);
		assert.match(source, /assistantEnabled && \(\s*(<>[\s\S]*?)?<AiReplyDialog/, file);
		assert.match(source, /"reply", text\)/, `${file} opens a normal reply with the text`);
	}
});
