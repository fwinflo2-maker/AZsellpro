import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listSalesDocuments } from "@/lib/sales";
import { listTransfers } from "@/lib/transfers";
import { listPurchaseOrders } from "@/lib/purchases";
import { listSessions } from "@/lib/cash";
import { prisma } from "@/lib/prisma";
import { ValidationClient } from "./validation-client";
import { pendingForUser, myRequests, APPROVAL_DOC_TYPE_LABELS, APPROVAL_STATUS_LABELS } from "@/lib/approvals";

export const instant = false;

export default async function ValidationPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  const VALIDATE_MODULES = ["sales", "purchases", "stock", "cash", "accounting"] as const;
  const canAnyValidate = VALIDATE_MODULES.some((m) => ctx.can(m, "validate"));

  // PROMPT B — demandes de circuit de validation (peuvent exister même sans
  // droit « valider » module : l'habilitation vient du circuit).
  const [pendingReqs, myReqs] = await Promise.all([pendingForUser(ctx), myRequests(ctx)]);
  if (!canAnyValidate && pendingReqs.length === 0 && myReqs.length === 0) redirect("/dashboard");

  const agencyIds = scopeAgencyIds(ctx);
  const agency = await prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true, code: true } });
  const agencyName = new Map(agency.map((a) => [a.id, `${a.code} — ${a.name}`]));

  const canSales = ctx.can("sales", "validate");
  const canStock = ctx.can("stock", "validate");
  const canPurchases = ctx.can("purchases", "validate");
  const canCashClose = ctx.can("cash", "close");

  const [draftDocs, transfers, orders, cashSessions] = await Promise.all([
    canSales ? listSalesDocuments(ctx.companyId!, { agencyIds, take: 200 }) : Promise.resolve([]),
    canStock ? listTransfers(ctx.companyId!, agencyIds, 100) : Promise.resolve([]),
    canPurchases ? listPurchaseOrders(ctx.companyId!, { agencyIds, take: 100 }) : Promise.resolve([]),
    canCashClose ? listSessions(agencyIds, 50) : Promise.resolve([]),
  ]);

  const items: {
    kind: "sales_doc" | "transfer" | "purchase_order" | "cash_session";
    id: string;
    ref: string;
    type: string;
    agency: string;
    author: string;
    date: string;
    detail: string;
    href: string;
    amount?: number;
  }[] = [];

  const TYPE_LABEL: Record<string, string> = { QUOTE: "Devis", ORDER: "Commande client", DELIVERY: "Livraison", INVOICE: "Facture", CREDIT_NOTE: "Avoir" };

  for (const d of draftDocs.filter((d) => d.status === "DRAFT")) {
    items.push({
      kind: "sales_doc", id: d.id, ref: d.reference,
      type: TYPE_LABEL[d.type] ?? d.type,
      agency: agencyName.get(d.agencyId) ?? "—",
      author: d.createdById ? `utilisateur ${d.createdById.slice(-4)}` : "—",
      date: d.createdAt.toISOString().slice(0, 10),
      detail: `${d.customer.name} — ${Number(d.total).toLocaleString("fr-FR")} FCFA`,
      href: "/ventes", amount: Number(d.total),
    });
  }
  for (const t of transfers.filter((t) => t.status === "REQUESTED" || t.status === "SHIPPED")) {
    items.push({
      kind: "transfer", id: t.id, ref: t.reference,
      type: t.status === "REQUESTED" ? "Transfert à valider" : "Transfert en transit",
      agency: `${agencyName.get(t.sourceId) ?? t.sourceId} → ${agencyName.get(t.targetId) ?? t.targetId}`,
      author: t.requestedById ? `utilisateur ${t.requestedById.slice(-4)}` : "—",
      date: t.createdAt.toISOString().slice(0, 10),
      detail: t.lines.length ? `${t.lines.length} ligne(s)` : "",
      href: "/transferts",
    });
  }
  for (const o of orders.filter((o) => o.status === "DRAFT" || o.status === "ORDERED")) {
    items.push({
      kind: "purchase_order", id: o.id, ref: o.reference,
      type: o.status === "DRAFT" ? "Commande fournisseur à envoyer" : "Commande fournisseur en cours",
      agency: agencyName.get(o.agencyId) ?? "—",
      author: "—",
      date: o.orderDate.toISOString().slice(0, 10),
      detail: `${o.supplier.name} — ${Number(o.total).toLocaleString("fr-FR")} FCFA HT`,
      href: "/achats", amount: Number(o.total),
    });
  }
  for (const s of cashSessions.filter((s) => s.status === "OPEN")) {
    items.push({
      kind: "cash_session", id: s.id, ref: `Session ${s.register.name}`,
      type: "Caisse à clôturer",
      agency: s.register.agency.name,
      author: "—",
      date: s.openedAt.toISOString().slice(0, 10),
      detail: `Ouverte depuis ${s.openedAt.toLocaleDateString("fr-FR")}`,
      href: "/caisses",
    });
  }

  // ─── Sérialisation des demandes de circuit (PROMPT B) ──────────────────
  const userIds = new Set<string>();
  const roleIds = new Set<string>();
  for (const r of pendingReqs) {
    if (r.requesterId) userIds.add(r.requesterId);
    for (const d of r.decisions) userIds.add(d.approverId);
    for (const s of r.flow?.steps ?? []) roleIds.add(s.approverRoleId);
  }
  for (const r of myReqs) {
    if (r.requesterId) userIds.add(r.requesterId);
    for (const d of r.decisions) userIds.add(d.approverId);
  }
  const [users, roles] = await Promise.all([
    userIds.size ? prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } }) : Promise.resolve([]),
    roleIds.size ? prisma.role.findMany({ where: { id: { in: [...roleIds] } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const roleName = new Map(roles.map((r) => [r.id, r.name]));

  const approvals = pendingReqs.map((r) => {
    const step = r.flow?.steps.find((s) => s.order === r.currentStep);
    const approvedHere = new Set(r.decisions.filter((d) => d.stepOrder === r.currentStep && d.decision === "APPROUVE").map((d) => d.approverId));
    return {
      id: r.id,
      docType: APPROVAL_DOC_TYPE_LABELS[r.documentType],
      documentId: r.documentId,
      amount: Number(r.amount),
      flow: r.flow?.name ?? "—",
      stepOrder: r.currentStep,
      stepRole: step ? (roleName.get(step.approverRoleId) ?? "?") : "?",
      required: step?.requiredCount ?? 1,
      approved: approvedHere.size,
      requester: r.requesterId ? (userName.get(r.requesterId) ?? "?") : "—",
      date: r.createdAt.toISOString().slice(0, 16).replace("T", " "),
    };
  });

  const myApprovals = myReqs.map((r) => ({
    id: r.id,
    docType: APPROVAL_DOC_TYPE_LABELS[r.documentType],
    documentId: r.documentId,
    amount: Number(r.amount),
    flow: r.flow?.name ?? "—",
    status: r.status,
    statusLabel: APPROVAL_STATUS_LABELS[r.status] ?? r.status,
    requester: r.requesterId ? (userName.get(r.requesterId) ?? "?") : "—",
    date: r.createdAt.toISOString().slice(0, 16).replace("T", " "),
    decidedAt: r.decidedAt ? r.decidedAt.toISOString().slice(0, 16).replace("T", " ") : null,
    decisions: r.decisions.map((d) => ({
      approver: userName.get(d.approverId) ?? "?",
      decision: d.decision,
      comment: d.comment,
      at: d.decidedAt.toISOString().slice(0, 16).replace("T", " "),
    })),
  }));

  return (
    <ValidationClient
      items={items}
      approvals={approvals}
      myApprovals={myApprovals}
      canValidateSales={canSales}
      canValidateStock={canStock}
      canValidatePurchases={canPurchases}
    />
  );
}
