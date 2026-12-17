// Centimes additionnels à la TVA : réglage par entreprise (clé « tax.centimes »,
// taux en % du montant de la TVA ; 0 ou absent = non appliqués).

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const CENTIMES_KEY = "tax.centimes";

export async function getCentimesRate(
  companyId: string,
  db: Pick<Prisma.TransactionClient, "companySetting"> = prisma,
): Promise<number> {
  const row = await db.companySetting.findFirst({ where: { companyId, key: CENTIMES_KEY }, select: { value: true } });
  const rate = Number(row?.value ?? 0);
  return rate > 0 && rate <= 100 ? rate : 0;
}
