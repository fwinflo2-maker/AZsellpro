import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, Boxes, Building2,
  Calculator, ClipboardList, FileCheck2, FilePlus2, Landmark, Package,
  Receipt, RotateCcw, ShoppingCart, Store, Users, Wallet,
} from "lucide-react";
import { DocStatus, DocType, TransferStatus } from "@prisma/client";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getWorkspaceHome } from "@/lib/workspaces";
import { prisma } from "@/lib/prisma";
import { fcfa } from "@/lib/format";

export const instant = false;

const QUICK_GROUPS = [
  {
    title: "Gestion commerciale et stocks",
    items: [
      { label: "Achats", href: "/achats", icon: ShoppingCart },
      { label: "Retours fournisseurs", href: "/achats", icon: RotateCcw },
      { label: "Commandes clients", href: "/ventes", icon: ClipboardList },
      { label: "Ventes et factures", href: "/ventes", icon: Receipt },
      { label: "Retours et avoirs", href: "/ventes", icon: ArrowDownLeft },
      { label: "Stock et articles", href: "/stocks", icon: Boxes },
      { label: "Transferts", href: "/stocks", icon: ArrowLeftRight },
      { label: "Inventaires", href: "/inventaires", icon: Package },
      { label: "Clients et fournisseurs", href: "/tiers", icon: Users },
      { label: "Point de vente", href: "/pos", icon: Store },
    ],
  },
  {
    title: "Trésorerie et comptabilité SYSCOHADA",
    items: [
      { label: "Caisse et paiements", href: "/caisses", icon: Wallet },
      { label: "Banque", href: "/banque", icon: Landmark },
      { label: "Encaissements", href: "/caisses", icon: ArrowDownLeft },
      { label: "Décaissements", href: "/caisses", icon: ArrowUpRight },
      { label: "Comptabilité", href: "/comptabilite", icon: Calculator },
      { label: "États SYSCOHADA", href: "/rapports", icon: FileCheck2 },
      { label: "Immobilisations", href: "/immobilisations", icon: Building2 },
      { label: "Fiscalité", href: "/fiscalite", icon: FilePlus2 },
    ],
  },
] as const;

export default async function EspacePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");

  // Le responsable d'agence ouvre son espace d'administration/supervision.
  const home = getWorkspaceHome(ctx);
  if (home.role === "admin") redirect("/administration");
  if (home.role === "dg") redirect("/direction/synthese");
  if (home.role === "resp") redirect("/direction/equipe");

  const agencyIds = scopeAgencyIds(ctx);
  const companyId = ctx.companyId!;
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(startOfDay);
  endOfDay.setDate(endOfDay.getDate() + 1);

  const [salesToday, stock, openOrders, pendingTransfers, receivables, payables, openSessions] = await Promise.all([
    prisma.salesDocument.aggregate({
      where: { companyId, agencyId: { in: agencyIds }, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, issueDate: { gte: startOfDay, lt: endOfDay } },
      _sum: { total: true }, _count: true,
    }),
    prisma.stockLevel.aggregate({ where: { agencyId: { in: agencyIds } }, _sum: { quantity: true } }),
    prisma.salesDocument.count({ where: { companyId, agencyId: { in: agencyIds }, type: DocType.ORDER, status: { in: [DocStatus.DRAFT, DocStatus.VALIDATED] } } }),
    prisma.stockTransfer.count({ where: { companyId, status: { in: [TransferStatus.REQUESTED, TransferStatus.VALIDATED, TransferStatus.SHIPPED] }, OR: [{ sourceId: { in: agencyIds } }, { targetId: { in: agencyIds } }] } }),
    prisma.salesDocument.aggregate({ where: { companyId, agencyId: { in: agencyIds }, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] } }, _sum: { total: true, paidAmount: true } }),
    prisma.supplierInvoice.aggregate({ where: { companyId, agencyId: { in: agencyIds }, status: { in: ["UNPAID", "PARTIAL"] } }, _sum: { total: true, paidAmount: true } }),
    prisma.cashSession.count({ where: { status: "OPEN", register: { agencyId: { in: agencyIds } } } }),
  ]);

  const tiles = [
    { label: "Ventes du jour", value: fcfa(Number(salesToday._sum.total ?? 0), true), note: `${salesToday._count} facture(s)`, icon: Banknote, tone: "green" },
    { label: "Commandes à traiter", value: String(openOrders), note: "Commandes clients ouvertes", icon: ClipboardList, tone: "blue" },
    { label: "Quantité en stock", value: Number(stock._sum.quantity ?? 0).toLocaleString("fr-FR"), note: "Toutes références confondues", icon: Boxes, tone: "violet" },
    { label: "Transferts en cours", value: String(pendingTransfers), note: "À expédier ou réceptionner", icon: ArrowLeftRight, tone: "amber" },
    { label: "Créances clients", value: fcfa(Number(receivables._sum.total ?? 0) - Number(receivables._sum.paidAmount ?? 0), true), note: "Reste à encaisser", icon: ArrowDownLeft, tone: "blue" },
    { label: "Dettes fournisseurs", value: fcfa(Number(payables._sum.total ?? 0) - Number(payables._sum.paidAmount ?? 0), true), note: "Reste à payer", icon: ArrowUpRight, tone: "amber" },
    { label: "Caisses ouvertes", value: String(openSessions), note: "Sessions en cours", icon: Wallet, tone: "green" },
  ];

  return (
    <div className="page-stack erp-home">
      <header className="page-head erp-home-head">
        <div>
          <span className="eyebrow">{ctx.agency ? `${ctx.agency.code} · ${ctx.agency.name}` : "Espace entreprise"}</span>
          <h1>Bonjour {ctx.profile.name}</h1>
          <p>Vos opérations, vos stocks et vos comptes au même endroit.</p>
        </div>
      </header>

      <section className="erp-home-stats" aria-label="Indicateurs de l’agence">
        {tiles.map(({ label, value, note, icon: Icon, tone }) => (
          <article className="erp-stat" key={label}>
            <span className={`erp-stat-icon ${tone}`}><Icon size={19} strokeWidth={1.9} /></span>
            <span className="erp-stat-copy"><small>{label}</small><b>{value}</b><em>{note}</em></span>
          </article>
        ))}
      </section>

      {QUICK_GROUPS.map((group) => (
        <section className="erp-launch-group" key={group.title}>
          <h2>{group.title}</h2>
          <div className="erp-launch-grid">
            {group.items.map(({ label, href, icon: Icon }, index) => (
              <Link key={`${label}-${index}`} href={href} className="erp-launch-item">
                <span className="erp-launch-icon"><Icon size={27} strokeWidth={1.8} /></span>
                <span>{label}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
