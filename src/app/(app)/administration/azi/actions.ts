"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { resolveQuestion } from "@/lib/assistant-log";

export async function resolveQuestionAction(formData: FormData): Promise<void> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId || !ctx.can("administration", "view")) return;
  const question = String(formData.get("question") ?? "").slice(0, 1000);
  if (!question) return;
  await resolveQuestion(ctx.companyId, question, formData.get("resolved") === "1");
  revalidatePath("/administration/azi");
}
