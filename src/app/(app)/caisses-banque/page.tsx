import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";

export const instant = false;

// Écran retiré (il doublait les sessions de caisse et le rapprochement bancaire).
export default async function CaissesBanquePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  redirect(ctx.can("cash", "view") ? "/caisses" : "/banque");
}
