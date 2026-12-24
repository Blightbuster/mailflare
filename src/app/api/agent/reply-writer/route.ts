import { z } from "zod";
import { getEnv } from "@/lib/cloudflare";
import { getCurrentUser } from "@/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { readJsonBody } from "@/lib/http/request";
import { allowAgentRequest } from "@/lib/agent/rate-limit";
import { agentProviderErrorMessage } from "@/lib/agent/errors";
import { ReplyWriterError, writeReplyWithAi } from "@/lib/agent/reply-writer";
import { REPLY_WRITER_LIMITS } from "@/lib/agent/reply-writer-utils";

const schema = z.object({
	messageId: z.string().min(1).max(100),
	notes: z.string().trim().min(1).max(REPLY_WRITER_LIMITS.notes),
	draft: z.string().max(REPLY_WRITER_LIMITS.draft).optional(),
	feedback: z.array(z.string().trim().min(1).max(REPLY_WRITER_LIMITS.feedbackItem)).max(REPLY_WRITER_LIMITS.feedbackCount).optional(),
});

/** POST: write or revise a reply to one message from the user's notes. Returns `{ text }`; nothing is saved. */
export async function POST(request: Request) {
	const env = getEnv();
	const user = await getCurrentUser(env, request);
	if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
	if (!hasValidSessionMutationOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });
	if (!await allowAgentRequest(env, `reply-writer:${user.id}`)) return Response.json({ error: "Rate limit exceeded" }, { status: 429 });
	const parsed = schema.safeParse(await readJsonBody(request, 80_000).catch(() => null));
	if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
	try {
		const { messageId, ...input } = parsed.data;
		return Response.json(await writeReplyWithAi(env, user, messageId, input, request.signal), { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		if (error instanceof ReplyWriterError) return Response.json({ error: error.message }, { status: error.status });
		return Response.json({ error: agentProviderErrorMessage(error) }, { status: 502 });
	}
}
