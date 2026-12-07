import { and, desc, eq, lte, notInArray } from "drizzle-orm";
import { generateText } from "ai";
import { getDb } from "@/db";
import { mailboxAgentSettings, messages } from "@/db/schema";
import { draftsVisibleTo, isOthersDraft } from "@/lib/email/draft-access";
import { htmlToReadableText } from "@/lib/email/reply-content-utils";
import { getMailboxAccessLevel } from "@/lib/mailboxes/access";
import { recordAiUsage } from "@/lib/ai/usage";
import type { SessionUser } from "@/lib/auth/types";
import { formatAgentDraftBody } from "./draft-format";
import { getAgentModel } from "./model";
import { getAgentEnabled } from "./provider";
import { buildReplyWriterMessages, formatReplyWriterThread, REPLY_WRITER_LIMITS, replyWriterSystemPrompt, type ReplyWriterRequest } from "./reply-writer-utils";

export class ReplyWriterError extends Error {
	constructor(message: string, readonly status: number) {
		super(message);
	}
}

/** Writes (or revises) a reply to one message from the user's notes. Nothing is stored except AI usage. */
export async function writeReplyWithAi(env: CloudflareEnv, user: SessionUser, messageId: string, request: ReplyWriterRequest, signal?: AbortSignal) {
	const db = getDb(env);
	const [source] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
	if (!source?.mailboxId || isOthersDraft(source, user.id)) throw new ReplyWriterError("Message not found", 404);
	const mailboxId = source.mailboxId;
	const access = await getMailboxAccessLevel(db, user, mailboxId);
	if (!access?.canRead) throw new ReplyWriterError("Message not found", 404);
	if (!await getAgentEnabled(env)) throw new ReplyWriterError("Assistant is disabled", 403);
	const [settings] = await db.select().from(mailboxAgentSettings).where(eq(mailboxAgentSettings.mailboxId, mailboxId)).limit(1);
	const selection = await getAgentModel(env, settings?.modelId);
	if (!selection) throw new ReplyWriterError("AI provider is not configured", 400);

	// The conversation up to the message being answered, oldest first.
	const rows = source.threadId
		? await db.select().from(messages).where(and(
			eq(messages.mailboxId, mailboxId),
			eq(messages.threadId, source.threadId),
			lte(messages.createdAt, source.createdAt),
			notInArray(messages.status, ["spam", "trash", "draft"]),
			draftsVisibleTo(user.id),
		)).orderBy(desc(messages.createdAt)).limit(REPLY_WRITER_LIMITS.threadMessages)
		: [];
	if (!rows.some((row) => row.id === source.id)) rows.unshift(source);
	const thread = formatReplyWriterThread(rows.reverse().map((row) => ({
		direction: row.direction,
		from: row.fromAddr,
		createdAt: row.createdAt,
		body: row.textBody || htmlToReadableText(row.htmlBody) || "",
	})));

	const generated = await generateText({
		model: selection.model,
		system: replyWriterSystemPrompt({
			senderName: access.mailbox.displayName || user.name || "",
			preferences: settings?.instructions ?? "",
			hasSignature: !!access.mailbox.signature?.trim(),
		}),
		messages: buildReplyWriterMessages(thread, request),
		maxOutputTokens: REPLY_WRITER_LIMITS.maxOutputTokens,
		abortSignal: signal,
		onStepFinish: async ({ usage }) => { await recordAiUsage({ env, details: selection, usage, source: "reply_writer" }); },
	});
	const text = formatAgentDraftBody(generated.text).text;
	if (!text) throw new ReplyWriterError("The AI returned an empty reply. Try again.", 502);
	return { text, model: selection.modelId };
}
