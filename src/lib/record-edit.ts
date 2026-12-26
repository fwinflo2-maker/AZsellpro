// Fiches modifiables depuis une pop-up (clic sur l'élément dans une liste).
// SOURCE UNIQUE des champs, droits, enregistrement et suppression de ces fiches.
// Un nouveau type de fiche = une entrée dans RECORDS.

import { isService } from "@/lib/item-rules";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { cashMovementDef, customerPaymentDef, supplierInvoiceDef, supplierPaymentDef } from "@/lib/admin-corrections";
import { removeBankAccount, updateBankAccount } from "@/lib/bank";
import { removeRecord } from "@/lib/removal";
import { deleteSalesRep, listSalesReps, saveSalesRep } from "@/lib/sales-reps";
import { canViewPerformance } from "@/lib/direction";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

export type RecordKind = "bankAccount" | "item" | "cashRegister" | "fixedAsset" | "salesRep" | "cashMovement" | "customerPayment" | "supplierPayment" | "supplierInvoice";

export interface RecordField {
  name: string;
  label: string;
  type: "text" | "number" | "date" | "select" | "checkbox";
  value: string | boolean;
  required?: boolean;
  options?: { value: string; label: string }[];
  /** Compte proposé d'après un autre champ (le motif), tant qu'il n'est pas choisi à la main. */
  suggest?: { from: string; out: boolean };
}
export interface RecordForm { title: string; hint: string; fields: RecordField[]; canEdit: boolean; canDelete: boolean }
export type RecordValues = Record<string, string | boolean>;

export interface RecordDef {
  load: (ctx: SessionContext, id: string) => Promise<RecordForm>;
  save: (ctx: SessionContext, id: string, v: RecordValues) => Promise<string>;
  remove: (ctx: SessionContext, id: string) => Promise<string>;
}

const text = (v: RecordValues, k: string) => String(v[k] ?? "").trim();
const positive = (v: RecordValues, k: string, label: string) => {
  const n = Number(text(v, k).replace(",", ".") || 0);
  if (!(n >= 0)) throw new Error(`${label} invalide.`);
  return n;
};
const refuse = () => new Error("Votre profil n'a pas ce droit.");
const notFound = () => new Error("Élément introuvable.");
const scopeOf = (ctx: SessionContext) => ({ companyId: ctx.companyId!, agencyIds: scopeAgencyIds(ctx), userId: ctx.dbUser?.id ?? null });
const trace = (ctx: SessionContext, action: "update" | "delete", entity: string, entityId: string, detail: string) =>
  logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null, agencyId: null, action, entity, entityId, detail });

// ─── Compte bancaire ─────────────────────────────────────────────────────────

async function bankAccount(ctx: SessionContext, id: string) {
  const a = await prisma.bankAccount.findFirst({ where: { id, companyId: ctx.companyId!, isActive: true } });
  if (!a || !ctx.can("bank", "view") || (a.agencyId && !scopeAgencyIds(ctx).includes(a.agencyId))) throw notFound();
  return a;
}

// ─── Article ─────────────────────────────────────────────────────────────────

const seesCost = (ctx: SessionContext) => ctx.hasSpecial("VOIR_PRIX_ACHAT") || ctx.hasSpecial("VOIR_MARGES");

async function item(ctx: SessionContext, id: string) {
  const i = await prisma.item.findFirst({ where: { id, companyId: ctx.companyId! } });
  if (!i || !ctx.can("stock", "view")) throw notFound();
  return i;
}

// ─── Caisse ──────────────────────────────────────────────────────────────────

async function register(ctx: SessionContext, id: string) {
  const r = await prisma.cashRegister.findFirst({
    where: { id, agencyId: { in: scopeAgencyIds(ctx) } },
    include: { _count: { select: { sessions: true } } },
  });
  if (!r || !ctx.can("cash", "view")) throw notFound();
  return r;
}
const managesRegisters = (ctx: SessionContext) => ctx.can("cash", "edit") || ctx.can("administration", "edit");

// ─── Immobilisation ──────────────────────────────────────────────────────────

async function asset(ctx: SessionContext, id: string) {
  const a = await prisma.fixedAsset.findFirst({ where: { id, companyId: ctx.companyId! } });
  if (!a || !(ctx.can("immobilisations", "view") || ctx.can("accounting", "view"))) throw notFound();
  return a;
}
const editsAssets = (ctx: SessionContext) => ctx.can("immobilisations", "edit") || ctx.can("accounting", "edit");

// ─── Vendeuse ────────────────────────────────────────────────────────────────

async function salesRep(ctx: SessionContext, id: string) {
  if (!canViewPerformance(ctx)) throw refuse();
  const rep = (await listSalesReps(ctx.companyId!)).find((r) => r.id === id);
  if (!rep) throw notFound();
  return rep;
}

