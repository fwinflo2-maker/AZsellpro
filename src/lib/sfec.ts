// SFEC — Système de Facturation Électronique Certifiée (République du Congo,
// DGID, décret n° 2026-101 du 31 mars 2026). Canal « API (ERP) » :
//   POST {base}/api/v1/invoices  (en-tête X-API-Key) → 201
//   { signature, certification_number, short_signature, identifier,
//     invoice_number, certification_date, qr_code (data URI PNG) }
// Bases : production https://api.sfec.gouv.cg — test https://sandbox.api.sfec.gouv.cg
// Documentation : https://docs.sfec.gouv.cg/api
//
// Stockage sans migration (company_settings) :
//   sfec.config            → { enabled, env, apiKey, autoCertify }
//   sfec.doc.<documentId>  → résultat de certification (ou erreur)
//   customer.fiscal.<id>   → { recipientType, niu, rccm, taxable }
//
// La certification a lieu APRÈS la validation (stock + écriture comptable déjà
// passés) : un échec réseau n'annule pas la vente ; la facture reste « à
// certifier » et se relance depuis la fenêtre Facturation certifiée.

import { isGodReadOnly, readOnlyError } from "@/lib/god-readonly";
import { prisma } from "@/lib/prisma";
import { documentCentimes } from "@/lib/vat-congo";
import { logAudit } from "@/lib/audit";

export type SfecEnv = "sandbox" | "production";
export interface SfecConfig { enabled: boolean; env: SfecEnv; apiKey: string; autoCertify: boolean }
export type RecipientType = "business" | "individual" | "government" | "foreign";
export interface CustomerFiscal { recipientType: RecipientType; niu: string; rccm: string; taxable: boolean }

export interface SfecCertification {
  status: "certified" | "error";
  env: SfecEnv;
  signature?: string;
  shortSignature?: string;
  certificationDate?: string;
  qrCode?: string;
  invoiceNumber?: string;
  error?: string;
  details?: { field?: string; message?: string }[];
  attempts: number;
  at: string;
}

const BASE: Record<SfecEnv, string> = {
  production: "https://api.sfec.gouv.cg",
  sandbox: "https://sandbox.api.sfec.gouv.cg",
};
const CONFIG_KEY = "sfec.config";
const DOC_KEY = (id: string) => `sfec.doc.${id}`;
const FISCAL_KEY = (id: string) => `customer.fiscal.${id}`;
const r2 = (v: number) => Math.round(v * 100) / 100;

async function getSetting<T>(companyId: string, key: string): Promise<T | null> {
  const row = await prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key } }, select: { value: true } });
  return (row?.value as T | undefined) ?? null;
}
async function setSetting(companyId: string, key: string, value: unknown, userId?: string | null) {
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value: value as object, updatedById: userId ?? null },
    update: { value: value as object, version: { increment: 1 }, updatedById: userId ?? null },
  });
}

export async function getSfecConfig(companyId: string): Promise<SfecConfig> {
  const c = await getSetting<Partial<SfecConfig>>(companyId, CONFIG_KEY);
  return { enabled: !!c?.enabled, env: c?.env === "production" ? "production" : "sandbox", apiKey: c?.apiKey ?? "", autoCertify: c?.autoCertify !== false };
}

export async function saveSfecConfig(companyId: string, input: { enabled: boolean; env: SfecEnv; apiKey?: string; autoCertify: boolean }, userId?: string | null) {
  const current = await getSfecConfig(companyId);
  // Clé vide = conserver la clé existante (elle n'est jamais renvoyée au navigateur).
  const apiKey = input.apiKey?.trim() ? input.apiKey.trim() : current.apiKey;
  if (input.enabled && !apiKey) throw new Error("Clé API SFEC requise pour activer la certification.");
  await setSetting(companyId, CONFIG_KEY, { enabled: input.enabled, env: input.env, apiKey, autoCertify: input.autoCertify }, userId);
  await logAudit({ companyId, userId: userId ?? null, action: "update", entity: "sfec", entityId: "config", detail: `SFEC ${input.enabled ? "activé" : "désactivé"} (${input.env})` });
}

export async function getCustomerFiscal(companyId: string, customerId: string): Promise<CustomerFiscal> {
  const f = await getSetting<Partial<CustomerFiscal>>(companyId, FISCAL_KEY(customerId));
  return { recipientType: f?.recipientType ?? "individual", niu: f?.niu ?? "", rccm: f?.rccm ?? "", taxable: !!f?.taxable };
}

