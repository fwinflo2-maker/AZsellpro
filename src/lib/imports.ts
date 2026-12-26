// Import de données existantes (PROMPT E §9) — clients, fournisseurs,
// articles et soldes d'ouverture depuis :
//   • CSV / texte (séparateur « ; », « , » ou tabulation détecté, UTF-8 ou ANSI) ;
//   • Excel .xlsx (première feuille) ;
//   • Sage 100 / Sage Saari (export des tiers CT_Num, CT_Intitule, CT_Type…
//     et des articles AR_Ref, AR_Design, AR_PrixAch, AR_PrixVen).
// Les en-têtes sont reconnus par alias (français, anglais, Sage), sans tenir
// compte des accents ni de la casse. Chaque import est journalisé dans
// DataImport avec le rapport d'anomalies.

import { isService } from "@/lib/item-rules";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

import { readXlsx } from "@/lib/xlsx-reader";
import { categoryIdByName } from "@/lib/categories";

export type ImportKind = "CUSTOMERS" | "SUPPLIERS" | "ITEMS" | "OPENING_STOCK";
export type ImportFormat = "csv" | "excel" | "sage";

export interface ImportIssue { row: number; field: string; message: string }
export interface ImportOutcome {
  ok: boolean;
  totalRows: number;
  okRows: number;
  issues: ImportIssue[];
  error?: string;
}

