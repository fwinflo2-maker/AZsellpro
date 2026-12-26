import { prisma } from "@/lib/prisma";
import { DocStatus, DocType, PurchaseStatus, TransferStatus } from "@prisma/client";
import type { SessionContext } from "@/lib/session";
import { scopeAgencyIds } from "@/lib/session";
import { getSupervision, resolvePeriod } from "@/lib/supervision";
import { fcfa } from "@/lib/format";
import { hiddenRole, hiddenUser, visibleAudit } from "@/lib/principal-admin";

/**
 * Espaces de travail par profil (Prompts 2-8) : chaque rôle reçoit ses propres
 * indicateurs et files de travail, toujours bornés à son périmètre d'agences.
 * Toutes les données proviennent de Prisma — aucune donnée de démonstration.
 */

export type WorkspaceRole =
  | "admin" | "dg" | "resp" | "compta" | "caisse" | "stock" | "acheteur" | "commercial" | "generic";

export interface KpiCell { label: string; value: number | string; sub?: string; icon: string; tone: string; money?: boolean }
export interface TableCell { text: string; pill?: "green" | "amber" | "red" | "blue" | "gray" }
export interface WorkspaceTable { title: string; href?: string; headLink?: string; columns: string[]; rows: TableCell[][]; empty?: string }
export interface WorkspaceAlert { tone: "red" | "amber" | "blue" | "green"; title: string; sub?: string }

export type WorkspaceChart =
  | { kind: "area"; title: string; caption?: string; data: { label: string; ventes: number; achats: number }[] }
  | { kind: "donut"; title: string; caption?: string; data: { label: string; value: number; share: number }[] }
  | { kind: "hbars"; title: string; caption?: string; money?: boolean; rows: { name: string; value: number; tone?: "green" | "red" | "blue" }[] };

export interface WorkspaceData {
  role: WorkspaceRole;
  title: string;
  subtitle: string;
  agencyLabel?: string;
  kpis: KpiCell[];
  charts?: WorkspaceChart[];
  tables: WorkspaceTable[];
  alerts: WorkspaceAlert[];
  links: { href: string; label: string }[];
}

const num = (v: unknown) => Number(v ?? 0);

function detectRole(label: string): WorkspaceRole {
  // Sans accents : « Caissière » doit être reconnue comme « caissier ».
  const l = label.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'");
  if (l.includes("administrateur principal")) return "dg";
  if (l.includes("admin")) return "admin";
  if (l.includes("coordinateur")) return "dg";
  if (l.includes("directeur d'agence") || l.includes("responsable d'agence")) return "resp";
  if (l.includes("directeur") || l.includes("dg")) return "dg";
  if (l.includes("responsable")) return "resp";
  if (l.includes("comptable") || l.includes("compta")) return "compta";
  if (l.includes("caissi") || l.includes("caisse")) return "caisse";
  if (l.includes("stock") || l.includes("gestionnaire")) return "stock";
  if (l.includes("acheteur")) return "acheteur";
  if (l.includes("commercial")) return "commercial";
  return "generic";
}

const WORKSPACE_HOME_TITLES: Record<WorkspaceRole, string> = {
  admin: "Espace Administrateur",
  dg: "Espace Directeur général",
  resp: "Espace Responsable d'agence",
  compta: "Espace Comptable",
  caisse: "Espace Caissier",
  stock: "Espace Gestionnaire de stock",
  acheteur: "Espace Acheteur",
  commercial: "Espace Commercial",
  generic: "Mon espace",
};

export function getWorkspaceHome(ctx: SessionContext): { role: WorkspaceRole; title: string } {
  const role = detectRole(ctx.profile.roleLabel);
  return { role, title: WORKSPACE_HOME_TITLES[role] };
}

export async function getWorkspace(ctx: SessionContext): Promise<WorkspaceData> {
  const role = detectRole(ctx.profile.roleLabel);
  const companyId = ctx.companyId!;
  const agencyIds = scopeAgencyIds(ctx);
  const userId = ctx.dbUser?.id ?? null;
  const period = resolvePeriod("month");
  const inPeriod = { gte: period.from, lt: period.to };
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const agencyLabel = ctx.agency ? `${ctx.agency.code} — ${ctx.agency.name}` : undefined;
  const base = { role, agencyLabel, alerts: [] as WorkspaceAlert[], links: [] as WorkspaceData["links"] };

  switch (role) {
    case "admin": return workspaceAdmin(ctx, companyId, agencyIds, base);
    case "dg": return workspaceDG(ctx, companyId, agencyIds, period, base);
    case "resp": return workspaceResp(ctx, companyId, agencyIds, userId, inPeriod, period, base);
    case "compta": return workspaceCompta(ctx, companyId, agencyIds, inPeriod, base);
    case "caisse": return workspaceCaisse(ctx, companyId, agencyIds, today, base);
    case "stock": return workspaceStock(ctx, companyId, agencyIds, today, base);
    case "acheteur": return workspaceAcheteur(ctx, companyId, agencyIds, inPeriod, base);
    case "commercial": return workspaceCommercial(ctx, companyId, agencyIds, userId, inPeriod, base);
    default: return workspaceGeneric(ctx, companyId, agencyIds, inPeriod, base);
  }
}

type Base = Omit<WorkspaceData, "title" | "subtitle" | "kpis" | "tables">;

function head(role: WorkspaceRole, title: string, subtitle: string, base: Base) {
  return { ...base, role, title, subtitle };
}

// ─── Administrateur ──────────────────────────────────────────────────────────

