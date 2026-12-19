"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { SETUP_KEY, isSetupPending } from "@/lib/company-setup";
import { setSetting } from "@/lib/settings";
import { CENTIMES_KEY } from "@/lib/centimes";
import { CENTIMES_DEFAULT_RATE } from "@/lib/vat-congo";
import { isHexColor, PDF_TEMPLATE_KEY, PDF_TEMPLATES } from "@/lib/pdf/pdf-templates";
import { ONBOARDING_SECTORS } from "@/lib/onboarding-sectors";

export interface CompanySetupInput {
  name: string; legalForm: string; taxId: string; rccm: string; shareCapital: string; address: string; phone: string; email: string; agencyName: string;
  /** Assistant de première connexion (facultatifs). */
  sector?: string;
  logoUrl?: string;
  templateId?: string;
  brandColor?: string;
  documentFooter?: string;
  centimes?: boolean;
}

const MAX_IMAGE_CHARS = 1_400_000;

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
  const logoUrl = input.logoUrl?.trim() || null;
  if (logoUrl && (!/^data:image\/(png|jpeg|webp);base64,/.test(logoUrl) || logoUrl.length > MAX_IMAGE_CHARS)) {
    return { ok: false, error: "Logo invalide ou trop lourd (PNG, JPEG ou WebP, 1 Mo maximum)." };
  }
  const template = PDF_TEMPLATES.find((t) => t.id === input.templateId) ?? null;
  const brandColor = isHexColor(input.brandColor) ? input.brandColor : null;
  const sector = ONBOARDING_SECTORS.find((s) => s.id === input.sector) ?? null;
  const footer = (input.documentFooter ?? "").trim().slice(0, 600);

  await prisma.$transaction(async (tx) => {
    await tx.company.update({
      where: { id: companyId },
      data: {
        name, legalForm: opt(input.legalForm), taxId: opt(input.taxId), rccm: opt(input.rccm), shareCapital,
        address: opt(input.address), phone: opt(input.phone), email: opt(input.email),
        ...(logoUrl ? { logoUrl } : {}),
      },
    });
    if (!hasAgency) {
      const code = agencyName.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 4) || "SITE";
      const agency = await tx.agency.create({ data: { companyId, name: agencyName, code, type: "AGENCE" } });
      await tx.cashRegister.create({ data: { agencyId: agency.id, code: "CA-01", name: `Caisse ${code}` } });
    }
    const settingCtx = { companyId, dbUser: ctx.dbUser ? { id: ctx.dbUser.id } : null };
    if (template) await setSetting(settingCtx, PDF_TEMPLATE_KEY, { id: template.id, ...(brandColor ? { color: brandColor } : {}) }, {}, tx);
    if (footer) await setSetting(settingCtx, "document.footer", footer, {}, tx);
    if (input.centimes) await setSetting(settingCtx, CENTIMES_KEY, CENTIMES_DEFAULT_RATE, {}, tx);
    if (sector) {
      await setSetting(settingCtx, "company.sector", sector.id, {}, tx);
      const existing = new Set((await tx.itemCategory.findMany({ where: { companyId }, select: { name: true } })).map((c) => c.name.toLowerCase()));
      const missing = sector.categories.filter((c) => !existing.has(c.toLowerCase()));
      if (missing.length) await tx.itemCategory.createMany({ data: missing.map((n) => ({ companyId, name: n })) });
    }
    await tx.companySetting.deleteMany({ where: { companyId, key: SETUP_KEY } });
    await logAudit({ companyId, userId: ctx.dbUser?.id ?? null, action: "update", entity: "company", entityId: companyId, detail: `Informations de l'entreprise « ${name} » complétées à la première connexion${template ? ` · modèle de documents « ${template.name} »` : ""}${sector ? ` · secteur ${sector.label}` : ""}` }, tx);
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
