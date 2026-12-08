"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { saveSmtConfig, SMT_THRESHOLDS, type SmtActivity } from "@/lib/smt";

export async function saveSmtConfigAction(form: FormData) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId || !ctx.can("accounting", "edit")) redirect("/comptabilite/smt?err=droits");
  const system = form.get("system") === "smt" ? "smt" : "normal";
  const raw = String(form.get("activity") ?? "negoce");
  const activity = (raw in SMT_THRESHOLDS ? raw : "negoce") as SmtActivity;
  await saveSmtConfig(ctx.companyId!, { system, activity }, ctx.dbUser?.id ?? null);
  revalidatePath("/comptabilite/smt");
  redirect("/comptabilite/smt?ok=1");
}