async function workspaceAdmin(ctx: SessionContext, companyId: string, agencyIds: string[], base: Base): Promise<WorkspaceData> {
  const since24h = new Date(Date.now() - 24 * 3600 * 1000);
  const audit = await visibleAudit(companyId);
  const [users, agencies, roles, failedLogins, pendingDocs, pendingTransfers, pendingOrders, openSessions, audits, notifications, userRows] = await Promise.all([
    prisma.user.count({ where: { companyId, isActive: true, ...hiddenUser } }),
    prisma.agency.count({ where: { companyId, isActive: true } }),
    prisma.role.count({ where: { OR: [{ companyId }, { companyId: null }], ...hiddenRole } }),
    prisma.auditLog.count({ where: { companyId, action: "login_failed", createdAt: { gte: since24h }, ...audit } }),
    prisma.salesDocument.count({ where: { companyId, status: DocStatus.DRAFT, agencyId: { in: agencyIds } } }),
    prisma.stockTransfer.count({ where: { companyId, status: { in: [TransferStatus.REQUESTED, TransferStatus.VALIDATED, TransferStatus.SHIPPED] } } }),
    prisma.purchaseOrder.count({ where: { companyId, status: { in: [PurchaseStatus.DRAFT, PurchaseStatus.ORDERED, PurchaseStatus.PARTIALLY_RECEIVED] }, agencyId: { in: agencyIds } } }),
    prisma.cashSession.count({ where: { status: "OPEN", register: { agencyId: { in: agencyIds } } } }),
    prisma.auditLog.findMany({ where: { companyId, ...audit }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.notification.count({ where: { companyId, readAt: null } }),
    prisma.user.findMany({ where: { companyId }, select: { id: true, name: true } }),
  ]);
  const userName = new Map(userRows.map((u) => [u.id, u.name]));

  return {
    ...head("admin", "Espace Administrateur", "Santé de la plateforme, utilisateurs, droits et journal d'audit.", base),
    kpis: [
      { label: "Utilisateurs actifs", value: users, icon: "users", tone: "#4f46e5" },
      { label: "Agences & sites", value: agencies, icon: "building", tone: "#6d4fc2" },
      { label: "Rôles configurés", value: roles, icon: "shield", tone: "#0e9384" },
      { label: "Échecs de connexion 24 h", value: failedLogins, icon: "alert", tone: failedLogins > 0 ? "#dc2626" : "#12805c" },
      { label: "Opérations en attente", value: pendingDocs + pendingTransfers + pendingOrders + openSessions, icon: "clock", tone: "#b45309" },
      { label: "Notifications non lues", value: notifications, icon: "bell", tone: "#334155" },
    ],
    tables: [{
      title: "Journal d'audit — derniers événements", href: "/administration", headLink: "Journal complet →",
      columns: ["Date", "Utilisateur", "Action", "Entité", "Détail"],
      rows: audits.map((a) => [
        { text: a.createdAt.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) },
        { text: (a.userId && userName.get(a.userId)) ?? "Système" },
        { text: a.action, pill: a.action === "login_failed" ? "red" : "gray" },
        { text: a.entity ?? "—" },
        { text: a.detail ?? "" },
      ]),
      empty: "Aucun événement enregistré.",
    }],
    alerts: [
      ...(failedLogins > 0 ? [{ tone: "red" as const, title: `${failedLogins} échec(s) de connexion sur 24 h`, sub: "Vérifier le journal d'audit pour les tentatives suspectes." }] : []),
      { tone: "blue", title: `${pendingDocs + pendingTransfers + pendingOrders + openSessions} opération(s) en attente`, sub: "Brouillons, transferts, commandes et caisses ouvertes." },
    ],
    links: [
      { href: "/administration", label: "Administration" },
      { href: "/validation", label: "Centre de validation" },
      { href: "/notifications", label: "Notifications" },
    ],
  };
}

// ─── Directeur général ───────────────────────────────────────────────────────

async function workspaceDG(ctx: SessionContext, companyId: string, agencyIds: string[], period: ReturnType<typeof resolvePeriod>, base: Base): Promise<WorkspaceData> {
  const inPeriod = { gte: period.from, lt: period.to };
  const [caAgg, encAgg, payAgg, receivableAgg, payableAgg, treasuryAgg, pendingDocs, overdue, agencies, caByAgencyRows, sup] = await Promise.all([
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds }, issueDate: inPeriod },
      _sum: { total: true }, _count: true,
    }),
    prisma.customerPayment.aggregate({ where: { companyId, agencyId: { in: agencyIds }, paidAt: inPeriod }, _sum: { amount: true }, _count: true }),
    prisma.supplierInvoice.aggregate({ where: { companyId, agencyId: { in: agencyIds }, invoiceDate: inPeriod }, _sum: { total: true }, _count: true }),
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, agencyId: { in: agencyIds } },
      _sum: { total: true, paidAmount: true },
    }),
    prisma.supplierInvoice.aggregate({ where: { companyId, agencyId: { in: agencyIds }, status: { in: ["UNPAID", "PARTIAL"] } }, _sum: { total: true, paidAmount: true } }),
    prisma.bankAccount.aggregate({ where: { companyId, isActive: true, OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] }, _sum: { balance: true } }),
    Promise.all([
      prisma.salesDocument.count({ where: { companyId, status: DocStatus.DRAFT, agencyId: { in: agencyIds } } }),
      prisma.stockTransfer.count({ where: { companyId, status: { in: [TransferStatus.REQUESTED, TransferStatus.SHIPPED] } } }),
      prisma.purchaseOrder.count({ where: { companyId, status: { in: [PurchaseStatus.DRAFT, PurchaseStatus.ORDERED] } } }),
    ]).then(([a, b, c]) => a + b + c),
    prisma.salesDocument.findMany({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, agencyId: { in: agencyIds }, dueDate: { lt: new Date() } },
      include: { customer: { select: { name: true } }, agency: { select: { code: true } } },
      orderBy: { dueDate: "asc" }, take: 8,
    }),
    prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } }),
    prisma.salesDocument.groupBy({
      by: ["agencyId"],
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds }, issueDate: inPeriod },
      _sum: { total: true }, _count: true,
    }),
    // Supervision : marge, top articles, séries et répartition par agence
    getSupervision(companyId, { agencyIds, period: "month" }),
  ]);

  const receivable = num(receivableAgg._sum.total) - num(receivableAgg._sum.paidAmount);
  const payable = num(payableAgg._sum.total) - num(payableAgg._sum.paidAmount);
  const agencyName = new Map(agencies.map((a) => [a.id, a]));
  const margeByCode = new Map(sup.resultByAgency.map((r) => [r.code, r.marge]));

  return {
    ...head("dg", "Espace Directeur général", `Résultats consolidés — ${period.label}.`, base),
    kpis: [
      { label: "Chiffre d'affaires", value: num(caAgg._sum.total), money: true, sub: `${caAgg._count} facture(s)${sup.variations.ca != null ? ` · ${sup.variations.ca > 0 ? "+" : ""}${sup.variations.ca} % vs préc.` : ""}`, icon: "trend", tone: "#4f46e5" },
      { label: "Marge commerciale", value: sup.kpis.marge, money: true, sub: "CA − coût des ventes", icon: "scale", tone: "#12b886" },
      { label: "Encaissements", value: num(encAgg._sum.amount), money: true, sub: `${encAgg._count} règlement(s)`, icon: "cash", tone: "#0e9384" },
      { label: "Achats", value: num(payAgg._sum.total), money: true, sub: `${payAgg._count} facture(s)`, icon: "cart", tone: "#6d4fc2" },
      { label: "Créances clients", value: receivable, money: true, icon: "receipt", tone: "#b45309" },
      { label: "Dettes fournisseurs", value: payable, money: true, icon: "wallet", tone: "#c2410c" },
      { label: "Trésorerie bancaire", value: num(treasuryAgg._sum.balance), money: true, icon: "bank", tone: "#12805c" },
      { label: "Opérations en attente", value: pendingDocs, icon: "clock", tone: "#dc2626" },
    ],
    charts: [
      { kind: "area", title: "Ventes et achats", caption: "6 derniers mois — millions de FCFA", data: sup.monthlySeries },
      {
        kind: "donut", title: "CA par agence", caption: period.label,
        data: sup.caByAgency.map((a) => ({ label: `${a.code} — ${a.name}`, value: a.value, share: a.share })),
      },
      {
        kind: "hbars", title: "Résultat par agence", caption: "Marge commerciale — CA moins coût des ventes", money: true,
        rows: sup.resultByAgency.map((r) => ({ name: `${r.code} — ${r.name}`, value: r.marge, tone: r.marge < 0 ? "red" as const : "green" as const })),
      },
    ],
    tables: [
      {
        title: "Performance par agence", href: "/dashboard",
        columns: ["Agence", "Factures", "CA période", "Marge"],
        rows: [...caByAgencyRows]
          .sort((x, y) => num(y._sum.total) - num(x._sum.total))
          .map((r) => {
            const a = agencyName.get(r.agencyId);
            const code = a?.code ?? "";
            const marge = margeByCode.get(code);
            return [
              { text: a ? `${a.code} — ${a.name}` : r.agencyId },
              { text: String(r._count) },
              { text: fcfa(num(r._sum.total), true) },
              { text: marge == null ? "—" : `${marge < 0 ? "−" : ""}${fcfa(Math.abs(marge), true)}`, pill: marge == null ? undefined : marge < 0 ? "red" : "green" },
            ];
          }),
        empty: "Aucune vente sur la période.",
      },
      {
        title: "Articles les plus vendus", href: "/dashboard",
        columns: ["Article", "Quantité", "CA", "Marge"],
        rows: sup.topItems.slice(0, 6).map((t) => [
          { text: t.name },
          { text: String(t.quantity) },
          { text: fcfa(t.total, true) },
          { text: `${t.marge < 0 ? "−" : ""}${fcfa(Math.abs(t.marge), true)}`, pill: t.marge < 0 ? "red" : "green" },
        ]),
        empty: "Aucune vente sur la période.",
      },
      {
        title: "Factures clients échues impayées", href: "/ventes", headLink: "Toutes les factures →",
        columns: ["Référence", "Client", "Agence", "Échéance", "Reste dû"],
        rows: overdue.map((d) => [
          { text: d.reference },
          { text: d.customer.name },
          { text: d.agency.code },
          { text: d.dueDate!.toLocaleDateString("fr-FR") },
          { text: String(Math.round(num(d.total) - num(d.paidAmount))), pill: "amber" },
        ]),
        empty: "Aucune facture échue impayée.",
      },
    ],
    alerts: overdue.length > 0
      ? [{ tone: "amber", title: `${overdue.length} facture(s) client échue(s) impayée(s)`, sub: `Total dû : ${Math.round(overdue.reduce((s, d) => s + num(d.total) - num(d.paidAmount), 0)).toLocaleString("fr-FR")} FCFA` }]
      : [{ tone: "green", title: "Aucune facture client échue impayée", sub: "Le portefeuille clients est à jour." }],
    links: [
      { href: "/dashboard", label: "Supervision centrale" },
      { href: "/validation", label: "Validations" },
      { href: "/rapports", label: "Rapports" },
    ],
  };
}

