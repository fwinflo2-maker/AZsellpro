import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { setFeedback } from "@/lib/assistant-log";

export async function POST(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) return NextResponse.json({ error: "Session expirée." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { id?: string; value?: number } | null;
  if (!body?.id || (body.value !== 1 && body.value !== -1)) return NextResponse.json({ error: "Avis invalide." }, { status: 400 });
  const ok = await setFeedback(ctx.companyId, ctx.dbUser.id, String(body.id).slice(0, 64), body.value);
  return NextResponse.json({ ok });
}
