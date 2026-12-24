"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

/** Nouvelle caisse d'une agence, code CA-nn suivant. */
export async function createRegisterAction(input: { agencyId: string; name: string }): Promise<{ ok: boolean; error?: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée." };
  if (!(ctx.can("cash", "edit") || ctx.can("administration", "edit"))) return { ok: false, error: "Permission refusée." };
  const name = input.name.trim().slice(0, 80);
  if (!name) return { ok: false, error: "Le nom de la caisse est obligatoire." };
  const agency = await prisma.agency.findFirst({ where: { id: input.agencyId, companyId: ctx.companyId }, select: { id: true } });
  if (!agency || !scopeAgencyIds(ctx).includes(agency.id)) return { ok: false, error: "Agence hors de votre périmètre." };

  const codes = new Set((await prisma.cashRegister.findMany({ where: { agencyId: agency.id }, select: { code: true } })).map((r) => r.code));
  let n = 1;
  while (codes.has(`CA-${String(n).padStart(2, "0")}`)) n++;
  try {
    const register = await prisma.cashRegister.create({ data: { agencyId: agency.id, code: `CA-${String(n).padStart(2, "0")}`, name } });
    await logAudit({ companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, agencyId: agency.id, action: "create", entity: "cash_register", entityId: register.id, detail: `Caisse « ${name} » créée` });
  } catch {
    return { ok: false, error: "La caisse n'a pas pu être créée, recommencez." };
  }
  revalidatePath("/administration/parametrage");
  revalidatePath("/caisses", "layout");
  return { ok: true };
}