// ─── Responsable d'agence ────────────────────────────────────────────────────

async function workspaceResp(ctx: SessionContext, companyId: string, agencyIds: string[], userId: string | null, inPeriod: { gte: Date; lt: Date }, period: ReturnType<typeof resolvePeriod>, base: Base): Promise<WorkspaceData> {
  const [caAgg, encAgg, pendingDocs, pendingTransfers, pendingOrders, openSessions, lastClose, ruptures, sousSeuil, overdue, recentDocs] = await Promise.all([
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds }, issueDate: inPeriod },
      _sum: { total: true }, _count: true,
    }),
    prisma.customerPayment.aggregate({ where: { companyId, agencyId: { in: agencyIds }, paidAt: inPeriod }, _sum: { amount: true } }),
    prisma.salesDocument.count({ where: { companyId, status: DocStatus.DRAFT, agencyId: { in: agencyIds } } }),
    prisma.stockTransfer.count({ where: { companyId, status: { in: [TransferStatus.REQUESTED, TransferStatus.VALIDATED] }, OR: [{ sourceId: { in: agencyIds } }, { targetId: { in: agencyIds } }] } }),
    prisma.purchaseOrder.count({ where: { companyId, agencyId: { in: agencyIds }, status: { in: [PurchaseStatus.DRAFT, PurchaseStatus.ORDERED, PurchaseStatus.PARTIALLY_RECEIVED] } } }),
    prisma.cashSession.count({ where: { status: "OPEN", register: { agencyId: { in: agencyIds } } } }),
    prisma.cashSession.findFirst({
      where: { status: "CLOSED", register: { agencyId: { in: agencyIds } } },
      orderBy: { closedAt: "desc" },
      include: { register: { select: { code: true, agency: { select: { code: true } } } } },
    }),
    prisma.stockLevel.count({ where: { agencyId: { in: agencyIds }, quantity: { lte: 0 }, item: { type: "PRODUCT" } } }),
    prisma.stockLevel.findMany({
      where: { agencyId: { in: agencyIds }, quantity: { gt: 0 }, item: { type: "PRODUCT" } },
      include: { item: { select: { minStock: true } }, agency: { select: { code: true } } },
      take: 500,
    }).then((rows) => rows.filter((l) => num(l.quantity) <= num(l.item.minStock)).length),
    prisma.salesDocument.findMany({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, agencyId: { in: agencyIds }, dueDate: { lt: new Date() } },
      include: { customer: { select: { name: true } } }, orderBy: { dueDate: "asc" }, take: 8,
    }),
    prisma.salesDocument.findMany({
      where: { companyId, agencyId: { in: agencyIds } },
      include: { customer: { select: { name: true } }, agency: { select: { code: true } } },
      orderBy: { createdAt: "desc" }, take: 8,
    }),
  ]);

  const variance = lastClose?.variance != null ? num(lastClose.variance) : null;

  return {
    ...head("resp", "Espace Responsable d'agence", `Pilotage de ${base.agencyLabel ?? "votre agence"} — ${period.label}.`, base),
    kpis: [
      { label: "Chiffre d'affaires", value: num(caAgg._sum.total), money: true, sub: `${caAgg._count} facture(s)`, icon: "trend", tone: "#4f46e5" },
      { label: "Encaissements", value: num(encAgg._sum.amount), money: true, icon: "cash", tone: "#0e9384" },
      { label: "Documents à traiter", value: pendingDocs + pendingTransfers + pendingOrders, icon: "clock", tone: "#b45309" },
      { label: "Caisses ouvertes", value: openSessions, icon: "wallet", tone: openSessions > 0 ? "#12805c" : "#334155" },
      { label: "Ruptures / sous seuil", value: `${ruptures} / ${sousSeuil}`, icon: "package", tone: ruptures > 0 ? "#dc2626" : "#b45309" },
      { label: "Écart dernière clôture", value: variance == null ? "—" : Math.abs(variance), money: variance != null, icon: "alert", tone: variance != null && variance !== 0 ? "#dc2626" : "#12805c" },
    ],
    tables: [
      {
        title: "Factures clients échues impayées", href: "/ventes", headLink: "Facturation →",
        columns: ["Référence", "Client", "Échéance", "Reste dû"],
        rows: overdue.map((d) => [
          { text: d.reference }, { text: d.customer.name },
          { text: d.dueDate!.toLocaleDateString("fr-FR") },
          { text: String(Math.round(num(d.total) - num(d.paidAmount))), pill: "amber" },
        ]),
        empty: "Aucune facture échue impayée.",
      },
      {
        title: "Documents récents", href: "/ventes",
        columns: ["Référence", "Type", "Client", "Agence", "Statut", "Montant"],
        rows: recentDocs.map((d) => [
          { text: d.reference }, { text: d.type }, { text: d.customer.name }, { text: d.agency.code },
          { text: d.status, pill: d.status === DocStatus.DRAFT ? "amber" : d.status === DocStatus.PAID ? "green" : "blue" },
          { text: String(Math.round(num(d.total))) },
        ]),
        empty: "Aucun document.",
      },
    ],
    alerts: [
      ...(ruptures > 0 ? [{ tone: "red" as const, title: `${ruptures} article(s) en rupture`, sub: "Réapprovisionnement à programmer." }] : []),
      ...(pendingTransfers > 0 ? [{ tone: "amber" as const, title: `${pendingTransfers} transfert(s) en attente`, sub: "Demandes à examiner ou réceptions à confirmer." }] : []),
      ...(variance != null && variance !== 0 ? [{ tone: "amber" as const, title: `Écart de caisse ${variance > 0 ? "positif" : "négatif"} : ${Math.abs(variance).toLocaleString("fr-FR")} FCFA`, sub: "Dernière clôture — justification à fournir." }] : []),
      ...(openSessions === 0 ? [{ tone: "blue" as const, title: "Aucune caisse ouverte", sub: "Le caissier doit ouvrir sa session pour encaisser." }] : []),
    ],
    links: [
      { href: "/validation", label: "Validations" },
      { href: "/caisses", label: "Caisses" },
      { href: "/stocks", label: "Stocks" },
      { href: "/ventes", label: "Ventes" },
    ],
  };
}

