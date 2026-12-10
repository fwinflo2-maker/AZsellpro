"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { SETUP_KEY, isSetupPending } from "@/lib/company-setup";

export interface CompanySetupInput {
  name: string; legalForm: string; taxId: string; rccm: string; shareCapital: string; address: string; phone: string; email: string; agencyName: string;
}

export async function completeCompanySetupAction(input: CompanySetupInput): Promise<{ ok: boolean; error?: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée, reconnectez-vous." };
  if (!ctx.can("administration", "edit")) return { ok: false, error: "Réservé à l'administrateur de l'entreprise." };
  const companyId = ctx.companyId;
  if (!(await isSetupPending(companyId))) return { ok: false, error: "L'entreprise est déjà configurée." };
  const name = input.name.trim();
  const agencyName = input.agencyName.trim();
  if (!name) return { ok: false, error: "La raison sociale est obligatoire." };
  const hasAgency = (await prisma.agency.count({ where: { companyId } })) > 0;
  if (!hasAgency && !agencyName) return { ok: false, error: "Indiquez le nom de votre première agence ou boutique." };
  const opt = (v: string) => v.trim() || null;
  const capitalText = (input.shareCapital ?? "").replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  const shareCapital = capitalText ? Number(capitalText) : null;
  if (shareCapital != null && (!Number.isFinite(shareCapital) || shareCapital < 0)) return { ok: false, error: "Le capital social doit être un montant positif." };

  await prisma.$transaction(async (tx) => {
    await tx.company.update({
      where: { id: companyId },
      data: {
        name, legalForm: opt(input.legalForm), taxId: opt(input.taxId), rccm: opt(input.rccm), shareCapital,
        address: opt(input.address), phone: opt(input.phone), email: opt(input.email),
      },
    });
    if (!hasAgency) {
      const code = agencyName.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 4) || "SITE";
      const agency = await tx.agency.create({ data: { companyId, name: agencyName, code, type: "AGENCE" } });
      await tx.cashRegister.create({ data: { agencyId: agency.id, code: "CA-01", name: `Caisse ${code}` } });
    }
    await tx.companySetting.deleteMany({ where: { companyId, key: SETUP_KEY } });
    await logAudit({ companyId, userId: ctx.dbUser?.id ?? null, action: "update", entity: "company", entityId: companyId, detail: `Informations de l'entreprise « ${name} » complétées à la première connexion` }, tx);
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
