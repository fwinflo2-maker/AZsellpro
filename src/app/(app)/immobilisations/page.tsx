import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listAssets } from "@/lib/immobilisations";
import { prisma } from "@/lib/prisma";
import { dateFr } from "@/lib/format";
import { ImmobilisationsClient } from "./immobilisations-client";

export const instant = false;

export default async function ImmobilisationsPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("immobilisations", "view") && !ctx.can("accounting", "view")) redirect("/espace");

  const agencyIds = scopeAgencyIds(ctx);
  const [assets, agencies] = await Promise.all([
    listAssets(ctx.companyId!, agencyIds),
    prisma.agency.findMany({
      where: { id: { in: ctx.agencyIds }, isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }),
  ]);

  const totalCost = assets.reduce((s, a) => s + a.acquisitionCost, 0);
  const totalNet = assets.reduce((s, a) => s + a.netValue, 0);

  return (
    <ImmobilisationsClient
      assets={assets.map((a) => ({
        ...a,
        acquisitionDate: dateFr(a.acquisitionDate),
      }))}
      totalCost={Math.round(totalCost * 100) / 100}
      totalNet={Math.round(totalNet * 100) / 100}
      agencies={agencies}
      canCreate={ctx.can("immobilisations", "create") || ctx.can("accounting", "create")}
      canEdit={ctx.can("immobilisations", "edit") || ctx.can("accounting", "edit")}
    />
  );
}