// ─── Comptable ───────────────────────────────────────────────────────────────

async function workspaceCompta(ctx: SessionContext, companyId: string, agencyIds: string[], inPeriod: { gte: Date; lt: Date }, base: Base): Promise<WorkspaceData> {
  const [entriesCount, unposted, recentEntries, supplierUnpaidAgg, customerReceivableAgg, bankAccounts, caUnpaid, taxCollected] = await Promise.all([
    prisma.journalEntry.count({ where: { companyId, entryDate: inPeriod } }),
    prisma.journalEntry.count({ where: { companyId, isPosted: false } }),
    prisma.journalEntry.findMany({
      where: { companyId },
      include: { journal: { select: { code: true, label: true } }, lines: { include: { account: { select: { code: true, label: true } } } } },
      orderBy: { entryDate: "desc" }, take: 10,
    }),
    prisma.supplierInvoice.aggregate({
      where: { companyId, agencyId: { in: agencyIds }, status: { in: ["UNPAID", "PARTIAL"] } },
      _sum: { total: true, paidAmount: true }, _count: true,
    }),
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, agencyId: { in: agencyIds } },
      _sum: { total: true, paidAmount: true }, _count: true,
    }),
    prisma.bankAccount.findMany({ where: { companyId, isActive: true }, select: { name: true, bankName: true, balance: true }, orderBy: { name: "asc" } }),
    prisma.supplierInvoice.findMany({
      where: { companyId, agencyId: { in: agencyIds }, status: { in: ["UNPAID", "PARTIAL"] } },
      include: { supplier: { select: { name: true } } },
      orderBy: { dueDate: "asc" }, take: 8,
    }),
    prisma.journalEntryLine.aggregate({
      where: { entry: { companyId, entryDate: inPeriod }, account: { code: { startsWith: "443" } } },
      _sum: { credit: true },
    }),
  ]);

  const payable = num(supplierUnpaidAgg._sum.total) - num(supplierUnpaidAgg._sum.paidAmount);
  const receivable = num(customerReceivableAgg._sum.total) - num(customerReceivableAgg._sum.paidAmount);

  return {
    ...head("compta", "Espace Comptable", "Écritures SYSCOHADA, comptes tiers, banque et fiscalité.", base),
    kpis: [
      { label: "Écritures du mois", value: entriesCount, icon: "book", tone: "#4f46e5" },
      { label: "Écritures non comptabilisées", value: unposted, icon: "alert", tone: unposted > 0 ? "#dc2626" : "#12805c" },
      { label: "Créances clients", value: receivable, money: true, sub: `${customerReceivableAgg._count} facture(s)`, icon: "receipt", tone: "#b45309" },
      { label: "Dettes fournisseurs", value: payable, money: true, sub: `${supplierUnpaidAgg._count} facture(s)`, icon: "wallet", tone: "#c2410c" },
      { label: "Trésorerie", value: bankAccounts.reduce((s, b) => s + num(b.balance), 0), money: true, icon: "bank", tone: "#12805c" },
      { label: "TVA collectée (mois)", value: num(taxCollected._sum.credit), money: true, icon: "scale", tone: "#6d4fc2" },
    ],
    tables: [
      {
        title: "Dernières écritures", href: "/comptabilite/journal",
        columns: ["Date", "Journal", "Libellé", "Comptes", "Statut"],
        rows: recentEntries.map((e) => [
          { text: e.entryDate.toLocaleDateString("fr-FR") },
          { text: e.journal.code },
          { text: e.label },
          { text: e.lines.slice(0, 2).map((l) => l.account.code).join(" / ") },
          { text: e.isPosted ? "Comptabilisée" : "Brouillon", pill: e.isPosted ? "green" : "amber" },
        ]),
        empty: "Aucune écriture.",
      },
      {
        title: "Factures fournisseurs à payer", href: "/achats/factures",
        columns: ["Référence", "Fournisseur", "Échéance", "Reste dû"],
        rows: caUnpaid.map((i) => [
          { text: i.reference }, { text: i.supplier.name },
          { text: i.dueDate ? i.dueDate.toLocaleDateString("fr-FR") : "—" },
          { text: String(Math.round(num(i.total) - num(i.paidAmount))), pill: "amber" },
        ]),
        empty: "Aucune facture fournisseur en attente.",
      },
    ],
    alerts: bankAccounts.length === 0
      ? [{ tone: "amber", title: "Aucun compte bancaire configuré", sub: "Rapprochement et trésorerie impossibles." }]
      : [{ tone: "blue", title: `${bankAccounts.length} compte(s) bancaire(s) actif(s)`, sub: bankAccounts.map((b) => `${b.name} : ${Math.round(num(b.balance)).toLocaleString("fr-FR")} FCFA`).join(" · ") }],
    links: [
      { href: "/comptabilite", label: "Comptabilité" },
      { href: "/banque", label: "Banque" },
      { href: "/fiscalite", label: "Fiscalité" },
      { href: "/rapports", label: "Rapports" },
    ],
  };
}

