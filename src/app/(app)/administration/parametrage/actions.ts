"use server";

import { DEFAULT_ACCOUNT_KEYS } from "@/lib/settings";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { setSetting, deleteSetting } from "@/lib/settings";
import { applySyscohadaPlan } from "@/lib/ohada-migration";
import { runBackup, testRestore } from "@/lib/backups";
import { parseCsv, parseImportFile, runImport, type ImportFormat, type ImportKind } from "@/lib/imports";
import { closeFiscalYear, reopenFiscalYear } from "@/lib/compta";

interface ParamResult { ok: boolean; error?: string; message?: string }

async function requireParam(action: "view" | "edit" | "delete" | "close" | "reopen") {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ctx: null as null, error: "Session requise." };
  // Le paramétrage entreprise est national : réservé au périmètre entreprise.
  if (ctx.profile.scope === "agency") {
    return { ctx: null as null, error: "Le paramétrage est réservé au coordinateur de l'entreprise." };
  }
  // Paramétrage = module administration ; actions sensibles bornées aux droits.
  const permAction = action === "view" ? "view" : action === "close" ? "close" : action === "reopen" ? "reopen" : action;
  if (!ctx.can("administration", permAction as never)) {
    return { ctx: null as null, error: "Droit insuffisant sur le module Administration." };
  }
  return { ctx, error: null as string | null };
}

function revalidateParam() {
  revalidatePath("/administration/parametrage");
  revalidatePath("/administration");
  revalidatePath("/dashboard");
  revalidatePath("/ventes");
  revalidatePath("/achats");
}

// ─── Société ────────────────────────────────────────────────────────────────

export async function saveCompanyAction(input: {
  name: string; legalForm?: string; taxId?: string; rccm?: string;
  shareCapital?: number | null; address?: string; phone?: string; email?: string;
  country?: string; currency?: string; logoUrl?: string;
  documentHeader?: string; documentFooter?: string; quoteLabel?: string;
}): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Raison sociale requise." };
  const before = await prisma.company.findUnique({ where: { id: ctx.companyId! } });
  const data = {
    name,
    legalForm: input.legalForm?.trim() || null,
    taxId: input.taxId?.trim() || null,
    rccm: input.rccm?.trim() || null,
    shareCapital: input.shareCapital ?? null,
    address: input.address?.trim() || null,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    country: input.country?.trim() || "CG",
    currency: input.currency?.trim() || "XAF",
    logoUrl: input.logoUrl?.trim() || null,
  };
  await prisma.company.update({ where: { id: ctx.companyId! }, data });

  // En-tête, pied de page & intitulé devis/proforma par défaut de l'entreprise
  const docPairs: [string, string | undefined][] = [
    ["document.header", input.documentHeader],
    ["document.footer", input.documentFooter],
    ["document.quote_label", input.quoteLabel],
  ];
  const settingCtx = { companyId: ctx.companyId!, dbUser: ctx.dbUser };
  for (const [key, raw] of docPairs) {
    if (raw === undefined) continue;
    const val = raw.trim();
    if (val) {
      await setSetting(settingCtx, key, val);
    } else {
      await deleteSetting(settingCtx, key);
    }
  }

  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "company", entityId: ctx.companyId!,
    detail: `Fiche société, logo et en-tête modifiés (avant : ${before?.name})`,
  });
  revalidateParam();
  return { ok: true, message: "Société, logo et en-tête enregistrés." };
}

// ─── Exercices comptables ───────────────────────────────────────────────────

export async function saveFiscalYearAction(input: {
  id?: string; label: string; startDate: string; endDate: string;
}): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  const start = new Date(input.startDate), end = new Date(input.endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return { ok: false, error: "Dates invalides." };
  if (end <= start) return { ok: false, error: "La fin doit être postérieure au début." };
  const overlap = await prisma.fiscalYear.findFirst({
    where: {
      companyId: ctx.companyId!,
      ...(input.id ? { id: { not: input.id } } : {}),
      OR: [{ startDate: { lt: end }, endDate: { gt: start } }],
    },
  });
  if (overlap) return { ok: false, error: `Chevauchement avec l'exercice « ${overlap.label} ».` };

  if (input.id) {
    const fy = await prisma.fiscalYear.findFirst({ where: { id: input.id, companyId: ctx.companyId! } });
    if (!fy) return { ok: false, error: "Exercice introuvable." };
    await prisma.fiscalYear.update({ where: { id: fy.id }, data: { label: input.label.trim() || fy.label, startDate: start, endDate: end } });
    await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "fiscal_year", entityId: fy.id, detail: `Exercice ${fy.label} modifié` });
  } else {
    const created = await prisma.fiscalYear.create({
      data: { companyId: ctx.companyId!, label: input.label.trim() || `${start.getFullYear()}`, startDate: start, endDate: end },
    });
    await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "create", entity: "fiscal_year", entityId: created.id, detail: `Exercice ${created.label} ouvert (${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)})` });
  }
  revalidateParam();
  return { ok: true, message: "Exercice enregistré." };
}

