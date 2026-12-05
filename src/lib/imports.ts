// Import de données existantes (PROMPT E §9) — clients, fournisseurs,
// articles et soldes d'ouverture depuis CSV (séparateur « ; », UTF-8).
// Chaque import est journalisé dans DataImport avec le rapport d'anomalies.

import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

export type ImportKind = "CUSTOMERS" | "SUPPLIERS" | "ITEMS" | "OPENING_STOCK";

export interface ImportIssue { row: number; field: string; message: string }
export interface ImportOutcome {
  ok: boolean;
  totalRows: number;
  okRows: number;
  issues: ImportIssue[];
  error?: string;
}

/** Parse un CSV « ; » avec guillemets et retours à la ligne dans les champs. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = "", row: string[] = [], inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ";") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows;
}

function num(v: string | undefined): number | null {
  if (v == null || v.trim() === "") return null;
  const n = Number(v.trim().replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function headerIndex(header: string[], names: string[]): Map<string, number> {
  const map = new Map<string, number>();
  const lower = header.map((h) => h.trim().toLowerCase());
  for (const n of names) {
    const i = lower.findIndex((h) => h === n || h.startsWith(n));
    if (i >= 0) map.set(n, i);
  }
  return map;
}

export interface ImportContext {
  companyId: string;
  userId?: string | null;
  fileName: string;
}

/** En-têtes acceptés par type d'import (première ligne = en-tête). */
export const IMPORT_SPECS: Record<ImportKind, { label: string; columns: string; required: string[] }> = {
  CUSTOMERS: {
    label: "Clients",
    columns: "code;nom;telephone;email;adresse;plafond_credit;delai_paiement",
    required: ["code", "nom"],
  },
  SUPPLIERS: {
    label: "Fournisseurs",
    columns: "code;nom;telephone;email;adresse;delai_paiement",
    required: ["code", "nom"],
  },
  ITEMS: {
    label: "Articles",
    columns: "sku;nom;prix_achat;prix_vente;stock_min;type",
    required: ["sku", "nom"],
  },
  OPENING_STOCK: {
    label: "Soldes d'ouverture",
    columns: "sku;agence;quantite;prix_achat",
    required: ["sku", "agence", "quantite"],
  },
};