// ─── Caissier ────────────────────────────────────────────────────────────────

async function workspaceCaisse(ctx: SessionContext, companyId: string, agencyIds: string[], today: Date, base: Base): Promise<WorkspaceData> {
  const [openSession, todayEnc, recentSessions, salesToday] = await Promise.all([
    prisma.cashSession.findFirst({
      where: { status: "OPEN", register: { agencyId: { in: agencyIds }, code: { not: "COFFRE" } } },
      include: {
        register: { select: { code: true, name: true, agency: { select: { code: true } } } },
        movements: { orderBy: { createdAt: "desc" }, take: 15 },
      },
      orderBy: { openedAt: "desc" },
    }),
    prisma.cashMovement.aggregate({
      where: { session: { register: { agencyId: { in: agencyIds } } }, direction: "IN", createdAt: { gte: today } },
      _sum: { amount: true }, _count: true,
    }),
    prisma.cashSession.findMany({
      where: { register: { agencyId: { in: agencyIds } } },
      include: { register: { select: { code: true, agency: { select: { code: true } } } } },
      orderBy: { openedAt: "desc" }, take: 6,
    }),
    prisma.customerPayment.count({
      where: { companyId, agencyId: { in: agencyIds }, method: "cash", paidAt: { gte: today } },
    }),
  ]);

  const inSum = todayEnc._sum.amount ? num(todayEnc._sum.amount) : 0;
  const theoretical = openSession
    ? num(openSession.openingAmount) + inSum - openSession.movements.filter((m) => m.direction === "OUT").reduce((s, m) => s + num(m.amount), 0)
    : 0;

  return {
    ...head("caisse", "Espace Caissier", `Session de caisse — ${base.agencyLabel ?? "votre agence"}.`, base),
    kpis: [
      { label: "Session", value: openSession ? "Ouverte" : "Fermée", icon: "wallet", tone: openSession ? "#12805c" : "#dc2626" },
      { label: "Fond de caisse", value: openSession ? num(openSession.openingAmount) : 0, money: true, icon: "cash", tone: "#0e9384" },
      { label: "Encaissements du jour", value: inSum, money: true, sub: `${todayEnc._count} mouvement(s)`, icon: "trend", tone: "#4f46e5" },
      { label: "Solde théorique", value: theoretical, money: true, icon: "scale", tone: "#6d4fc2" },
      { label: "Ventes espèces du jour", value: salesToday, icon: "cart", tone: "#b45309" },
    ],
    tables: [
      {
        title: "Mouvements de la session", href: "/caisses",
        columns: ["Heure", "Sens", "Motif", "Montant"],
        rows: (openSession?.movements ?? []).map((m) => [
          { text: m.createdAt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) },
          { text: m.direction === "IN" ? "Entrée" : "Sortie", pill: m.direction === "IN" ? "green" : "red" },
          { text: m.reason ?? m.reference ?? "—" },
          { text: String(Math.round(num(m.amount))) },
        ]),
        empty: openSession ? "Aucun mouvement pour l'instant." : "Aucune session ouverte.",
      },
      {
        title: "Sessions récentes", href: "/caisses",
        columns: ["Caisse", "Ouverture", "Clôture", "Écart"],
        rows: recentSessions.map((s) => [
          { text: `${s.register.agency.code} · ${s.register.code}` },
          { text: s.openedAt.toLocaleDateString("fr-FR") },
          { text: s.closedAt ? s.closedAt.toLocaleDateString("fr-FR") : "En cours" },
          { text: s.variance != null ? String(Math.round(num(s.variance))) : "—", pill: s.variance != null && num(s.variance) !== 0 ? "amber" : "green" },
        ]),
        empty: "Aucune session.",
      },
    ],
    alerts: openSession
      ? []
      : [{ tone: "red", title: "Aucune session de caisse ouverte", sub: "Ouvrez votre session avec le fond de caisse avant d'encaisser." }],
    links: [
      { href: "/caisses", label: "Caisses" },
      { href: "/pos", label: "Point de vente" },
      { href: "/ventes", label: "Ventes" },
    ],
  };
}

