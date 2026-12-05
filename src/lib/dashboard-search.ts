import { DocType } from "@prisma/client";

import { prisma } from "@/lib/prisma";

/**
 * Recherche globale du tableau de bord — version généralisée de la recherche
 * « IMEI History » de l'accueil ERP GePhone. Aucune techno/produit n'est
 * privilégié : la recherche porte sur les articles (stock), les tiers
 * (clients / fournisseurs) et les documents commerciaux.
 *
 * Le périmètre (agences) et les droits sont appliqués côté serveur.
 */

export type SearchScope = "all" | "stock" | "clients" | "fournisseurs" | "documents";

export const SEARCH_SCOPES: { key: SearchScope; label: string }[] = [
  { key: "stock", label: "Stock" },
  { key: "clients", label: "Clients" },
  { key: "fournisseurs", label: "Fournisseurs" },
  { key: "documents", label: "Documents" },
];

export interface SearchHit {
  kind: "stock" | "client" | "fournisseur" | "document";
  title: string;
  subtitle: string;
  meta?: string;
  href: string;
}

export interface SearchOptions {
  companyId: string;
  agencyIds: string[];
  scope: SearchScope;
  query: string;
  limit?: number;
}

export async function globalSearch(opts: SearchOptions): Promise<SearchHit[]> {
  const q = opts.query.trim();
  if (q.length < 2) return [];
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const like = { contains: q, mode: "insensitive" as const };
  const hits: SearchHit[] = [];

  const wantStock = opts.scope === "all" || opts.scope === "stock";
  const wantClients = opts.scope === "all" || opts.scope === "clients";
  const wantFournisseurs = opts.scope === "all" || opts.scope === "fournisseurs";
  const wantDocuments = opts.scope === "all" || opts.scope === "documents";

  const [items, customers, suppliers, docs] = await Promise.all([
    wantStock
      ? prisma.stockLevel.findMany({
          where: {
            agencyId: { in: opts.agencyIds },
            OR: [{ item: { name: like } }, { item: { sku: like } }, { item: { barcode: like } }],
          },
          include: { item: { select: { name: true, sku: true, barcode: true, purchasePrice: true, salePrice: true } }, agency: { select: { code: true, name: true } } },
          take: limit,
        })
      : Promise.resolve([]),
    wantClients
      ? prisma.customer.findMany({
          where: { companyId: opts.companyId, OR: [{ name: like }, { code: like }, { phone: like }, { email: like }] },
          select: { id: true, name: true, code: true, phone: true },
          take: limit,
        })
      : Promise.resolve([]),
    wantFournisseurs
      ? prisma.supplier.findMany({
          where: { companyId: opts.companyId, OR: [{ name: like }, { code: like }, { phone: like }, { email: like }] },
          select: { id: true, name: true, code: true, phone: true },
          take: limit,
        })
      : Promise.resolve([]),
    wantDocuments
      ? prisma.salesDocument.findMany({
          where: {
            companyId: opts.companyId,
            agencyId: { in: opts.agencyIds },
            OR: [{ reference: like }, { customer: { name: like } }],
          },
          include: { customer: { select: { name: true } }, agency: { select: { code: true } } },
          orderBy: { createdAt: "desc" },
          take: limit,
        })
      : Promise.resolve([]),
  ]);

  for (const l of items) {
    hits.push({
      kind: "stock",
      title: l.item.name,
      subtitle: `${l.item.sku}${l.item.barcode ? ` · ${l.item.barcode}` : ""}`,
      meta: `${l.agency.code} · ${Number(l.quantity)} en stock`,
      href: "/stocks",
    });
  }
  for (const c of customers) {
    hits.push({
      kind: "client",
      title: c.name,
      subtitle: `${c.code}${c.phone ? ` · ${c.phone}` : ""}`,
      meta: "Client",
      href: "/tiers",
    });
  }
  for (const s of suppliers) {
    hits.push({
      kind: "fournisseur",
      title: s.name,
      subtitle: `${s.code}${s.phone ? ` · ${s.phone}` : ""}`,
      meta: "Fournisseur",
      href: "/tiers",
    });
  }
  for (const d of docs) {
    hits.push({
      kind: "document",
      title: `${d.reference} — ${d.customer.name}`,
      subtitle: `${d.type} · ${d.agency.code}`,
      meta: d.type === DocType.INVOICE ? "Facture" : d.type,
      href: d.type === DocType.INVOICE ? "/ventes" : "/ventes",
    });
  }

  return hits.slice(0, limit * 2);
}