export async function closeFiscalYearAction(id: string): Promise<ParamResult> {
  const { ctx, error } = await requireParam("close");
  if (!ctx) return { ok: false, error };
  try {
    await closeFiscalYear(ctx.companyId!, id, ctx.dbUser?.id ?? null);
    revalidateParam();
    return { ok: true, message: "Exercice clôturé." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function reopenFiscalYearAction(id: string, reason: string): Promise<ParamResult> {
  const { ctx, error } = await requireParam("reopen");
  if (!ctx) return { ok: false, error };
  if (!ctx.hasSpecial("ROUVRIR_PERIODE")) {
    return { ok: false, error: "Droit spécial ROUVRIR_PERIODE requis." };
  }
  try {
    await reopenFiscalYear(ctx.companyId!, id, ctx.dbUser?.id ?? null, reason || undefined);
    revalidateParam();
    return { ok: true, message: "Exercice rouvert." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Devises & taxes ────────────────────────────────────────────────────────

export async function saveCurrencyAction(input: {
  id?: string; code: string; name: string; symbol?: string;
  rate: number; effectiveFrom?: string | null; isActive?: boolean;
}): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  const code = input.code.trim().toUpperCase();
  if (!code || code.length !== 3) return { ok: false, error: "Code devise ISO à 3 lettres requis." };
  if (!(input.rate > 0)) return { ok: false, error: "Taux strictement positif requis." };
  const data = {
    code, name: input.name.trim() || code, symbol: input.symbol?.trim() || null,
    rate: input.rate,
    effectiveFrom: input.effectiveFrom ? new Date(input.effectiveFrom) : null,
    isActive: input.isActive ?? true,
  };
  try {
    if (input.id) {
      const existing = await prisma.currency.findFirst({ where: { id: input.id, companyId: ctx.companyId! } });
      if (!existing) return { ok: false, error: "Devise introuvable." };
      await prisma.currency.update({ where: { id: existing.id }, data });
      await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "currency", entityId: existing.id, detail: `Devise ${code} → taux ${input.rate}` });
    } else {
      const c = await prisma.currency.create({ data: { ...data, companyId: ctx.companyId! } });
      await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "create", entity: "currency", entityId: c.id, detail: `Devise ${code} créée (taux ${input.rate})` });
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message.includes("Unique") ? `La devise ${code} existe déjà.` : "Erreur." };
  }
  revalidateParam();
  return { ok: true, message: "Devise enregistrée." };
}

export async function saveTaxRateAction(input: {
  id?: string; code: string; label: string; rate: number;
  type: "VAT" | "WITHHOLDING" | "ADVANCE";
  effectiveFrom?: string | null; effectiveTo?: string | null; isActive?: boolean;
}): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  const code = input.code.trim().toUpperCase();
  if (!code || !input.label.trim()) return { ok: false, error: "Code et libellé requis." };
  if (input.rate < 0 || input.rate > 100) return { ok: false, error: "Taux entre 0 et 100 %." };
  const data = {
    code, label: input.label.trim(), rate: input.rate, type: input.type,
    effectiveFrom: input.effectiveFrom ? new Date(input.effectiveFrom) : null,
    effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : null,
    isActive: input.isActive ?? true,
  };
  try {
    if (input.id) {
      const existing = await prisma.taxRate.findFirst({ where: { id: input.id, companyId: ctx.companyId! } });
      if (!existing) return { ok: false, error: "Taxe introuvable." };
      await prisma.taxRate.update({ where: { id: existing.id }, data });
      await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "tax_rate", entityId: existing.id, detail: `Taxe ${code} → ${input.rate} %` });
    } else {
      const t = await prisma.taxRate.create({ data: { ...data, companyId: ctx.companyId! } });
      await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "create", entity: "tax_rate", entityId: t.id, detail: `Taxe ${code} « ${data.label} » créée (${input.rate} %)` });
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message.includes("Unique") ? `La taxe ${code} existe déjà.` : "Erreur." };
  }
  revalidateParam();
  return { ok: true, message: "Taxe enregistrée." };
}

// ─── Numérotation ───────────────────────────────────────────────────────────

const SEQ_DOC_TYPES = ["FAC", "DEV", "BC", "BL", "AV", "BCF", "FF", "TRF", "IMM", "BRC", "BR", "AC", "TR", "AJ", "INV"] as const;

