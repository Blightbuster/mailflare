import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { requireSessionUser } from "@/lib/api/auth";
import { getEnv } from "@/lib/cloudflare";
import { listAccessibleMailboxes } from "@/lib/mailboxes/access";
import { getMailboxCatchAllHostnames } from "@/lib/mailboxes/domain-addresses";

/** GET: the user's mailboxes that receive a domain's catch-all, with those domains. They may send as any free address there. */
export async function GET(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	const db = getDb(env);
	const mailboxes = await Promise.all((await listAccessibleMailboxes(db, auth.user)).map(async ({ id }) => ({
		id,
		catchAllDomains: await getMailboxCatchAllHostnames(db, id),
	})));
	return NextResponse.json({ mailboxes: mailboxes.filter((mailbox) => mailbox.catchAllDomains.length) });
}
