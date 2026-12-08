"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { certifyDocument, saveSfecConfig, type SfecEnv } from "@/lib/sfec";

type Result = { ok: boolean; error?: string; message?: string };

export async function saveSfecConfigAction(input: { enabled: boolean; env: SfecEnv; apiKey?: string; autoCertify: boolean }): Promise<Result> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée." };
  if (ctx.profile.scope === "agency" || !ctx.can("administration", "edit")) return { ok: false, error: "Réservé à l'administration de la société." };
  try {
    await saveSfecConfig(ctx.companyId, input, ctx.dbUser?.id ?? null);
    revalidatePath("/facturation-certifiee");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function certifyDocumentAction(documentId: string): Promise<Result> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée." };
  if (!(ctx.can("sales", "validate") || ctx.can("sales", "create") || ctx.can("sales", "edit"))) return { ok: false, error: "Permission refusée." };
  try {
    const r = await certifyDocument(ctx.companyId, documentId, ctx.dbUser?.id ?? null);
    revalidatePath("/facturation-certifiee");
    return r.status === "certified" ? { ok: true, message: `Certifié — code ${r.shortSignature}` } : { ok: false, error: r.error ?? "Échec." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
