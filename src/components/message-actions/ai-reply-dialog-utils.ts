import { authFetch } from "@/lib/auth/client";

export type AiReplyRequest = { messageId: string; notes: string; draft?: string; feedback?: string[] };

/** Asks the server to write or revise a reply; throws with the server's message on failure. */
export async function requestAiReply(input: AiReplyRequest, signal?: AbortSignal): Promise<string> {
	const response = await authFetch("/api/agent/reply-writer", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
		signal,
	});
	const data = await response.json().catch(() => ({})) as { text?: string; error?: string };
	if (!response.ok || !data.text) throw new Error(data.error || "The AI could not write the reply.");
	return data.text;
}
