"use client";

import { useState } from "react";
import { useAssistantAvailability } from "@mailflare/plugin-sdk/host/app/(dashboard)/use-assistant-availability";
import { Forward, Reply, ReplyAll, Sparkles } from "@mailflare/plugin-sdk/host/components/icons";
import { useLanguage } from "@mailflare/plugin-sdk/host/components/language-provider";
import { AiReplyDialog } from "@mailflare/plugin-sdk/host/components/message-actions/ai-reply-dialog";
import { Button } from "@mailflare/plugin-sdk/host/design-system";
import type { ReplyActionsInput } from "@mailflare/plugin-sdk/host/components/message-actions/types";
import { useReplyActions } from "./use-reply-actions";

/** Reply, reply all and forward, pinned under the reader and lined up with the message body. */
export function MessageReplyBar({ messageId, ...props }: ReplyActionsInput & { messageId: string }) {
	const { t } = useLanguage();
	const { handleReply, handleForward, canReplyAll, canForward, pending, error } = useReplyActions(props);
	const [aiReplyOpen, setAiReplyOpen] = useState(false);
	const assistantEnabled = useAssistantAvailability();
	const actions = [
		{ label: t("message.reply"), Icon: Reply, run: () => handleReply("reply"), show: true },
		{ label: t("message.replyAll"), Icon: ReplyAll, run: () => handleReply("replyAll"), show: canReplyAll },
		{ label: t("message.forward"), Icon: Forward, run: handleForward, show: canForward },
	];

	return (
		<div className="flex shrink-0 flex-wrap items-center gap-2 bg-surface px-4 py-3 sm:pl-[var(--reader-indent,30px)]">
			{actions.filter((action) => action.show).map(({ label, Icon, run }) => (
				<Button key={label} type="button" variant="outline" size="default" disabled={pending} onClick={() => void run()}>
					<Icon size={18} />
					{label}
				</Button>
			))}
			{assistantEnabled && (
				<>
					<Button type="button" variant="outline" size="default" disabled={pending} onClick={() => setAiReplyOpen(true)}>
						<Sparkles size={18} />
						{t("aiReply.button")}
					</Button>
					<AiReplyDialog key={messageId} messageId={messageId} open={aiReplyOpen} onOpenChange={setAiReplyOpen} onUse={(text) => handleReply("reply", text)} />
				</>
			)}
			{error && <span role="alert" className="text-xs text-danger">{error}</span>}
		</div>
	);
}
