"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { markAllRead } from "@/lib/notifications";

export async function markAllReadAction() {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) return;
  await markAllRead(ctx.companyId, ctx.dbUser.id, ctx.dbUser.roleId, ctx.agencyIds);
  revalidatePath("/notifications");
}
