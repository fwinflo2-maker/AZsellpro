"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { setSetting, deleteSetting } from "@/lib/settings";
import { isHexColor, PDF_TEMPLATE_KEY, PDF_TEMPLATES } from "@/lib/pdf/pdf-templates";

const MAX_IMAGE_CHARS = 1_400_000; // ≈ 1 Mo d'image une fois décodée

function validImage(v: string | null): string | null {
  if (!v) return null;
  if (!/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(v) && !/^https:\/\//.test(v)) {
    throw new Error("Image invalide : importez un fichier PNG, JPEG ou WebP.");
  }
  if (v.length > MAX_IMAGE_CHARS) throw new Error("Image trop lourde (1 Mo maximum après compression).");
  return v;
}

/** Logo, papier à en-tête et textes imprimés sur tous les documents générés. */
export async function saveBrandingAction(input: {
  logoUrl: string | null;
  headerImageUrl: string | null;
  documentHeader: string;
  documentFooter: string;
}): Promise<{ ok: boolean; error?: string; message?: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session requise." };
  if (ctx.profile.scope === "agency" || !ctx.can("administration", "edit")) {
    return { ok: false, error: "Réservé à l'administrateur de l'entreprise." };
  }
  let logoUrl: string | null, headerImageUrl: string | null;
  try {
    logoUrl = validImage(input.logoUrl?.trim() || null);
    headerImageUrl = validImage(input.headerImageUrl?.trim() || null);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Image invalide." };
  }

  await prisma.company.update({ where: { id: ctx.companyId }, data: { logoUrl } });
  const settingCtx = { companyId: ctx.companyId, dbUser: ctx.dbUser };
  const pairs: [string, string | null][] = [
    ["document.header_image", headerImageUrl],
    ["document.header", input.documentHeader.trim() || null],
    ["document.footer", input.documentFooter.trim() || null],
  ];
  for (const [key, val] of pairs) {
    if (val) await setSetting(settingCtx, key, val);
    else await deleteSetting(settingCtx, key);
  }
  await logAudit({
    companyId: ctx.companyId, userId: ctx.dbUser?.id, action: "update", entity: "company", entityId: ctx.companyId,
    detail: `Identité visuelle des documents modifiée (logo ${logoUrl ? "défini" : "retiré"}, en-tête ${headerImageUrl ? "image" : "texte"})`,
  });
  revalidatePath("/", "layout");
  return { ok: true, message: "Logo et en-tête enregistrés : ils apparaissent sur toutes les factures, devis, bons et PDF." };
}

/** Modèle des documents commerciaux (catalogue `lib/pdf/pdf-templates.ts`) et couleur de marque. */
export async function savePdfTemplateAction(input: { id: string; color: string | null }): Promise<{ ok: boolean; error?: string; message?: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session requise." };
  if (ctx.profile.scope === "agency" || !ctx.can("administration", "edit")) {
    return { ok: false, error: "Réservé à l'administrateur de l'entreprise." };
  }
  const tpl = PDF_TEMPLATES.find((t) => t.id === input.id);
  if (!tpl) return { ok: false, error: "Modèle inconnu." };
  const color = isHexColor(input.color) ? input.color : null;
  await setSetting({ companyId: ctx.companyId, dbUser: ctx.dbUser }, PDF_TEMPLATE_KEY, { id: tpl.id, ...(color ? { color } : {}) });
  revalidatePath("/", "layout");
  return { ok: true, message: `Modèle « ${tpl.name} » appliqué à toutes les factures, devis, avoirs et bons.` };
}
