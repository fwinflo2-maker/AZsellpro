"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { classicTiles, saveHomeLayout } from "@/lib/classic-home";

/** Enregistre (ou réinitialise avec null) la disposition de l'accueil de l'utilisateur. */
export async function saveHomeLayoutAction(layout: { order: string[]; hidden: string[] } | null) {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) return { ok: false, error: "Session expirée, reconnectez-vous." };
  let clean = null;
  if (layout) {
    // Seuls les identifiants de tuiles connus du profil sont conservés.
    const { ops, fin } = classicTiles(ctx);
    const known = new Set([...ops, ...fin].map((t) => t.id));
    clean = {
      order: layout.order.filter((id) => known.has(id)),
      hidden: layout.hidden.filter((id) => known.has(id)),
    };
  }
  await saveHomeLayout(ctx.companyId, ctx.dbUser.id, clean);
  revalidatePath("/espace");
  return { ok: true };
}