/** Séparateur le plus probable d'après la première ligne. */
function detectDelimiter(text: string): string {
  const eol = text.search(/\r?\n/);
  const first = eol > 0 ? text.slice(0, eol) : text;
  const counts = [";", "\t", ",", "|"].map((d) => [d, first.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ";";
}

/** Parse un CSV (guillemets et retours à la ligne dans les champs gérés). */
export function parseCsv(text: string, delimiter?: string): string[][] {
  const rows: string[][] = [];
  let field = "", row: string[] = [], inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  const sep = delimiter ?? detectDelimiter(src);
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === sep) { row.push(field); field = ""; }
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
  const n = Number(v.trim().replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Normalise un en-tête : minuscules, sans accents, alphanumérique seul. */
function norm(h: string): string {
  return h.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Alias reconnus par colonne canonique (formats ERP, Excel, Sage 100 / Saari). */
const ALIASES: Record<string, string[]> = {
  code: ["code", "codeclient", "codefournisseur", "codetiers", "numero", "numeroclient", "numerofournisseur", "numerocomptetiers", "numerocompte", "ncompte", "comptetiers", "ctnum", "id", "ref", "reference"],
  nom: ["nom", "name", "raisonsociale", "intitule", "ctintitule", "client", "fournisseur", "designation", "libelle", "denomination"],
  telephone: ["telephone", "tel", "phone", "cttelephone", "mobile", "portable", "gsm"],
  email: ["email", "mail", "courriel", "ctemail", "adresseemail", "adressemail"],
  adresse: ["adresse", "address", "ctadresse", "adresse1", "rue"],
  complement: ["complement", "ctcomplement", "adresse2"],
  codepostal: ["codepostal", "ctcodepostal", "cp", "bp", "boitepostale"],
  ville: ["ville", "ctville", "city", "localite"],
  pays: ["pays", "ctpays", "country"],
  plafond_credit: ["plafondcredit", "plafond", "encours", "ctencours", "encoursautorise", "encoursmax", "creditlimit", "limitecredit"],
  delai_paiement: ["delaipaiement", "delai", "delaireglement", "echeance", "joursecheance", "paymentterms"],
  tiers_type: ["cttype", "typetiers", "typedetiers", "categorie"],
  sku: ["sku", "reference", "ref", "codearticle", "arref", "code", "codebarre", "ean"],
  prix_achat: ["prixachat", "pa", "prixdachat", "cout", "coutachat", "arprixach", "purchaseprice", "prixrevient", "cmup"],
  prix_vente: ["prixvente", "pv", "prixdevente", "prix", "arprixven", "saleprice", "prixunitaire", "prixht"],
  stock_min: ["stockmin", "stockminimum", "seuil", "seuilalerte", "asqtemini", "minstock"],
  type: ["type", "typearticle", "nature"],
  categorie: ["categorie", "category", "famille", "famillearticle", "fafamille", "facodefamille", "rayon", "groupe"],
  agence: ["agence", "agency", "depot", "codeagence", "decode", "magasin"],
  quantite: ["quantite", "qte", "qty", "stock", "quantity", "asqtesto", "stockreel"],
};

function headerIndex(header: string[], names: string[]): Map<string, number> {
  const map = new Map<string, number>();
  const lower = header.map(norm);
  const used = new Set<number>();
  const claim = (n: string, test: (h: string, a: string) => boolean, minLen = 0) => {
    for (const a of ALIASES[n] ?? [norm(n)]) {
      if (a.length < minLen) continue;
      const i = lower.findIndex((h, k) => !used.has(k) && test(h, a));
      if (i >= 0) { map.set(n, i); used.add(i); return; }
    }
  };
  // 1er passage : correspondances exactes pour toutes les colonnes (évite
  // qu'un préfixe « code » capture « Code postal »)…
  for (const n of names) claim(n, (h, a) => h === a);
  // …2e passage : préfixes (« telephone1 », « adresselivraison »…).
  for (const n of names) if (!map.has(n)) claim(n, (h, a) => h.startsWith(a) && !/^code(postal|barre)/.test(h), 4);
  return map;
}

/** Décode un fichier texte : UTF-8, sinon Windows-1252 (exports Sage/Excel ANSI). */
function decodeText(buf: Buffer): string {
  const utf8 = new TextDecoder("utf-8").decode(buf);
  if (!utf8.includes("\uFFFD")) return utf8;
  return new TextDecoder("windows-1252").decode(buf);
}

/** Lit le fichier transmis (base64) selon son format → lignes de cellules. */
export function parseImportFile(format: ImportFormat, base64: string, fileName: string): string[][] {
  const buf = Buffer.from(base64, "base64");
  const isZip = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
  if (format === "excel" || isZip || /\.xlsx$/i.test(fileName)) {
    if (!isZip) {
      throw new Error("Seuls les classeurs Excel .xlsx sont lus. Pour un ancien fichier .xls, faites « Enregistrer sous » → Classeur Excel (.xlsx) ou CSV.");
    }
    return readXlsx(buf);
  }
  return parseCsv(decodeText(buf));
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
    columns: "code;nom;telephone;email;adresse;ville;plafond_credit;delai_paiement",
    required: ["code", "nom"],
  },
  SUPPLIERS: {
    label: "Fournisseurs",
    columns: "code;nom;telephone;email;adresse;ville;delai_paiement",
    required: ["code", "nom"],
  },
  ITEMS: {
    label: "Articles",
    columns: "sku;nom;categorie;prix_achat;prix_vente;stock_min;type",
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
  input: string | string[][],
): Promise<ImportOutcome> {
  const rows = typeof input === "string" ? parseCsv(input) : input;
  if (rows.length < 2) {
    return { ok: false, totalRows: 0, okRows: 0, issues: [{ row: 0, field: "fichier", message: "Fichier vide ou sans données." }] };
  }
  const header = rows[0];
  const idx = headerIndex(header, headerNames(kind));
  const missing = IMPORT_SPECS[kind].required.filter((c) => !idx.has(c) && !(c === "code" && idx.has("nom")));
  if (missing.length) {
    return {
      ok: false, totalRows: rows.length - 1, okRows: 0,
      issues: [{ row: 1, field: "en-tête", message: `Colonne(s) introuvable(s) : ${missing.join(", ")}. En-têtes lus : ${header.join(" | ").slice(0, 200)}` }],
      error: `Colonne(s) obligatoire(s) introuvable(s) : ${missing.join(", ")}.`,
    };
  }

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
  const fullAddress = (row: string[]) =>
    [get(row, "adresse"), get(row, "complement"), [get(row, "codepostal"), get(row, "ville")].filter(Boolean).join(" "), get(row, "pays")]
      .filter(Boolean).join(", ") || null;
  /** Sage CT_Type : 0 = client, 1 = fournisseur, 2 = salarié, 3 = autre. */
  const tiersTypeMatches = (row: string[], wanted: "client" | "fournisseur") => {
    const t = norm(get(row, "tiers_type"));
    if (!t) return true;
    if (wanted === "client") return t === "0" || t.startsWith("client");
    return t === "1" || t.startsWith("fourn");
  };
  // Codes générés pour les fichiers sans colonne « code » (ex. liste Excel simple).
  const existingCodes = new Set(
    kind === "CUSTOMERS"
      ? (await prisma.customer.findMany({ where: { companyId: ctx.companyId }, select: { code: true } })).map((c) => c.code)
      : kind === "SUPPLIERS"
        ? (await prisma.supplier.findMany({ where: { companyId: ctx.companyId }, select: { code: true } })).map((c) => c.code)
        : [],
  );
  let seq = existingCodes.size;
  const nextCode = (prefix: string) => {
    let code: string;
    do { code = `${prefix}${String(++seq).padStart(5, "0")}`; } while (existingCodes.has(code));
    existingCodes.add(code);
    return code;
  };
  let skipped = 0;

  const dataRows = rows.slice(1);
  for (let r = 0; r < dataRows.length; r++) {
    const row = dataRows[r];
    const line = r + 2; // numéro de ligne dans le fichier (1 = en-tête)
    const fail = (field: string, message: string) => issues.push({ row: line, field, message });

    try {
      switch (kind) {
        case "CUSTOMERS": {
          if (!tiersTypeMatches(row, "client")) { skipped++; break; }
          const name = get(row, "nom");
          const code = get(row, "code") || (name ? nextCode("CLI") : "");
          if (!name) { fail("nom", "Nom obligatoire."); break; }
          const exists = await prisma.customer.findFirst({ where: { companyId: ctx.companyId, code } });
          const data = {
            name,
            phone: get(row, "telephone") || null,
            email: get(row, "email") || null,
            address: fullAddress(row),
            creditLimit: num(get(row, "plafond_credit")) ?? 0,
            paymentTermsDays: Math.round(num(get(row, "delai_paiement")) ?? 30),
          };
          if (exists) await prisma.customer.update({ where: { id: exists.id }, data });
          else await prisma.customer.create({ data: { companyId: ctx.companyId, code, ...data } });
          okRows++;
          break;
        }
        case "SUPPLIERS": {
          if (!tiersTypeMatches(row, "fournisseur")) { skipped++; break; }
          const name = get(row, "nom");
          const code = get(row, "code") || (name ? nextCode("FRN") : "");
          if (!name) { fail("nom", "Nom obligatoire."); break; }
          const exists = await prisma.supplier.findFirst({ where: { companyId: ctx.companyId, code } });
          const data = {
            name,
            phone: get(row, "telephone") || null,
            email: get(row, "email") || null,
            address: fullAddress(row),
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
          const service = /^(service|prestation|s)$/i.test(get(row, "type"));
          if (exists && service && !isService(exists.type) && (await prisma.stockLevel.count({ where: { itemId: exists.id, quantity: { not: 0 } } }))) {
            fail("type", "Cet article a encore du stock : il ne peut pas devenir une prestation de service."); break;
          }
          const data = {
            name,
            purchasePrice, salePrice,
            minStock: service ? 0 : num(get(row, "stock_min")) ?? 0,
            type: service ? "SERVICE" : "PRODUCT",
            ...(get(row, "categorie") ? { categoryId: await categoryIdByName(prisma, ctx.companyId, get(row, "categorie")) } : {}),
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
          if (await prisma.item.count({ where: { id: itemId, type: "SERVICE" } })) { fail("sku", `« ${sku} » est une prestation de service : elle n'a pas de stock.`); break; }
          const level = await prisma.stockLevel.findUnique({ where: { agencyId_itemId: { agencyId, itemId } }, select: { quantity: true } });
          const delta = qty - Number(level?.quantity ?? 0);
          await prisma.stockLevel.upsert({
            where: { agencyId_itemId: { agencyId, itemId } },
            create: { agencyId, itemId, quantity: qty },
            update: { quantity: qty },
          });
          if (delta !== 0) {
            await prisma.stockMovement.create({
              data: {
                companyId: ctx.companyId, agencyId, itemId,
                direction: delta > 0 ? "IN" : "OUT", quantity: Math.abs(delta),
                unitCost: unitCost ?? undefined,
                reason: "adjustment", reference: `OUVERTURE-${ctx.fileName}`,
              },
            });
          }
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
    totalRows: dataRows.length - skipped,
    okRows,
    issues: issues.slice(0, 200),
  };

  await prisma.dataImport.create({
    data: {
      companyId: ctx.companyId, kind, fileName: ctx.fileName,
      status: issues.length ? "DONE" : "DONE",
      totalRows: dataRows.length - skipped, okRows,
      report: { issues: outcome.issues } as object,
      createdById: ctx.userId ?? null,
    },
  });
  await logAudit({
    companyId: ctx.companyId, userId: ctx.userId ?? null,
    action: "import", entity: "data_import", entityId: kind,
    detail: `Import ${kind} « ${ctx.fileName} » : ${okRows}/${dataRows.length - skipped} lignes, ${issues.length} anomalie(s)${skipped ? `, ${skipped} tiers d'un autre type ignoré(s)` : ""}`,
  });
  return outcome;
}

function headerNames(kind: ImportKind): string[] {
  switch (kind) {
    case "CUSTOMERS": return ["code", "nom", "telephone", "email", "adresse", "complement", "codepostal", "ville", "pays", "plafond_credit", "delai_paiement", "tiers_type"];
    case "SUPPLIERS": return ["code", "nom", "telephone", "email", "adresse", "complement", "codepostal", "ville", "pays", "delai_paiement", "tiers_type"];
    case "ITEMS": return ["sku", "nom", "prix_achat", "prix_vente", "stock_min", "type", "categorie"];
    case "OPENING_STOCK": return ["sku", "agence", "quantite", "prix_achat"];
  }
}

export async function listImports(companyId: string, kind?: ImportKind, take = 30) {
  return prisma.dataImport.findMany({
    where: { companyId, ...(kind ? { kind } : {}) },
    orderBy: { createdAt: "desc" },
    take,
  });
}
