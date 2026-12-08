import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { chatUnread } from "@/lib/chat";

export async function GET() {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) return NextResponse.json({ messages: 0, invites: 0 });
  return NextResponse.json(await chatUnread(ctx.companyId, ctx.dbUser.id));
}
