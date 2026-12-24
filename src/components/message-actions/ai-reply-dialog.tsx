"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Field, Spinner, Textarea } from "@/design-system";
import { useLanguage } from "@/components/language-provider";
import { requestAiReply } from "./ai-reply-dialog-utils";

type AiReplyDialogProps = {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	messageId: string;
	/** Opens the normal reply composer with this text above the quoted mail. */
	onUse: (text: string) => Promise<void> | void;
};

/**
 * The reader's "AI reply" window: the user says what the reply should say, the AI writes it,
 * and the user edits it by hand or asks for changes until it is right.
 */
export function AiReplyDialog({ open, onOpenChange, messageId, onUse }: AiReplyDialogProps) {
	const { t } = useLanguage();
	const [notes, setNotes] = useState("");
	const [draft, setDraft] = useState<string | null>(null);
	const [change, setChange] = useState("");
	const [feedback, setFeedback] = useState<string[]>([]);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const abort = useRef<AbortController | null>(null);

	// Closing the window or leaving the message cancels a request that is still running.
	useEffect(() => {
		if (!open) abort.current?.abort();
	}, [open]);
	useEffect(() => () => abort.current?.abort(), []);

	async function run(nextFeedback: string[]) {
		abort.current?.abort();
		const controller = new AbortController();
		abort.current = controller;
		setPending(true);
		setError(null);
		try {
			const text = await requestAiReply({
				messageId,
				notes,
				...(draft !== null && nextFeedback.length ? { draft, feedback: nextFeedback } : {}),
			}, controller.signal);
			setDraft(text);
			setFeedback(nextFeedback);
			setChange("");
		} catch (nextError) {
			if (controller.signal.aborted) return;
			setError(nextError instanceof Error ? nextError.message : t("aiReply.error"));
		} finally {
			if (abort.current === controller) setPending(false);
		}
	}

	function write() {
		if (!notes.trim() || pending) return;
		void run([]);
	}

	function revise() {
		if (!change.trim() || pending) return;
		void run([...feedback, change.trim()]);
	}

	async function use() {
		if (!draft?.trim()) return;
		setPending(true);
		try {
			await onUse(draft);
			onOpenChange(false);
			setNotes("");
			setDraft(null);
			setFeedback([]);
		} catch (nextError) {
			setError(nextError instanceof Error ? nextError.message : t("aiReply.error"));
		} finally {
			setPending(false);
		}
	}

	function startOver() {
		abort.current?.abort();
		setPending(false);
		setDraft(null);
		setChange("");
		setFeedback([]);
		setError(null);
	}

	// Ctrl/Cmd+Enter runs the main action of the field: the notes box writes, the change box revises.
	function onShortcut(event: KeyboardEvent<HTMLTextAreaElement>, field: "notes" | "change") {
		if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
		event.preventDefault();
		if (field === "change") revise();
		else write();
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>{t("aiReply.title")}</DialogTitle>
					<DialogDescription>{t("aiReply.description")}</DialogDescription>
				</DialogHeader>
				<div className="space-y-4">
					{draft === null ? (
						<>
							<Field label={t("aiReply.notesLabel")} htmlFor={`ai-reply-notes-${messageId}`}>
								<Textarea
									id={`ai-reply-notes-${messageId}`}
									rows={5}
									value={notes}
									autoFocus
									disabled={pending}
									placeholder={t("aiReply.notesPlaceholder")}
									onChange={(event) => setNotes(event.target.value)}
									onKeyDown={(event) => onShortcut(event, "notes")}
								/>
							</Field>
							<div className="flex justify-end">
								<Button type="button" onClick={write} disabled={pending || !notes.trim()}>
									{pending ? <><Spinner size="sm" className="mr-2" />{t("aiReply.writing")}</> : t("aiReply.write")}
								</Button>
							</div>
						</>
					) : (
						<>
							<Field label={t("aiReply.draftLabel")} htmlFor={`ai-reply-draft-${messageId}`}>
								<Textarea
									id={`ai-reply-draft-${messageId}`}
									rows={12}
									value={draft}
									disabled={pending}
									onChange={(event) => setDraft(event.target.value)}
								/>
							</Field>
							<Field label={t("aiReply.changeLabel")} htmlFor={`ai-reply-change-${messageId}`}>
								<Textarea
									id={`ai-reply-change-${messageId}`}
									rows={2}
									value={change}
									disabled={pending}
									placeholder={t("aiReply.changePlaceholder")}
									onChange={(event) => setChange(event.target.value)}
									onKeyDown={(event) => onShortcut(event, "change")}
								/>
							</Field>
							<div className="flex flex-wrap items-center justify-end gap-2">
								<Button type="button" variant="ghost" onClick={startOver} disabled={pending}>{t("aiReply.startOver")}</Button>
								<Button type="button" variant="outline" onClick={revise} disabled={pending || !change.trim()}>
									{pending ? <><Spinner size="sm" className="mr-2" />{t("aiReply.writing")}</> : t("aiReply.revise")}
								</Button>
								<Button type="button" onClick={() => void use()} disabled={pending || !draft.trim()}>{t("aiReply.use")}</Button>
							</div>
						</>
					)}
					{error && <Alert tone="danger" role="alert">{error}</Alert>}
				</div>
			</DialogContent>
		</Dialog>
	);
}