export async function customerFiscalMap(companyId: string): Promise<Map<string, CustomerFiscal>> {
  const rows = await prisma.companySetting.findMany({ where: { companyId, key: { startsWith: "customer.fiscal." } }, select: { key: true, value: true } });
  return new Map(rows.map((r) => {
    const f = r.value as Partial<CustomerFiscal>;
    return [r.key.slice("customer.fiscal.".length), { recipientType: f.recipientType ?? "individual", niu: f.niu ?? "", rccm: f.rccm ?? "", taxable: !!f.taxable }];
  }));
}

export async function saveCustomerFiscal(companyId: string, customerId: string, f: CustomerFiscal, userId?: string | null) {
  const niu = f.niu.trim().toUpperCase();
  if (f.recipientType === "business" && niu && (niu.length < 16 || niu.length > 17)) {
    throw new Error("NIU d'une entreprise : 16 ou 17 caractères (SFEC).");
  }
  await setSetting(companyId, FISCAL_KEY(customerId), { recipientType: f.recipientType, niu, rccm: f.rccm.trim(), taxable: f.taxable }, userId);
}

export async function getCertification(companyId: string, documentId: string) {
  return getSetting<SfecCertification>(companyId, DOC_KEY(documentId));
}

export async function certificationMap(companyId: string, documentIds: string[]): Promise<Map<string, SfecCertification>> {
  if (!documentIds.length) return new Map();
  const rows = await prisma.companySetting.findMany({ where: { companyId, key: { in: documentIds.map(DOC_KEY) } }, select: { key: true, value: true } });
  return new Map(rows.map((r) => [r.key.slice("sfec.doc.".length), r.value as unknown as SfecCertification]));
}

/** Construit la requête SFEC d'une facture ou d'un avoir validé. */
export async function buildSfecPayload(companyId: string, documentId: string) {
  const doc = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId },
    include: { lines: true, customer: true },
  });
  if (!doc) throw new Error("Document introuvable.");
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { taxId: true } });
  if (doc.type !== "INVOICE" && doc.type !== "CREDIT_NOTE") throw new Error("Seules les factures et les avoirs sont certifiés.");
  if (doc.status === "DRAFT" || doc.status === "CANCELLED") throw new Error("Le document doit être validé.");

  let reference: string | undefined;
  if (doc.type === "CREDIT_NOTE") {
    if (!doc.parentId) throw new Error("Avoir sans facture d'origine : la SFEC exige la facture de référence.");
    const parent = await prisma.salesDocument.findFirst({ where: { id: doc.parentId, companyId }, select: { id: true, reference: true } });
    if (!parent) throw new Error("Facture d'origine introuvable.");
    const pc = await getCertification(companyId, parent.id);
    if (pc?.status !== "certified") throw new Error(`Certifiez d'abord la facture d'origine ${parent.reference}.`);
    reference = parent.reference;
  }

  const fiscal = await getCustomerFiscal(companyId, doc.customerId);
  const problems: string[] = [];
  let t = 0, rTax = 0, exempt = 0, lineDiscounts = 0, sub = 0;
  const items = doc.lines.map((l) => {
    const qty = Number(l.quantity), pu = Number(l.unitPrice), rate = Number(l.taxRate);
    const gross = r2(qty * pu);
    const after = r2(gross * (1 - Number(l.discount) / 100));
    const tax = r2((after * rate) / 100);
    if (![0, 5, 18].includes(rate)) problems.push(`Ligne « ${l.description} » : taux ${rate} % non admis par la SFEC (0, 5 ou 18 %).`);
    if (rate === 18) t += tax; else if (rate === 5) rTax += tax; else exempt += after;
    lineDiscounts += gross - after;
    sub += after;
    return {
      designation: l.description.slice(0, 255),
      type: l.itemId ? "product" : "service",
      unit_price: pu,
      quantity: qty,
      subtotal: gross,
      discount_amount: r2(gross - after),
      amount_after_discount: after,
      net_amount: after,
      tax_rate: String(rate),
      tax_amount: tax,
      total_amount: r2(after + tax),
      is_debours: false,
    };
  });
  if (fiscal.recipientType === "business" && !fiscal.niu) problems.push(`Client ${doc.customer.name} : NIU obligatoire pour un client entreprise (fiche client → Identification fiscale).`);
  if (problems.length) throw new Error(problems.join(" "));

  const totalTax = r2(t + rTax);
  const centimes = documentCentimes(doc);
  const total = r2(sub + totalTax + centimes);
  if (Math.abs(total - Number(doc.total)) > 1) {
    throw new Error(`Montants incohérents : total recalculé ${total} ≠ total du document ${Number(doc.total)}.`);
  }
  return {
    invoice_id: doc.reference,
    invoice_type: doc.type === "CREDIT_NOTE" ? "creditNote" : "salesInvoice",
    ...(reference ? { reference_invoice_id: reference } : {}),
    ...(company?.taxId ? { taxpayer_niu: company.taxId.slice(0, 20) } : {}),
    ...(doc.dueDate ? { invoice_due_date: doc.dueDate.toISOString().slice(0, 10) } : {}),
    recipient_type: fiscal.recipientType,
    recipient_name: doc.customer.name,
    ...(fiscal.niu ? { recipient_niu: fiscal.niu } : {}),
    ...(fiscal.rccm ? { recipient_rccm: fiscal.rccm.slice(0, 100) } : {}),
    ...(doc.customer.address ? { recipient_address: doc.customer.address.slice(0, 255) } : {}),
    ...(doc.customer.phone ? { recipient_phone: doc.customer.phone } : {}),
    ...(doc.customer.email ? { recipient_email: doc.customer.email } : {}),
    is_recipient_taxable: fiscal.taxable,
    subtotal: r2(sub),
    total_tax_t_amount: r2(t),
    total_tax_r_amount: r2(rTax),
    total_exempt_amount: r2(exempt),
    total_tax_amount: totalTax,
    discount_amount: 0,
    total_line_discount_amount: r2(lineDiscounts),
    additional_cent_tax: centimes,
    electronic_stamp_duty: 0,
    total_amount: total,
    amount_due: total,
    // Congo : franc CFA BEAC (XAF) ; USD / EUR admis avec taux de change.
    currency: ["XAF", "USD", "EUR"].includes((doc.currency || "XAF").toUpperCase()) ? (doc.currency || "XAF").toUpperCase() : "XAF",
    items,
  };
}

