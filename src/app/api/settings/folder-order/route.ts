import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { getFolderOrders, saveFolderOrder } from "@/lib/folders/order";
import { readJsonObject } from "@/lib/http/request";
import { folderOrderSchema } from "@/lib/validators";

export async function GET(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	return NextResponse.json({ orders: await getFolderOrders(env, auth.user.id) }, { headers: { "Cache-Control": "no-store" } });
}

/** Saves the order of one level. It is only this user's view, so the ids need no access check. */
export async function PUT(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const parsed = folderOrderSchema.safeParse(await readJsonObject(request));
	if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	if (!(await saveFolderOrder(env, auth.user.id, parsed.data.parentId, parsed.data.ids))) {
		return NextResponse.json({ error: "Apply pending database migrations first", code: "MIGRATION_REQUIRED" }, { status: 409 });
	}
	return NextResponse.json({ ok: true });
}
