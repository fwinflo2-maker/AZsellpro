import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { unreadCount } from "@/lib/notifications";

export async function GET() {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) {
    return NextResponse.json({ count: 0 });
  }
  const count = await unreadCount(ctx.companyId, ctx.dbUser.id, ctx.dbUser.roleId, ctx.agencyIds);
  return NextResponse.json({ count });
}