// ─── Gestionnaire de stock ───────────────────────────────────────────────────

async function workspaceStock(ctx: SessionContext, companyId: string, agencyIds: string[], today: Date, base: Base): Promise<WorkspaceData> {
  const [levels, transfers, movementsToday, pendingReceipts] = await Promise.all([
    prisma.stockLevel.findMany({
      where: { agencyId: { in: agencyIds }, item: { type: "PRODUCT" } },
      include: { item: { select: { name: true, sku: true, minStock: true, purchasePrice: true } }, agency: { select: { code: true } } },
      take: 500,
    }),
    prisma.stockTransfer.findMany({
      where: { companyId, status: { in: [TransferStatus.REQUESTED, TransferStatus.VALIDATED, TransferStatus.SHIPPED] }, OR: [{ sourceId: { in: agencyIds } }, { targetId: { in: agencyIds } }] },
      include: { source: { select: { code: true } }, target: { select: { code: true } }, lines: true },
      orderBy: { createdAt: "desc" }, take: 8,
    }),
    prisma.stockMovement.count({ where: { companyId, agencyId: { in: agencyIds }, createdAt: { gte: today } } }),
    prisma.purchaseOrder.findMany({
      where: { companyId, agencyId: { in: agencyIds }, status: { in: [PurchaseStatus.ORDERED, PurchaseStatus.PARTIALLY_RECEIVED] } },
      include: { supplier: { select: { name: true } } },
      orderBy: { expectedAt: "asc" }, take: 6,
    }),
  ]);

  const ruptures = levels.filter((l) => num(l.quantity) <= 0);
  const sousSeuil = levels.filter((l) => num(l.quantity) > 0 && num(l.quantity) <= num(l.item.minStock));
  const stockValue = levels.reduce((s, l) => s + num(l.quantity) * num(l.item.purchasePrice), 0);

  return {
    ...head("stock", "Espace Gestionnaire de stock", `Niveaux, transferts et réceptions — ${base.agencyLabel ?? "votre périmètre"}.`, base),
    kpis: [
      { label: "Articles suivis", value: levels.length, icon: "package", tone: "#334155" },
      { label: "Ruptures", value: ruptures.length, icon: "alert", tone: ruptures.length > 0 ? "#dc2626" : "#12805c" },
      { label: "Sous le seuil", value: sousSeuil.length, icon: "clock", tone: sousSeuil.length > 0 ? "#b45309" : "#12805c" },
      { label: "Valeur du stock", value: Math.round(stockValue), money: true, icon: "trend", tone: "#4f46e5" },
      { label: "Transferts en cours", value: transfers.length, icon: "truck", tone: "#6d4fc2" },
      { label: "Mouvements aujourd'hui", value: movementsToday, icon: "activity", tone: "#0e9384" },
    ],
    tables: [
      {
        title: "Niveaux critiques", href: "/stocks",
        columns: ["Article", "Agence", "Quantité", "Seuil"],
        rows: [...ruptures, ...sousSeuil].slice(0, 12).map((l) => [
          { text: `${l.item.sku} — ${l.item.name}` }, { text: l.agency.code },
          { text: String(num(l.quantity)), pill: num(l.quantity) <= 0 ? "red" : "amber" },
          { text: String(num(l.item.minStock)) },
        ]),
        empty: "Aucun niveau critique.",
      },
      {
        title: "Transferts en cours", href: "/transferts",
        columns: ["Référence", "Itinéraire", "Lignes", "Statut"],
        rows: transfers.map((t) => [
          { text: t.reference }, { text: `${t.source.code} → ${t.target.code}` }, { text: String(t.lines.length) },
          { text: t.status, pill: t.status === TransferStatus.SHIPPED ? "blue" : "amber" },
        ]),
        empty: "Aucun transfert en cours.",
      },
      {
        title: "Réceptions attendues", href: "/achats",
        columns: ["Référence", "Fournisseur", "Statut", "Attendu le"],
        rows: pendingReceipts.map((o) => [
          { text: o.reference }, { text: o.supplier.name },
          { text: o.status, pill: "blue" },
          { text: o.expectedAt ? o.expectedAt.toLocaleDateString("fr-FR") : "—" },
        ]),
        empty: "Aucune réception attendue.",
      },
    ],
    alerts: ruptures.length > 0
      ? [{ tone: "red", title: `${ruptures.length} article(s) en rupture de stock`, sub: ruptures.slice(0, 3).map((l) => l.item.sku).join(" · ") }]
      : sousSeuil.length > 0
        ? [{ tone: "amber", title: `${sousSeuil.length} article(s) sous le seuil d'alerte`, sub: "Réapprovisionnement recommandé." }]
        : [{ tone: "green", title: "Niveaux de stock sains", sub: "Aucune rupture ni seuil dépassé." }],
    links: [
      { href: "/stocks", label: "Stocks" },
      { href: "/transferts", label: "Transferts" },
      { href: "/achats", label: "Achats" },
    ],
  };
}