export async function saveSequenceAction(input: {
  docType: string; agencyId?: string | null; prefix: string;
  nextNumber: number; padding: number; pattern: string;
}): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  if (!SEQ_DOC_TYPES.includes(input.docType as never)) return { ok: false, error: "Type de document inconnu." };
  if (input.nextNumber < 1) return { ok: false, error: "Le prochain numéro doit être ≥ 1." };
  const agencyId = input.agencyId || "";
  if (agencyId) {
    const ag = await prisma.agency.findFirst({ where: { id: agencyId, companyId: ctx.companyId! } });
    if (!ag) return { ok: false, error: "Agence introuvable." };
  }
  const before = await prisma.documentSequence.findUnique({
    where: { companyId_docType_agencyId: { companyId: ctx.companyId!, docType: input.docType, agencyId } },
  });
  const data = {
    prefix: input.prefix.trim(), nextNumber: input.nextNumber,
    padding: Math.min(10, Math.max(1, input.padding)),
    pattern: input.pattern.trim() || "{prefix}-{year}-{number}",
  };
  await prisma.documentSequence.upsert({
    where: { companyId_docType_agencyId: { companyId: ctx.companyId!, docType: input.docType, agencyId } },
    create: { companyId: ctx.companyId!, docType: input.docType, agencyId, ...data },
    update: data,
  });
  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "document_sequence",
    entityId: `${input.docType}:${agencyId || "central"}`,
    detail: `Numérotation ${input.docType}${agencyId ? ` (${agencyId})` : " (central)"} : ${before ? `${before.prefix} n°${before.nextNumber}` : "créée"} → ${data.prefix} n°${data.nextNumber} [${data.pattern}]`,
  });
  revalidateParam();
  return { ok: true, message: "Numérotation enregistrée." };
}

// ─── Modèles de documents ───────────────────────────────────────────────────

export async function saveTemplateAction(input: {
  id?: string; docType: string; name: string;
  headerText?: string; footerText?: string; legalMentions?: string;
  showLogo?: boolean; showPrices?: boolean; isDefault?: boolean;
}): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  if (!input.name.trim()) return { ok: false, error: "Nom du modèle requis." };
  const data = {
    docType: input.docType, name: input.name.trim(),
    headerText: input.headerText?.trim() || null,
    footerText: input.footerText?.trim() || null,
    legalMentions: input.legalMentions?.trim() || null,
    showLogo: input.showLogo ?? true,
    showPrices: input.showPrices ?? true,
    isDefault: input.isDefault ?? false,
  };
  if (data.isDefault) {
    await prisma.documentTemplate.updateMany({
      where: { companyId: ctx.companyId!, docType: data.docType, isDefault: true },
      data: { isDefault: false },
    });
  }
  if (input.id) {
    const existing = await prisma.documentTemplate.findFirst({ where: { id: input.id, companyId: ctx.companyId! } });
    if (!existing) return { ok: false, error: "Modèle introuvable." };
    await prisma.documentTemplate.update({ where: { id: existing.id }, data });
    await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "document_template", entityId: existing.id, detail: `Modèle « ${data.name} » (${data.docType}) modifié` });
  } else {
    const t = await prisma.documentTemplate.create({ data: { ...data, companyId: ctx.companyId! } });
    await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "create", entity: "document_template", entityId: t.id, detail: `Modèle « ${data.name} » (${data.docType}) créé` });
  }
  revalidateParam();
  return { ok: true, message: "Modèle enregistré." };
}

export async function deleteTemplateAction(id: string): Promise<ParamResult> {
  const { ctx, error } = await requireParam("delete");
  if (!ctx) return { ok: false, error };
  const t = await prisma.documentTemplate.findFirst({ where: { id, companyId: ctx.companyId! } });
  if (!t) return { ok: false, error: "Modèle introuvable." };
  await prisma.documentTemplate.delete({ where: { id } });
  await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "delete", entity: "document_template", entityId: id, detail: `Modèle « ${t.name} » supprimé` });
  revalidateParam();
  return { ok: true };
}

// ─── Plan comptable ─────────────────────────────────────────────────────────

export async function importOhadaAction(): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  const res = await applySyscohadaPlan(ctx.companyId!, ctx.dbUser ? { id: ctx.dbUser.id } : null);
  revalidateParam();
  return {
    ok: true,
    message: `Import SYSCOHADA révisé : ${res.created} comptes créés, ${res.skipped} déjà présents`
      + `${res.relabeled ? `, ${res.relabeled} libellé(s) corrigé(s)` : ""}`
      + `${res.errors.length ? `, ${res.errors.length} erreur(s)` : ""}.`
      + `${res.warnings.length ? ` À vérifier : ${res.warnings.slice(0, 5).join(" · ")}${res.warnings.length > 5 ? ` (+${res.warnings.length - 5})` : ""}` : ""}`,
  };
}