/** Certifie un document auprès de la SFEC et mémorise le résultat. */
export async function certifyDocument(companyId: string, documentId: string, userId?: string | null): Promise<SfecCertification> {
  const config = await getSfecConfig(companyId);
  if (!config.enabled || !config.apiKey) throw new Error("Facturation certifiée SFEC non activée (Paramétrage → Facturation certifiée).");
  const previous = await getCertification(companyId, documentId);
  if (previous?.status === "certified") return previous;
  // Avant l'appel à la DGID : une certification ne s'annule pas.
  if (await isGodReadOnly()) throw readOnlyError();
  const attempts = (previous?.attempts ?? 0) + 1;

  let result: SfecCertification;
  try {
    const payload = await buildSfecPayload(companyId, documentId);
    const res = await fetch(`${BASE[config.env]}/api/v1/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-API-Key": config.apiKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 201 || res.status === 200) {
      result = {
        status: "certified", env: config.env, attempts, at: new Date().toISOString(),
        signature: String(body.signature ?? body.certification_signature ?? ""),
        shortSignature: String(body.short_signature ?? body.identifier ?? body.certification_short_signature ?? ""),
        certificationDate: String(body.certification_date ?? ""),
        qrCode: String(body.qr_code ?? body.certification_qr_code ?? ""),
        invoiceNumber: String(body.invoice_number ?? payload.invoice_id),
      };
    } else {
      const errors = Array.isArray(body.errors) ? (body.errors as { field?: string; message?: string }[]) : [];
      const msg = typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
      result = { status: "error", env: config.env, attempts, at: new Date().toISOString(), error: `${msg} (HTTP ${res.status})`, details: errors.slice(0, 10) };
    }
  } catch (e) {
    result = { status: "error", env: config.env, attempts, at: new Date().toISOString(), error: e instanceof Error ? e.message : "Erreur de certification." };
  }
  await setSetting(companyId, DOC_KEY(documentId), result, userId);
  await logAudit({
    companyId, userId: userId ?? null, action: result.status === "certified" ? "validate" : "update", entity: "sales_document", entityId: documentId,
    detail: result.status === "certified" ? `Certifié SFEC (${config.env}) — ${result.shortSignature}` : `Échec certification SFEC : ${result.error}`,
  });
  return result;
}

/** Appelé après validation d'une facture / d'un avoir : ne bloque jamais la vente. */
export async function certifyAfterValidation(companyId: string, documentId: string, userId?: string | null) {
  try {
    const config = await getSfecConfig(companyId);
    if (!config.enabled || !config.autoCertify) return null;
    return await certifyDocument(companyId, documentId, userId);
  } catch {
    return null;
  }
}
