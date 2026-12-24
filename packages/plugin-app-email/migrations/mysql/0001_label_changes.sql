-- A label puts a conversation in a JMAP folder and can take it out of the Inbox without touching its messages, so mail
-- apps and open tabs would never hear of it. Log every message of the conversation as updated.
CREATE TRIGGER conversation_labels_jmap_ai AFTER INSERT ON conversation_labels FOR EACH ROW
BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (NEW.mailbox_id, 1) ON DUPLICATE KEY UPDATE revision = revision + 1;
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, `change`)
	SELECT mailbox_id, 'email', id, coalesce(thread_id, id), 'updated' FROM messages WHERE mailbox_id = NEW.mailbox_id AND thread_id = NEW.thread_key
	UNION SELECT mailbox_id, 'email', id, coalesce(thread_id, id), 'updated' FROM messages WHERE mailbox_id = NEW.mailbox_id AND id = NEW.thread_key;
END;
--> statement-breakpoint
CREATE TRIGGER conversation_labels_jmap_ad AFTER DELETE ON conversation_labels FOR EACH ROW
BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (OLD.mailbox_id, 1) ON DUPLICATE KEY UPDATE revision = revision + 1;
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, `change`)
	SELECT mailbox_id, 'email', id, coalesce(thread_id, id), 'updated' FROM messages WHERE mailbox_id = OLD.mailbox_id AND thread_id = OLD.thread_key
	UNION SELECT mailbox_id, 'email', id, coalesce(thread_id, id), 'updated' FROM messages WHERE mailbox_id = OLD.mailbox_id AND id = OLD.thread_key;
END;
