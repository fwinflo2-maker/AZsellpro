import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { pendingCountForUser } from "@/lib/approvals";

/** Badge « validations en attente » — PROMPT B. */
export async function GET() {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) {
    return NextResponse.json({ count: 0 });
  }
  const count = await pendingCountForUser(ctx);
  return NextResponse.json({ count });
}