export async function saveAccountAction(input: {
  id?: string; code: string; label: string; class: number; parentId?: string | null;
}): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  const code = input.code.trim();
  if (!code || !input.label.trim()) return { ok: false, error: "Code et libellé requis." };
  if (input.class < 1 || input.class > 9) return { ok: false, error: "Classe invalide (1 à 9)." };
  if (input.parentId) {
    const parent = await prisma.account.findFirst({ where: { id: input.parentId, companyId: ctx.companyId! } });
    if (!parent) return { ok: false, error: "Compte parent introuvable." };
  }
  try {
    if (input.id) {
      const existing = await prisma.account.findFirst({ where: { id: input.id, companyId: ctx.companyId! } });
      if (!existing) return { ok: false, error: "Compte introuvable." };
      await prisma.account.update({ where: { id: existing.id }, data: { code, label: input.label.trim(), class: input.class, parentId: input.parentId || null } });
      await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "account", entityId: existing.id, detail: `Compte ${code} modifié` });
    } else {
      const a = await prisma.account.create({ data: { companyId: ctx.companyId!, code, label: input.label.trim(), class: input.class, parentId: input.parentId || null } });
      await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "create", entity: "account", entityId: a.id, detail: `Compte ${code} « ${input.label.trim()} » créé` });
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message.includes("Unique") ? `Le compte ${code} existe déjà.` : "Erreur." };
  }
  revalidateParam();
  return { ok: true, message: "Compte enregistré." };
}

export async function saveDefaultAccountAction(settingKey: string, accountCode: string): Promise<ParamResult> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  const code = accountCode.trim();
  const def = DEFAULT_ACCOUNT_KEYS.find((k) => k.key === settingKey);
  if (!def) return { ok: false, error: "Réglage inconnu." };
  if (code) {
    if (!code.startsWith(def.prefix)) return { ok: false, error: `${def.label} : choisissez un compte SYSCOHADA commençant par ${def.prefix}.` };
    const acc = await prisma.account.findFirst({ where: { companyId: ctx.companyId!, code, isActive: true } });
    if (!acc) return { ok: false, error: `Compte SYSCOHADA révisé « ${code} » introuvable.` };
  }
  const settingsCtx = { companyId: ctx.companyId!, dbUser: ctx.dbUser };
  if (code) await setSetting(settingsCtx, `account.${settingKey}`, code, { sensitive: true });
  else await deleteSetting(settingsCtx, `account.${settingKey}`);
  revalidateParam();
  return { ok: true, message: "Compte par défaut enregistré." };
}

// ─── Sauvegardes ────────────────────────────────────────────────────────────

export async function backupAction(): Promise<ParamResult & { file?: string }> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  const res = await runBackup({ companyId: ctx.companyId!, dbUser: ctx.dbUser }, "MANUAL");
  revalidateParam();
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, message: `Sauvegarde terminée : ${res.run.filePath}`, file: res.run.filePath ?? undefined };
}

export async function testRestoreAction(runId: string): Promise<ParamResult & { stats?: Record<string, number>; size?: number }> {
  const { ctx, error } = await requireParam("view");
  if (!ctx) return { ok: false, error };
  const res = await testRestore({ companyId: ctx.companyId!, dbUser: ctx.dbUser }, runId);
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, message: `Restauration testée : ${Object.keys(res.stats ?? {}).length} tables, ${res.sizeBytes} octets.`, stats: res.stats, size: res.sizeBytes };
}

// ─── Imports ────────────────────────────────────────────────────────────────

export async function importDataAction(input: {
  kind: ImportKind; fileName: string; format?: ImportFormat;
  /** Contenu du fichier en base64 (CSV/TXT, Excel .xlsx, export Sage). */
  data?: string;
  /** Rétro-compatibilité : contenu CSV texte. */
  csv?: string;
}): Promise<ParamResult & { okRows?: number; totalRows?: number; issues?: { row: number; field: string; message: string }[] }> {
  const { ctx, error } = await requireParam("edit");
  if (!ctx) return { ok: false, error };
  let rows: string[][];
  try {
    if (input.data) rows = parseImportFile(input.format ?? "csv", input.data, input.fileName || "import");
    else if (input.csv?.trim()) rows = parseCsv(input.csv);
    else return { ok: false, error: "Fichier vide." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Fichier illisible." };
  }
  const res = await runImport(
    { companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null, fileName: input.fileName || "import.csv" },
    input.kind, rows,
  );
  revalidateParam();
  revalidatePath("/clients");
  revalidatePath("/fournisseurs");
  revalidatePath("/articles");
  return {
    ok: res.issues.length === 0,
    message: `${res.okRows}/${res.totalRows} lignes importées, ${res.issues.length} anomalie(s).`,
    okRows: res.okRows, totalRows: res.totalRows, issues: res.issues,
    error: res.error,
  };
}
