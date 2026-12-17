// États et statistiques d'achats de /rapports/etats (groupe « Achats »).
//
// Factures et règlements sont en TTC ; commandes et quantités reçues en HT
// (prix des bons de commande). Les articles reçus viennent des mouvements de
// stock (réceptions, corrections et retours fournisseurs).

import { prisma } from "@/lib/prisma";
import type { ReportParams, ReportResult, ReportRow } from "@/lib/report-builder";

const num = (v: unknown) => Number(v ?? 0);
const round = (v: number) => Math.round(v * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);

const ORDER_STATUS: Record<string, string> = {
  DRAFT: "Brouillon", ORDERED: "Commandée", PARTIALLY_RECEIVED: "Réception partielle",
  RECEIVED: "Réceptionnée", INVOICED: "Facturée", PAID: "Payée", CANCELLED: "Annulée",
};
const INVOICE_STATUS: Record<string, string> = { UNPAID: "Impayée", PARTIAL: "Partielle", PAID: "Payée" };
const METHOD: Record<string, string> = { cash: "Espèces", bank: "Banque", mobile_money: "Mobile money", check: "Chèque" };

function sum(rows: ReportRow[], keys: string[], labelKey: string, label = "Total"): ReportRow {
  const t: ReportRow = { [labelKey]: label };
  for (const k of keys) t[k] = round(rows.reduce((s, r) => s + num(r[k]), 0));
  return t;
}