const RECORDS: Record<RecordKind, RecordDef> = {
  cashMovement: cashMovementDef,
  customerPayment: customerPaymentDef,
  supplierPayment: supplierPaymentDef,
  supplierInvoice: supplierInvoiceDef,
  bankAccount: {
    async load(ctx, id) {
      const a = await bankAccount(ctx, id);
      return {
        title: `Compte ${a.name}`,
        hint: "Le solde ne se corrige que par une opération (entrée, paiement ou virement).",
        canEdit: ctx.can("bank", "edit"),
        canDelete: ctx.can("bank", "delete"),
        fields: [
          { name: "name", label: "Nom du compte", type: "text", value: a.name, required: true },
          { name: "bankName", label: "Banque", type: "text", value: a.bankName ?? "" },
          { name: "accountNumber", label: "Numéro de compte", type: "text", value: a.accountNumber ?? "" },
        ],
      };
    },
    async save(ctx, id, v) {
      if (!ctx.can("bank", "edit")) throw refuse();
      await updateBankAccount(scopeOf(ctx), id, { name: text(v, "name"), bankName: text(v, "bankName"), accountNumber: text(v, "accountNumber") });
      return "Compte modifié.";
    },
    async remove(ctx, id) {
      if (!ctx.can("bank", "delete")) throw refuse();
      return (await removeBankAccount(scopeOf(ctx), id)) === "archived" ? "Compte retiré des listes (son historique est conservé)." : "Compte supprimé.";
    },
  },

  item: {
    async load(ctx, id) {
      const i = await item(ctx, id);
      return {
        title: `Article ${i.sku}`,
        hint: "La taxe et la catégorie se changent dans la fiche complète (Articles).",
        canEdit: ctx.can("stock", "edit"),
        canDelete: ctx.can("stock", "delete"),
        fields: [
          { name: "name", label: "Désignation", type: "text", value: i.name, required: true },
          { name: "sku", label: "Code SKU", type: "text", value: i.sku, required: true },
          { name: "barcode", label: "Code-barres", type: "text", value: i.barcode ?? "" },
          { name: "salePrice", label: "Prix de vente HT (FCFA)", type: "number", value: String(Number(i.salePrice)) },
          ...(seesCost(ctx) ? [{ name: "purchasePrice", label: "Prix d'achat HT (FCFA)", type: "number" as const, value: String(Number(i.purchasePrice)) }] : []),
          ...(isService(i.type) ? [] : [{ name: "minStock", label: "Seuil d'alerte stock", type: "number" as const, value: String(Number(i.minStock)) }]),
        ],
      };
    },
    async save(ctx, id, v) {
      if (!ctx.can("stock", "edit")) throw refuse();
      const i = await item(ctx, id);
      const name = text(v, "name");
      const sku = text(v, "sku").toUpperCase();
      if (!name || !sku) throw new Error("La désignation et le code sont obligatoires.");
      if (await prisma.item.findFirst({ where: { companyId: ctx.companyId!, sku, id: { not: i.id } } })) throw new Error(`Le code « ${sku} » est déjà utilisé.`);
      const salePrice = positive(v, "salePrice", "Prix de vente");
      const purchasePrice = seesCost(ctx) ? positive(v, "purchasePrice", "Prix d'achat") : Number(i.purchasePrice);
      await prisma.item.update({
        where: { id: i.id },
        data: {
          name, sku, barcode: text(v, "barcode") || null,
          salePrice,
          ...(seesCost(ctx) ? { purchasePrice } : {}),
          minStock: isService(i.type) ? 0 : positive(v, "minStock", "Seuil"),
        },
      });
      await trace(ctx, "update", "item", i.id, `Article ${sku} modifié`);
      return "Article modifié.";
    },
    async remove(ctx, id) {
      if (!ctx.can("stock", "delete")) throw refuse();
      return removeRecord(scopeOf(ctx), "item", id);
    },
  },

  cashRegister: {
    async load(ctx, id) {
      const r = await register(ctx, id);
      return {
        title: `Caisse ${r.name}`,
        hint: "Une caisse qui a déjà servi est désactivée au lieu d'être supprimée.",
        canEdit: managesRegisters(ctx),
        canDelete: managesRegisters(ctx),
        fields: [
          { name: "name", label: "Nom de la caisse", type: "text", value: r.name, required: true },
          { name: "isActive", label: "Caisse active", type: "checkbox", value: r.isActive },
        ],
      };
    },
    async save(ctx, id, v) {
      if (!managesRegisters(ctx)) throw refuse();
      const r = await register(ctx, id);
      const name = text(v, "name");
      if (!name) throw new Error("Le nom de la caisse est obligatoire.");
      const isActive = v.isActive === true;
      if (!isActive && (await prisma.cashSession.count({ where: { registerId: r.id, status: "OPEN" } }))) throw new Error("Clôturez d'abord la caisse.");
      await prisma.cashRegister.update({ where: { id: r.id }, data: { name, isActive } });
      await trace(ctx, "update", "cash_register", r.id, `Caisse « ${r.name} » modifiée → « ${name} »`);
      return "Caisse modifiée.";
    },
    async remove(ctx, id) {
      if (!managesRegisters(ctx)) throw refuse();
      const r = await register(ctx, id);
      if (await prisma.cashSession.count({ where: { registerId: r.id, status: "OPEN" } })) throw new Error("Clôturez d'abord la caisse.");
      const used = r._count.sessions > 0;
      if (used) await prisma.cashRegister.update({ where: { id: r.id }, data: { isActive: false } });
      else await prisma.cashRegister.delete({ where: { id: r.id } });
      await trace(ctx, "delete", "cash_register", r.id, `Caisse « ${r.name} » ${used ? "désactivée" : "supprimée"}`);
      return used ? "Caisse désactivée (son historique est conservé)." : "Caisse supprimée.";
    },
  },

  fixedAsset: {
    async load(ctx, id) {
      const a = await asset(ctx, id);
      return {
        title: `Immobilisation ${a.code}`,
        hint: "Le coût et la durée sont liés aux écritures : pour les corriger, supprimez la fiche (avant tout amortissement) et recréez-la.",
        canEdit: editsAssets(ctx),
        canDelete: ctx.can("immobilisations", "delete") || ctx.can("accounting", "delete"),
        fields: [{ name: "label", label: "Désignation", type: "text", value: a.label, required: true }],
      };
    },
    async save(ctx, id, v) {
      if (!editsAssets(ctx)) throw refuse();
      const a = await asset(ctx, id);
      const label = text(v, "label");
      if (!label) throw new Error("La désignation est obligatoire.");
      await prisma.fixedAsset.update({ where: { id: a.id }, data: { label } });
      await trace(ctx, "update", "fixed_asset", a.id, `Immobilisation ${a.code} renommée « ${label} »`);
      return "Immobilisation modifiée.";
    },
    async remove(ctx, id) {
      if (!(ctx.can("immobilisations", "delete") || ctx.can("accounting", "delete"))) throw refuse();
      return removeRecord(scopeOf(ctx), "fixedAsset", id);
    },
  },

  salesRep: {
    async load(ctx, id) {
      const r = await salesRep(ctx, id);
      const agencies = await prisma.agency.findMany({ where: { companyId: ctx.companyId!, id: { in: ctx.agencyIds } }, orderBy: { code: "asc" } });
      return {
        title: `Vendeuse ${r.name}`,
        hint: "Nom, boutique et objectif de vente journalier (HT).",
        canEdit: true,
        canDelete: true,
        fields: [
          { name: "name", label: "Nom complet", type: "text", value: r.name, required: true },
          { name: "phone", label: "Téléphone", type: "text", value: r.phone ?? "" },
          { name: "agencyId", label: "Agence / boutique", type: "select", value: r.agencyId ?? "", options: [{ value: "", label: "Toutes les agences" }, ...agencies.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` }))] },
          { name: "dailyTarget", label: "Objectif journalier (FCFA HT)", type: "number", value: String(r.dailyTarget) },
          { name: "isActive", label: "Vendeuse active", type: "checkbox", value: r.isActive },
        ],
      };
    },
    async save(ctx, id, v) {
      await salesRep(ctx, id);
      const agencyId = text(v, "agencyId");
      if (agencyId && !ctx.agencyIds.includes(agencyId)) throw new Error("Agence hors de votre périmètre.");
      await saveSalesRep(ctx.companyId!, { id, name: text(v, "name"), phone: text(v, "phone"), agencyId: agencyId || null, dailyTarget: positive(v, "dailyTarget", "Objectif"), isActive: v.isActive === true });
      await trace(ctx, "update", "sales_rep", id, `Vendeuse « ${text(v, "name")} » modifiée`);
      return "Vendeuse modifiée.";
    },
    async remove(ctx, id) {
      const r = await salesRep(ctx, id);
      const result = await deleteSalesRep(ctx.companyId!, id);
      await trace(ctx, "delete", "sales_rep", id, `Vendeuse « ${r.name} » ${result === "deleted" ? "supprimée" : "désactivée"}`);
      return result === "deleted" ? "Vendeuse supprimée." : "Vendeuse désactivée (elle a déjà des ventes).";
    },
  },
};

export function recordDef(kind: RecordKind): RecordDef {
  const def = RECORDS[kind];
  if (!def) throw new Error("Fiche non prise en charge.");
  return def;
}