export async function runImport(
  ctx: ImportContext,
  kind: ImportKind,
  csvText: string,
): Promise<ImportOutcome> {
  if (!Object.prototype.hasOwnProperty.call(IMPORT_SPECS, kind)) return { ok: false, totalRows: 0, okRows: 0, issues: [], error: "Type de données invalide." };
  const rows = parseCsv(csvText);
  if (rows.length < 2) {
    return { ok: false, totalRows: 0, okRows: 0, issues: [{ row: 0, field: "fichier", message: "Fichier vide ou sans données." }] };
  }
  const header = rows[0];
  const idx = headerIndex(header, headerNames(kind));
  const missing = IMPORT_SPECS[kind].required.filter(name => !idx.has(name));
  if (missing.length) return { ok: false, totalRows: 0, okRows: 0, issues: [], error: `Colonnes obligatoires manquantes : ${missing.join(", ")}. Vérifiez les en-têtes du fichier.` };

  const issues: ImportIssue[] = [];
  let okRows = 0;

  // Pré-chargements pour les contrôles d'intégrité.
  const agencies = await prisma.agency.findMany({ where: { companyId: ctx.companyId }, select: { id: true, code: true } });
  const agencyByCode = new Map(agencies.map((a) => [a.code.toUpperCase(), a.id]));
  const items = await prisma.item.findMany({ where: { companyId: ctx.companyId }, select: { id: true, sku: true } });
  const itemBySku = new Map(items.map((i) => [i.sku.toUpperCase(), i.id]));

  const get = (row: string[], name: string) => {
    const i = idx.get(name);
    return i == null ? "" : (row[i] ?? "").trim();
  };

  const dataRows = rows.slice(1);
  for (let r = 0; r < dataRows.length; r++) {
    const row = dataRows[r];
    const line = r + 2; // numéro de ligne dans le fichier (1 = en-tête)
    const fail = (field: string, message: string) => issues.push({ row: line, field, message });

    try {
      switch (kind) {
        case "CUSTOMERS": {
          const code = get(row, "code"), name = get(row, "nom");
          if (!code) { fail("code", "Code obligatoire."); break; }
          if (!name) { fail("nom", "Nom obligatoire."); break; }
          const exists = await prisma.customer.findFirst({ where: { companyId: ctx.companyId, code } });
          const data = {
            name,
            phone: get(row, "telephone") || null,
            email: get(row, "email") || null,
            address: get(row, "adresse") || null,
            creditLimit: num(get(row, "plafond_credit")) ?? 0,
            paymentTermsDays: Math.round(num(get(row, "delai_paiement")) ?? 30),
          };
          if (exists) await prisma.customer.update({ where: { id: exists.id }, data });
          else await prisma.customer.create({ data: { companyId: ctx.companyId, code, ...data } });
          okRows++;
          break;
        }
        case "SUPPLIERS": {
          const code = get(row, "code"), name = get(row, "nom");
          if (!code) { fail("code", "Code obligatoire."); break; }
          if (!name) { fail("nom", "Nom obligatoire."); break; }
          const exists = await prisma.supplier.findFirst({ where: { companyId: ctx.companyId, code } });
          const data = {
            name,
            phone: get(row, "telephone") || null,
            email: get(row, "email") || null,
            address: get(row, "adresse") || null,
            paymentTermsDays: Math.round(num(get(row, "delai_paiement")) ?? 30),
          };
          if (exists) await prisma.supplier.update({ where: { id: exists.id }, data });
          else await prisma.supplier.create({ data: { companyId: ctx.companyId, code, ...data } });
          okRows++;
          break;
        }
        case "ITEMS": {
          const sku = get(row, "sku"), name = get(row, "nom");
          if (!sku) { fail("sku", "SKU obligatoire."); break; }
          if (!name) { fail("nom", "Nom obligatoire."); break; }
          const purchasePrice = num(get(row, "prix_achat"));
          const salePrice = num(get(row, "prix_vente"));
          if (purchasePrice == null) { fail("prix_achat", "Prix d'achat numérique requis."); break; }
          if (salePrice == null) { fail("prix_vente", "Prix de vente numérique requis."); break; }
          const exists = await prisma.item.findFirst({ where: { companyId: ctx.companyId, sku } });
          const data = {
            name,
            purchasePrice, salePrice,
            minStock: num(get(row, "stock_min")) ?? 0,
            type: get(row, "type") === "SERVICE" ? "SERVICE" : "PRODUCT",
          };
          if (exists) await prisma.item.update({ where: { id: exists.id }, data });
          else await prisma.item.create({ data: { companyId: ctx.companyId, sku, ...data } });
          okRows++;
          break;
        }
        case "OPENING_STOCK": {
          const sku = get(row, "sku").toUpperCase();
          const agencyCode = get(row, "agence").toUpperCase();
          const qty = num(get(row, "quantite"));
          const unitCost = num(get(row, "prix_achat"));
          if (!sku) { fail("sku", "SKU obligatoire."); break; }
          const itemId = itemBySku.get(sku);
          if (!itemId) { fail("sku", `Article « ${sku} » inconnu — importez d'abord les articles.`); break; }
          const agencyId = agencyByCode.get(agencyCode);
          if (!agencyId) { fail("agence", `Agence « ${agencyCode} » inconnue.`); break; }
          if (qty == null) { fail("quantite", "Quantité numérique requise."); break; }
          await prisma.stockLevel.upsert({
            where: { agencyId_itemId: { agencyId, itemId } },
            create: { agencyId, itemId, quantity: qty },
            update: { quantity: qty },
          });
          await prisma.stockMovement.create({
            data: {
              companyId: ctx.companyId, agencyId, itemId,
              direction: qty >= 0 ? "IN" : "OUT", quantity: Math.abs(qty),
              unitCost: unitCost ?? undefined,
              reason: "adjustment", reference: `OUVERTURE-${ctx.fileName}`,
            },
          });
          okRows++;
          break;
        }
      }
    } catch (e) {
      fail("ligne", e instanceof Error ? e.message : "Erreur.");
    }
  }

  const outcome: ImportOutcome = {
    ok: issues.length === 0,
    totalRows: dataRows.length,
    okRows,
    issues: issues.slice(0, 200),
  };

  await prisma.dataImport.create({
    data: {
      companyId: ctx.companyId, kind, fileName: ctx.fileName,
      status: issues.length ? "DONE" : "DONE",
      totalRows: dataRows.length, okRows,
      report: { issues: outcome.issues } as object,
      createdById: ctx.userId ?? null,
    },
  });
  await logAudit({
    companyId: ctx.companyId, userId: ctx.userId ?? null,
    action: "import", entity: "data_import", entityId: kind,
    detail: `Import ${kind} « ${ctx.fileName} » : ${okRows}/${dataRows.length} lignes, ${issues.length} anomalie(s)`,
  });
  return outcome;
}

function headerNames(kind: ImportKind): string[] {
  const spec = IMPORT_SPECS[kind];
  const cols = spec.columns.split(";");
  return cols;
}

export async function listImports(companyId: string, kind?: ImportKind, take = 30) {
  return prisma.dataImport.findMany({
    where: { companyId, ...(kind ? { kind } : {}) },
    orderBy: { createdAt: "desc" },
    take,
  });
}
