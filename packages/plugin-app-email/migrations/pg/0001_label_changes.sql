-- A label puts a conversation in a JMAP folder and can take it out of the Inbox without touching its messages, so mail
-- apps and open tabs would never hear of it. Log every message of the conversation as updated.
CREATE OR REPLACE FUNCTION mailflare_labels_changed() RETURNS trigger AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		PERFORM mailflare_bump_revision(NEW.mailbox_id);
		INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
		SELECT mailbox_id, 'email', id, coalesce(thread_id, id), 'updated' FROM messages WHERE mailbox_id = NEW.mailbox_id AND thread_id = NEW.thread_key
		UNION SELECT mailbox_id, 'email', id, coalesce(thread_id, id), 'updated' FROM messages WHERE mailbox_id = NEW.mailbox_id AND id = NEW.thread_key;
	ELSE
		PERFORM mailflare_bump_revision(OLD.mailbox_id);
		INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
		SELECT mailbox_id, 'email', id, coalesce(thread_id, id), 'updated' FROM messages WHERE mailbox_id = OLD.mailbox_id AND thread_id = OLD.thread_key
		UNION SELECT mailbox_id, 'email', id, coalesce(thread_id, id), 'updated' FROM messages WHERE mailbox_id = OLD.mailbox_id AND id = OLD.thread_key;
	END IF;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER conversation_labels_jmap_changed AFTER INSERT OR DELETE ON conversation_labels
FOR EACH ROW EXECUTE FUNCTION mailflare_labels_changed();