// ─── Acheteur ────────────────────────────────────────────────────────────────

async function workspaceAcheteur(ctx: SessionContext, companyId: string, agencyIds: string[], inPeriod: { gte: Date; lt: Date }, base: Base): Promise<WorkspaceData> {
  const [ordersByStatus, pendingOrders, overdueReceipts, supplierUnpaid, recentOrders, rupturesGlobal, agencies] = await Promise.all([
    prisma.purchaseOrder.groupBy({ by: ["status"], where: { companyId }, _count: true }),
    prisma.purchaseOrder.findMany({
      where: { companyId, status: { in: [PurchaseStatus.DRAFT, PurchaseStatus.ORDERED] } },
      include: { supplier: { select: { name: true } }, lines: true },
      orderBy: { createdAt: "desc" }, take: 8,
    }),
    prisma.purchaseOrder.count({ where: { companyId, status: PurchaseStatus.PARTIALLY_RECEIVED } }),
    prisma.supplierInvoice.aggregate({
      where: { companyId, status: { in: ["UNPAID", "PARTIAL"] } },
      _sum: { total: true, paidAmount: true }, _count: true,
    }),
    prisma.purchaseOrder.findMany({
      where: { companyId },
      include: { supplier: { select: { name: true } } },
      orderBy: { createdAt: "desc" }, take: 8,
    }),
    prisma.stockLevel.count({ where: { quantity: { lte: 0 }, item: { type: "PRODUCT" } } }),
    prisma.agency.findMany({ where: { companyId }, select: { id: true, code: true } }),
  ]);
  const agencyCode = new Map(agencies.map((a) => [a.id, a.code]));

  const statusCount = (s: PurchaseStatus) => ordersByStatus.find((o) => o.status === s)?._count ?? 0;
  const payable = num(supplierUnpaid._sum.total) - num(supplierUnpaid._sum.paidAmount);

  return {
    ...head("acheteur", "Espace Acheteur", "Commandes fournisseurs, réceptions et dettes.", base),
    kpis: [
      { label: "Commandes en cours", value: statusCount(PurchaseStatus.ORDERED) + statusCount(PurchaseStatus.PARTIALLY_RECEIVED), icon: "cart", tone: "#4f46e5" },
      { label: "Brouillons", value: statusCount(PurchaseStatus.DRAFT), icon: "file", tone: "#b45309" },
      { label: "Réceptions partielles", value: overdueReceipts, icon: "truck", tone: "#6d4fc2" },
      { label: "Dettes fournisseurs", value: Math.round(payable), money: true, sub: `${supplierUnpaid._count} facture(s)`, icon: "wallet", tone: "#c2410c" },
      { label: "Ruptures globales", value: rupturesGlobal, icon: "alert", tone: rupturesGlobal > 0 ? "#dc2626" : "#12805c" },
    ],
    tables: [
      {
        title: "Commandes à traiter", href: "/achats",
        columns: ["Référence", "Fournisseur", "Statut", "Montant"],
        rows: pendingOrders.map((o) => [
          { text: o.reference }, { text: o.supplier.name },
          { text: o.status, pill: o.status === PurchaseStatus.DRAFT ? "amber" : "blue" },
          { text: String(Math.round(num(o.total))) },
        ]),
        empty: "Aucune commande en attente.",
      },
      {
        title: "Commandes récentes", href: "/achats",
        columns: ["Référence", "Fournisseur", "Agence", "Statut"],
        rows: recentOrders.map((o) => [
          { text: o.reference }, { text: o.supplier.name }, { text: agencyCode.get(o.agencyId) ?? "—" },
          { text: o.status, pill: o.status === PurchaseStatus.PAID ? "green" : o.status === PurchaseStatus.CANCELLED ? "red" : "gray" },
        ]),
        empty: "Aucune commande.",
      },
    ],
    alerts: rupturesGlobal > 0
      ? [{ tone: "amber", title: `${rupturesGlobal} rupture(s) de stock dans le réseau`, sub: "Candidats au réapprovisionnement." }]
      : [{ tone: "green", title: "Aucune rupture de stock", sub: "Le réseau est approvisionné." }],
    links: [
      { href: "/achats", label: "Achats" },
      { href: "/stocks", label: "Stocks" },
      { href: "/fournisseurs", label: "Fournisseurs" },
    ],
  };
}

// ─── Commercial ──────────────────────────────────────────────────────────────