function range(p: ReportParams) {
  const end = new Date(`${p.au}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { gte: new Date(`${p.du}T00:00:00Z`), lt: end };
}

async function lookups(companyId: string) {
  const [agencies, suppliers] = await Promise.all([
    prisma.agency.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }),
    prisma.supplier.findMany({ where: { companyId }, select: { id: true, name: true } }),
  ]);
  return {
    agency: new Map(agencies.map((a) => [a.id, `${a.code} — ${a.name}`])),
    supplier: new Map(suppliers.map((s) => [s.id, s.name])),
  };
}

const where = (p: ReportParams) => ({
  companyId: p.companyId,
  agencyId: { in: p.agencyIds },
  ...(p.supplierId ? { supplierId: p.supplierId } : {}),
});

const loadInvoices = (p: ReportParams) =>
  prisma.supplierInvoice.findMany({ where: { ...where(p), invoiceDate: range(p) }, orderBy: [{ invoiceDate: "asc" }, { reference: "asc" }] });

const loadOrders = (p: ReportParams) =>
  prisma.purchaseOrder.findMany({ where: { ...where(p), orderDate: range(p) }, include: { lines: true }, orderBy: [{ orderDate: "asc" }, { reference: "asc" }] });

const loadPayments = (p: ReportParams) =>
  prisma.supplierPayment.findMany({
    where: { ...where(p), paidAt: range(p) },
    include: { invoice: { select: { reference: true } } },
    orderBy: { paidAt: "asc" },
  });

/** Commandes engagées : ni brouillons ni annulées. */
const engaged = (status: string) => status !== "DRAFT" && status !== "CANCELLED";

/** Quantités et montants HT reçus par article, retours déduits. */
async function receivedByItem(p: ReportParams) {
  const moves = await prisma.stockMovement.findMany({
    where: {
      companyId: p.companyId, agencyId: { in: p.agencyIds }, reason: { in: ["purchase", "purchase_return"] }, createdAt: range(p),
      ...(p.itemId ? { itemId: p.itemId } : {}), ...(p.categoryId ? { item: { categoryId: p.categoryId } } : {}),
    },
    select: { itemId: true, direction: true, quantity: true, unitCost: true, reason: true, reference: true, item: { select: { sku: true, name: true, categoryId: true, purchasePrice: true } } },
  });

  // Filtre fournisseur : la réception porte la référence de la commande ; le
  // retour porte son numéro de bon, relié à la commande par l'écriture.
  let kept = moves;
  if (p.supplierId) {
    const orders = await prisma.purchaseOrder.findMany({ where: { companyId: p.companyId, supplierId: p.supplierId }, select: { id: true, reference: true } });
    const orderRefs = new Set(orders.map((o) => o.reference));
    const returns = await prisma.journalEntry.findMany({
      where: { companyId: p.companyId, sourceType: "purchase_return", sourceId: { in: orders.map((o) => o.id) } },
      select: { reference: true },
    });
    const returnRefs = new Set(returns.map((r) => r.reference));
    kept = moves.filter((m) => {
      const ref = (m.reference ?? "").split(" · ")[0];
      return m.reason === "purchase" ? orderRefs.has(ref) : returnRefs.has(ref);
    });
  }

  const map = new Map<string, { sku: string; label: string; categoryId: string | null; received: number; returned: number; qty: number; amount: number }>();
  for (const m of kept) {
    const e = map.get(m.itemId) ?? { sku: m.item.sku, label: m.item.name, categoryId: m.item.categoryId, received: 0, returned: 0, qty: 0, amount: 0 };
    const signed = (m.direction === "IN" ? 1 : -1) * num(m.quantity);
    if (m.reason === "purchase_return") e.returned -= signed;
    else e.received += signed;
    e.qty += signed;
    e.amount += signed * num(m.unitCost ?? m.item.purchasePrice);
    map.set(m.itemId, e);
  }
  return [...map.values()];
}

export async function buildPurchaseReport(id: string, p: ReportParams): Promise<ReportResult> {
  switch (id) {
    case "achats-statistiques": {
      const [orders, invoices, payments] = await Promise.all([loadOrders(p), loadInvoices(p), loadPayments(p)]);
      const months = new Map<string, ReportRow>();
      const month = (d: Date) => {
        const key = iso(d).slice(0, 7);
        let r = months.get(key);
        if (!r) {
          r = { key, month: `${key.slice(5)}/${key.slice(0, 4)}`, orders: 0, ordered: 0, invoices: 0, invoiced: 0, paid: 0, rest: 0 };
          months.set(key, r);
        }
        return r;
      };
      for (const o of orders.filter((o) => engaged(o.status))) {
        const r = month(o.orderDate);
        r.orders = num(r.orders) + 1; r.ordered = num(r.ordered) + num(o.total);
      }
      for (const i of invoices) {
        const r = month(i.invoiceDate);
        r.invoices = num(r.invoices) + 1; r.invoiced = num(r.invoiced) + num(i.total); r.rest = num(r.rest) + num(i.total) - num(i.paidAmount);
      }
      for (const x of payments) {
        const r = month(x.paidAt);
        r.paid = num(r.paid) + num(x.amount);
      }
      const rows = [...months.values()].sort((a, b) => String(a.key).localeCompare(String(b.key)));
      return {
        columns: [
          { key: "month", label: "Mois" }, { key: "orders", label: "Commandes", kind: "num" }, { key: "ordered", label: "Commandé HT", kind: "money" },
          { key: "invoices", label: "Factures", kind: "num" }, { key: "invoiced", label: "Facturé TTC", kind: "money" },
          { key: "paid", label: "Réglé sur le mois", kind: "money" }, { key: "rest", label: "Reste dû sur factures", kind: "money" },
        ],
        rows,
        totals: sum(rows, ["orders", "ordered", "invoices", "invoiced", "paid", "rest"], "month"),
      };
    }

    case "achats-fournisseur": {
      const [n, orders, invoices, payments] = await Promise.all([lookups(p.companyId), loadOrders(p), loadInvoices(p), loadPayments(p)]);
      const map = new Map<string, ReportRow>();
      const of = (supplierId: string) => {
        let r = map.get(supplierId);
        if (!r) {
          r = { supplier: n.supplier.get(supplierId) ?? "—", orders: 0, ordered: 0, invoices: 0, invoiced: 0, paid: 0, rest: 0 };
          map.set(supplierId, r);
        }
        return r;
      };
      for (const o of orders.filter((o) => engaged(o.status))) {
        const r = of(o.supplierId);
        r.orders = num(r.orders) + 1; r.ordered = num(r.ordered) + num(o.total);
      }
      for (const i of invoices) {
        const r = of(i.supplierId);
        r.invoices = num(r.invoices) + 1; r.invoiced = num(r.invoiced) + num(i.total); r.rest = num(r.rest) + num(i.total) - num(i.paidAmount);
      }
      for (const x of payments) {
        const r = of(x.supplierId);
        r.paid = num(r.paid) + num(x.amount);
      }
      const all = invoices.reduce((s, i) => s + num(i.total), 0);
      const rows = [...map.values()]
        .map((r): ReportRow => ({ ...r, share: all ? round((num(r.invoiced) / all) * 100) : null }))
        .sort((a, b) => num(b.invoiced) - num(a.invoiced) || num(b.ordered) - num(a.ordered));
      return {
        columns: [
          { key: "supplier", label: "Fournisseur", wrap: true }, { key: "orders", label: "Commandes", kind: "num" }, { key: "ordered", label: "Commandé HT", kind: "money" },
          { key: "invoices", label: "Factures", kind: "num" }, { key: "invoiced", label: "Facturé TTC", kind: "money" }, { key: "share", label: "Part", kind: "pct" },
          { key: "paid", label: "Réglé", kind: "money" }, { key: "rest", label: "Reste dû", kind: "money" },
        ],
        rows,
        totals: sum(rows, ["orders", "ordered", "invoices", "invoiced", "paid", "rest"], "supplier"),
      };
    }

    case "achats-article":
    case "achats-categorie": {
      const [items, categories] = await Promise.all([
        receivedByItem(p),
        prisma.itemCategory.findMany({ where: { companyId: p.companyId }, select: { id: true, name: true } }),
      ]);
      const category = new Map(categories.map((c) => [c.id, c.name]));
      const nameOf = (categoryId: string | null) => (categoryId ? category.get(categoryId) ?? "—" : "Sans catégorie");
      if (id === "achats-categorie") {
        const map = new Map<string, ReportRow>();
        for (const i of items) {
          const key = i.categoryId ?? "-";
          const r = map.get(key) ?? { label: nameOf(i.categoryId), items: 0, qty: 0, amount: 0 };
          r.items = num(r.items) + 1; r.qty = num(r.qty) + i.qty; r.amount = num(r.amount) + i.amount;
          map.set(key, r);
        }
        const all = items.reduce((s, i) => s + i.amount, 0);
        const rows = [...map.values()]
          .map((r): ReportRow => ({ ...r, amount: round(num(r.amount)), share: all ? round((num(r.amount) / all) * 100) : null }))
          .sort((a, b) => num(b.amount) - num(a.amount));
        return {
          columns: [
            { key: "label", label: "Catégorie" }, { key: "items", label: "Articles", kind: "num" }, { key: "qty", label: "Quantité", kind: "num" },
            { key: "amount", label: "Montant HT", kind: "money" }, { key: "share", label: "Part", kind: "pct" },
          ],
          rows,
          totals: sum(rows, ["items", "qty", "amount"], "label"),
          note: "Quantités reçues sur la période, retours fournisseurs déduits.",
        };
      }
      const rows: ReportRow[] = items
        .map((i) => ({
          sku: i.sku, label: i.label, category: nameOf(i.categoryId), received: i.received, returned: i.returned, qty: i.qty,
          pu: i.qty ? round(i.amount / i.qty) : 0, amount: round(i.amount),
        }))
        .sort((a, b) => b.amount - a.amount);
      return {
        columns: [
          { key: "sku", label: "Référence" }, { key: "label", label: "Libellé", wrap: true }, { key: "category", label: "Catégorie" },
          { key: "received", label: "Reçu", kind: "num" }, { key: "returned", label: "Retourné", kind: "num" }, { key: "qty", label: "Net", kind: "num" },
          { key: "pu", label: "Coût moyen", kind: "money" }, { key: "amount", label: "Montant HT", kind: "money" },
        ],
        rows,
        totals: sum(rows, ["received", "returned", "qty", "amount"], "sku"),
        note: "Quantités reçues sur la période, retours fournisseurs déduits.",
      };
    }

    case "journal-achats": {
      const [n, invoices] = await Promise.all([lookups(p.companyId), loadInvoices(p)]);
      const rows: ReportRow[] = invoices.map((i) => ({
        date: iso(i.invoiceDate), piece: i.reference, supplier: n.supplier.get(i.supplierId) ?? "—", agency: n.agency.get(i.agencyId) ?? "—",
        due: i.dueDate ? iso(i.dueDate) : "", ttc: num(i.total), paid: num(i.paidAmount), rest: round(num(i.total) - num(i.paidAmount)),
        status: INVOICE_STATUS[i.status] ?? i.status,
      }));
      return {
        columns: [
          { key: "date", label: "Date", kind: "date" }, { key: "piece", label: "Pièce" }, { key: "supplier", label: "Fournisseur", wrap: true }, { key: "agency", label: "Agence" },
          { key: "due", label: "Échéance", kind: "date" }, { key: "ttc", label: "TTC", kind: "money" }, { key: "paid", label: "Réglé", kind: "money" }, { key: "rest", label: "Reste dû", kind: "money" }, { key: "status", label: "Statut" },
        ],
        rows,
        totals: sum(rows, ["ttc", "paid", "rest"], "date"),
      };
    }

    case "commandes-fournisseurs": {
      const [n, orders] = await Promise.all([lookups(p.companyId), loadOrders(p)]);
      const rows: ReportRow[] = orders.map((o) => ({
        date: iso(o.orderDate), piece: o.reference, supplier: n.supplier.get(o.supplierId) ?? "—", agency: n.agency.get(o.agencyId) ?? "—",
        status: ORDER_STATUS[o.status] ?? o.status,
        qty: o.lines.reduce((s, l) => s + num(l.quantity), 0), received: o.lines.reduce((s, l) => s + num(l.received), 0),
        ht: num(o.total),
      }));
      return {
        columns: [
          { key: "date", label: "Date", kind: "date" }, { key: "piece", label: "N°" }, { key: "supplier", label: "Fournisseur", wrap: true }, { key: "agency", label: "Agence" },
          { key: "status", label: "Statut" }, { key: "qty", label: "Qté commandée", kind: "num" }, { key: "received", label: "Qté reçue", kind: "num" }, { key: "ht", label: "Montant HT", kind: "money" },
        ],
        rows,
        totals: sum(rows.filter((r) => r.status !== ORDER_STATUS.CANCELLED), ["qty", "received", "ht"], "date", "Total (hors annulées)"),
      };
    }

    case "reglements-fournisseurs": {
      const [n, payments] = await Promise.all([lookups(p.companyId), loadPayments(p)]);
      const rows: ReportRow[] = payments.map((x) => ({
        date: iso(x.paidAt), supplier: n.supplier.get(x.supplierId) ?? "—", invoice: x.invoice?.reference ?? "—", agency: n.agency.get(x.agencyId) ?? "—",
        method: METHOD[x.method] ?? x.method, ref: x.reference ?? "", amount: num(x.amount),
      }));
      return {
        columns: [
          { key: "date", label: "Date", kind: "date" }, { key: "supplier", label: "Fournisseur", wrap: true }, { key: "invoice", label: "Facture" }, { key: "agency", label: "Agence" },
          { key: "method", label: "Mode" }, { key: "ref", label: "Référence" }, { key: "amount", label: "Montant", kind: "money" },
        ],
        rows,
        totals: sum(rows, ["amount"], "date"),
      };
    }
  }
  return { columns: [], rows: [] };
}
