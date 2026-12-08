import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { askAssistant, isUnknownReply, type AssistantMessage } from "@/lib/assistant";
import { logQuestion } from "@/lib/assistant-log";

// Limite simple : 20 questions par minute et par utilisateur (mémoire du processus).
const hits = new Map<string, number[]>();
function allowed(userId: string) {
  const now = Date.now();
  const list = (hits.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (list.length >= 20) { hits.set(userId, list); return false; }
  list.push(now);
  hits.set(userId, list);
  return true;
}

export async function POST(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser) return NextResponse.json({ error: "Session expirée, reconnectez-vous." }, { status: 401 });
  if (!allowed(ctx.dbUser.id)) return NextResponse.json({ error: "Trop de questions d'affilée : patientez une minute." }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { messages?: AssistantMessage[]; path?: string; web?: boolean } | null;
  const history = (body?.messages ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-12);
  if (!history.length || history[history.length - 1].role !== "user") {
    return NextResponse.json({ error: "Question vide." }, { status: 400 });
  }
  try {
    const path = String(body?.path ?? "").slice(0, 200);
    const reply = await askAssistant(ctx, history, { path, web: !!body?.web });
    const logId = ctx.companyId ? await logQuestion({ companyId: ctx.companyId, userId: ctx.dbUser.id, question: history[history.length - 1].content.trim(), unknown: isUnknownReply(reply), path }) : null;
    return NextResponse.json({ reply, logId });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Assistant indisponible." }, { status: 502 });
  }
}
