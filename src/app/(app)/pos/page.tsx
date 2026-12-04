import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";

export const instant = false;

// Le point de vente canonique est /caisses/point-de-vente (ticket en attente,
// remise, session de caisse). /pos redirige pour éviter deux interfaces POS.
export default async function PosPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("pos", "view")) redirect("/espace");
  redirect("/caisses/point-de-vente");
}
