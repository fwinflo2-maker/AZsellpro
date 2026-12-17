// Caisse coffre de l'entreprise : une caisse dédiée (code COFFRE) avec une
// session permanente, jamais clôturée. Elle reçoit les recettes de fin de
// journée des agences, alimente les agences et la banque, encaisse les retraits
// bancaires et paie fournisseurs et dépenses.
//
// Elle est volontairement exclue des caisses « de vente » (encaissements,
// point de vente, ouverture / clôture) : voir `notCoffre`.

import { prisma } from "@/lib/prisma";
import type { SessionContext } from "@/lib/session";

export const COFFRE_CODE = "COFFRE";

/** Filtre Prisma : caisses ordinaires (hors coffre). */
export const notCoffre = { code: { not: COFFRE_CODE } };

/** Comptabilité / trésorerie : les mêmes profils que la vérification des versements. */
export function canUseCoffre(ctx: SessionContext): boolean {
  return !!ctx.companyId && ctx.can("cash", "view") &&
    (ctx.can("accounting", "create") || ctx.can("accounting", "validate") || ctx.can("bank", "create"));
}

export interface Coffre {
  registerId: string;
  sessionId: string;
  agencyId: string;
  agencyName: string;
}

/** Retourne le coffre de l'entreprise ; crée la caisse et sa session à la première utilisation. */
export async function ensureCoffre(companyId: string, userId: string | null | undefined): Promise<Coffre> {
  const find = () => prisma.cashRegister.findFirst({
    where: { code: COFFRE_CODE, agency: { companyId } },
    include: { agency: { select: { id: true, name: true } } },
    orderBy: { id: "asc" },
  });
  let register = await find();
  if (!register) {
    // Hébergé par la première agence de l'entreprise (le siège).
    const home =
      (await prisma.agency.findFirst({ where: { companyId, isActive: true, type: { not: "DEPOT" } }, orderBy: { createdAt: "asc" }, select: { id: true } })) ??
      (await prisma.agency.findFirst({ where: { companyId, isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true } }));
    if (!home) throw new Error("Créez d'abord une agence : la caisse coffre y sera rattachée.");
    await prisma.cashRegister.createMany({
      data: [{ agencyId: home.id, code: COFFRE_CODE, name: "Caisse coffre" }],
      skipDuplicates: true,
    });
    register = await find();
    if (!register) throw new Error("La caisse coffre n'a pas pu être créée.");
  }

  let session = await prisma.cashSession.findFirst({
    where: { registerId: register.id, status: "OPEN" },
    orderBy: { openedAt: "asc" },
    select: { id: true },
  });
  if (!session) {
    if (!userId) throw new Error("Session utilisateur requise pour ouvrir la caisse coffre.");
    session = await prisma.cashSession.create({
      data: { registerId: register.id, openedById: userId, openingAmount: 0, status: "OPEN" },
      select: { id: true },
    });
  }
  return { registerId: register.id, sessionId: session.id, agencyId: register.agency.id, agencyName: register.agency.name };
}