async function workspaceCommercial(ctx: SessionContext, companyId: string, agencyIds: string[], userId: string | null, inPeriod: { gte: Date; lt: Date }, base: Base): Promise<WorkspaceData> {
  const [myDocs, myMonthAgg, receivableAgg, pipelineByType, overdue] = await Promise.all([
    prisma.salesDocument.findMany({
      where: { companyId, agencyId: { in: agencyIds }, ...(userId ? { createdById: userId } : {}) },
      include: { customer: { select: { name: true } }, agency: { select: { code: true } } },
      orderBy: { createdAt: "desc" }, take: 12,
    }),
    prisma.salesDocument.aggregate({
      where: { companyId, agencyId: { in: agencyIds }, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, issueDate: inPeriod, ...(userId ? { createdById: userId } : {}) },
      _sum: { total: true }, _count: true,
    }),
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, agencyId: { in: agencyIds } },
      _sum: { total: true, paidAmount: true },
    }),
    prisma.salesDocument.groupBy({
      by: ["type", "status"],
      where: { companyId, agencyId: { in: agencyIds }, createdById: userId ?? undefined },
      _count: true,
    }),
    prisma.salesDocument.findMany({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, agencyId: { in: agencyIds }, dueDate: { lt: new Date() } },
      include: { customer: { select: { name: true } } },
      orderBy: { dueDate: "asc" }, take: 8,
    }),
  ]);

  const count = (type: DocType, status?: DocStatus) =>
    pipelineByType.filter((p) => p.type === type && (!status || p.status === status)).reduce((s, p) => s + p._count, 0);
  const receivable = num(receivableAgg._sum.total) - num(receivableAgg._sum.paidAmount);

  return {
    ...head("commercial", "Espace Commercial", `Mes documents et mon portefeuille — ${base.agencyLabel ?? "mon agence"}.`, base),
    kpis: [
      { label: "Mes factures (mois)", value: num(myMonthAgg._sum.total), money: true, sub: `${myMonthAgg._count} facture(s)`, icon: "trend", tone: "#4f46e5" },
      { label: "Devis en cours", value: count(DocType.QUOTE, DocStatus.DRAFT), icon: "file", tone: "#b45309" },
      { label: "Commandes en cours", value: count(DocType.ORDER, DocStatus.DRAFT) + count(DocType.ORDER, DocStatus.VALIDATED), icon: "cart", tone: "#6d4fc2" },
      { label: "Livraisons en cours", value: count(DocType.DELIVERY, DocStatus.DRAFT) + count(DocType.DELIVERY, DocStatus.VALIDATED), icon: "truck", tone: "#0e9384" },
      { label: "Créances agence", value: Math.round(receivable), money: true, icon: "receipt", tone: "#c2410c" },
    ],
    tables: [
      {
        title: "Mes documents récents", href: "/ventes",
        columns: ["Référence", "Type", "Client", "Statut", "Montant"],
        rows: myDocs.map((d) => [
          { text: d.reference }, { text: d.type }, { text: d.customer.name }, { text: d.agency.code },
          { text: d.status, pill: d.status === DocStatus.DRAFT ? "amber" : d.status === DocStatus.PAID ? "green" : "blue" },
          { text: String(Math.round(num(d.total))) },
        ]),
        empty: "Aucun document créé.",
      },
      {
        title: "Factures échues impayées", href: "/ventes",
        columns: ["Référence", "Client", "Échéance", "Reste dû"],
        rows: overdue.map((d) => [
          { text: d.reference }, { text: d.customer.name },
          { text: d.dueDate!.toLocaleDateString("fr-FR") },
          { text: String(Math.round(num(d.total) - num(d.paidAmount))), pill: "red" },
        ]),
        empty: "Aucune facture échue.",
      },
    ],
    alerts: overdue.length > 0
      ? [{ tone: "amber", title: `${overdue.length} facture(s) échue(s) impayée(s)`, sub: "Relancer les clients concernés." }]
      : [{ tone: "green", title: "Portefeuille à jour", sub: "Aucune facture échue impayée." }],
    links: [
      { href: "/ventes", label: "Ventes" },
      { href: "/clients", label: "Clients" },
      { href: "/notifications", label: "Notifications" },
    ],
  };
}

// ─── Profil générique (repli) ────────────────────────────────────────────────

async function workspaceGeneric(ctx: SessionContext, companyId: string, agencyIds: string[], inPeriod: { gte: Date; lt: Date }, base: Base): Promise<WorkspaceData> {
  const [caAgg, pendingDocs, recentDocs] = await Promise.all([
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds }, issueDate: inPeriod },
      _sum: { total: true }, _count: true,
    }),
    prisma.salesDocument.count({ where: { companyId, status: DocStatus.DRAFT, agencyId: { in: agencyIds } } }),
    prisma.salesDocument.findMany({
      where: { companyId, agencyId: { in: agencyIds } },
      include: { customer: { select: { name: true } }, agency: { select: { code: true } } },
      orderBy: { createdAt: "desc" }, take: 8,
    }),
  ]);

  return {
    ...head("generic", "Mon espace", "Vue personnalisée de votre périmètre.", base),
    kpis: [
      { label: "Chiffre d'affaires (mois)", value: num(caAgg._sum.total), money: true, sub: `${caAgg._count} facture(s)`, icon: "trend", tone: "#4f46e5" },
      { label: "Documents en brouillon", value: pendingDocs, icon: "clock", tone: "#b45309" },
    ],
    tables: [{
      title: "Documents récents", href: "/ventes",
      columns: ["Référence", "Client", "Agence", "Statut", "Montant"],
      rows: recentDocs.map((d) => [
        { text: d.reference }, { text: d.customer.name }, { text: d.agency.code },
        { text: d.status, pill: "gray" }, { text: String(Math.round(num(d.total))) },
      ]),
      empty: "Aucun document.",
    }],
    alerts: [],
    links: [{ href: "/dashboard", label: "Tableau de bord" }, { href: "/notifications", label: "Notifications" }],
  };
}
