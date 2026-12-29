// Moteur de circuits de validation — PROMPT B.
// Un circuit (ApprovalFlow) est choisi à la création d'un document selon le
// type, l'agence et le montant. Chaque étape exige `requiredCount`
// approbations du profil `approverRoleId` (ou d'un délégué actif).
// Le demandeur ne peut jamais approuver sa propre demande ; un refus exige
// un commentaire. Escalade automatique après `escalationHours` sans réponse.

import { isGodReadOnly } from "@/lib/god-readonly";
import type { ApprovalDocType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";
import type { SessionContext } from "@/lib/session";
import { hiddenUser, principalIds } from "@/lib/principal-admin";

type Tx = Prisma.TransactionClient;

export const APPROVAL_DOC_TYPE_LABELS: Record<ApprovalDocType, string> = {
  COMMANDE_ACHAT: "Commande d'achat",
  REMISE: "Remise commerciale",
  AJUSTEMENT_STOCK: "Ajustement de stock",
  CLOTURE_CAISSE: "Clôture de caisse",
  PAIEMENT: "Paiement",
  ECRITURE_MANUELLE: "Écriture manuelle",
  TRANSFERT: "Transfert inter-agences",
  AVOIR: "Avoir",
};

export const APPROVAL_STATUS_LABELS: Record<string, string> = {
  EN_ATTENTE: "En attente",
  APPROUVE: "Approuvé",
  REFUSE: "Refusé",
  ANNULE: "Annulé",
};

// ─── Sélection du circuit ───────────────────────────────────────────────────

interface ApplicableStep {
  id: string;
  order: number;
  minAmount: number;
  maxAmount: number | null;
  approverRoleId: string;
  requiredCount: number;
  roleName?: string;
}

/**
 * Circuit actif applicable : d'abord le flux spécifique à l'agence, sinon le
 * flux global (agencyId = ""). Les étapes retenues sont celles dont la bande
 * de montant contient `amount`, triées par ordre croissant.
 */
export async function findApplicableFlow(
  tx: Tx,
  companyId: string,
  documentType: ApprovalDocType,
  agencyId: string,
  amount: number,
): Promise<{ flow: { id: string; name: string; escalationHours: number }; steps: ApplicableStep[] } | null> {
  const flows = await tx.approvalFlow.findMany({
    where: { companyId, documentType, active: true, OR: [{ agencyId: "" }, { agencyId }] },
    include: { steps: { orderBy: { order: "asc" } } },
    orderBy: [{ agencyId: "asc" }, { createdAt: "desc" }], // agence-spécifique d'abord ("" trie avant)
  });
  // agencyId "" < id agence en tri asc : on veut l'inverse → prendre le flux
  // d'agence en priorité.
  const flow = flows.find((f) => f.agencyId === agencyId) ?? flows.find((f) => f.agencyId === "");
  if (!flow) return null;

  const steps = flow.steps
    .map((s) => ({
      id: s.id,
      order: s.order,
      minAmount: Number(s.minAmount),
      maxAmount: s.maxAmount == null ? null : Number(s.maxAmount),
      approverRoleId: s.approverRoleId,
      requiredCount: s.requiredCount,
    }))
    .filter((s) => amount >= s.minAmount && (s.maxAmount == null || amount <= s.maxAmount))
    .sort((a, b) => a.order - b.order);

  if (!steps.length) return null;
  return { flow: { id: flow.id, name: flow.name, escalationHours: flow.escalationHours }, steps };
}

/** « Test à blanc » : indique le circuit et les étapes qui s'appliqueraient. */
export async function previewApprovalFlow(
  companyId: string,
  documentType: ApprovalDocType,
  agencyId: string,
  amount: number,
) {
  const found = await findApplicableFlow(prisma, companyId, documentType, agencyId, amount);
  if (!found) return null;
  const roleIds = [...new Set(found.steps.map((s) => s.approverRoleId))];
  const roles = await prisma.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } });
  const roleName = new Map(roles.map((r) => [r.id, r.name]));
  return {
    flowName: found.flow.name,
    escalationHours: found.flow.escalationHours,
    steps: found.steps.map((s) => ({
      ...s,
      roleName: roleName.get(s.approverRoleId) ?? "?",
      minAmount: s.minAmount,
      maxAmount: s.maxAmount,
    })),
  };
}

// ─── Création d'une demande ─────────────────────────────────────────────────

export interface ApprovalRequestInput {
  companyId: string;
  documentType: ApprovalDocType;
  documentId: string;
  requesterId?: string | null;
  agencyId?: string;
  amount: number;
  /** Données à appliquer automatiquement après approbation finale. */
  payload?: Prisma.InputJsonValue;
}

/**
 * Crée une demande de validation si un circuit actif correspond.
 * Retourne la demande créée, ou null si aucun circuit ne s'applique
 * (l'opération peut alors se dérouler normalement).
 */
export async function maybeCreateApprovalRequest(input: ApprovalRequestInput) {
  const agencyId = input.agencyId ?? "";
  // Anti-doublon : une demande en attente existe déjà pour ce document.
  const existing = await prisma.approvalRequest.findFirst({
    where: { companyId: input.companyId, documentType: input.documentType, documentId: input.documentId, status: "EN_ATTENTE" },
  });
  if (existing) return existing;
  // L'administrateur principal a autorité sur tout : ses opérations ne passent par aucun circuit.
  if (input.requesterId && (await principalIds(input.companyId)).includes(input.requesterId)) return null;
  const found = await findApplicableFlow(prisma, input.companyId, input.documentType, agencyId, input.amount);
  if (!found) return null;

  const firstStep = found.steps[0];
  const request = await prisma.approvalRequest.create({
    data: {
      companyId: input.companyId,
      flowId: found.flow.id,
      documentType: input.documentType,
      documentId: input.documentId,
      requesterId: input.requesterId ?? null,
      agencyId,
      amount: input.amount,
      status: "EN_ATTENTE",
      currentStep: firstStep.order,
      payload: input.payload ?? undefined,
    },
  });

  // Notification des valideurs potentiels de la première étape.
  const approvers = await resolveApprovers(input.companyId, agencyId, firstStep.approverRoleId, found.flow.id);
  for (const uid of approvers.userIds) {
    await notify({
      companyId: input.companyId,
      userId: uid,
      type: "validation",
      title: `Validation requise — ${APPROVAL_DOC_TYPE_LABELS[input.documentType]}`,
      body: `${input.amount.toLocaleString("fr-FR")} FCFA — ${found.flow.name} (étape ${firstStep.order})`,
      href: "/validation",
    });
  }
  await logAudit({
    companyId: input.companyId,
    userId: input.requesterId ?? null,
    agencyId: agencyId || null,
    action: "submit",
    entity: "approval_request",
    entityId: request.id,
    detail: `${APPROVAL_DOC_TYPE_LABELS[input.documentType]} ${input.documentId} soumis — ${found.flow.name} — ${input.amount} FCFA`,
  });
  return request;
}

/** Refuse l'opération si une demande de validation est encore en attente. */
export async function assertNoPendingApproval(
  companyId: string,
  documentType: ApprovalDocType,
  documentId: string,
) {
  const pending = await prisma.approvalRequest.findFirst({
    where: { companyId, documentType, documentId, status: "EN_ATTENTE" },
    select: { id: true },
  });
  if (pending) {
    throw new Error("Document en attente de validation — il ne peut pas être traité tant que le circuit n'est pas terminé.");
  }
}

// ─── Éligibilité des valideurs ──────────────────────────────────────────────

/**
 * Utilisateurs pouvant statuer sur l'étape : profil effectif = approverRoleId
 * pour l'agence de la demande, plus les délégués actifs (Delegation).
 */
async function resolveApprovers(
  companyId: string,
  agencyId: string,
  approverRoleId: string,
  flowId: string | null,
): Promise<{ userIds: string[]; roleUserIds: string[] }> {
  const users = await prisma.user.findMany({
    where: { companyId, isActive: true, ...hiddenUser },
    select: {
      id: true,
      roleId: true,
      agencies: { select: { agencyId: true, roleId: true } },
    },
  });
  const roleUserIds = users
    .filter((u) => {
      if (!agencyId) return u.roleId === approverRoleId;
      const ua = u.agencies.find((a) => a.agencyId === agencyId);
      return (ua?.roleId ?? u.roleId) === approverRoleId;
    })
    .map((u) => u.id);

  // Délégations actives : le délégué peut statuer à la place d'un valideur.
  const now = new Date();
  const delegations = await prisma.delegation.findMany({
    where: {
      companyId,
      toUserId: { in: users.map((u) => u.id) },
      startsAt: { lte: now },
      endsAt: { gte: now },
    },
    select: { fromUserId: true, toUserId: true, flowIds: true },
  });
  const delegateIds = delegations
    .filter((d) => roleUserIds.includes(d.fromUserId) && (d.flowIds === "" || (flowId && d.flowIds.split(",").includes(flowId))))
    .map((d) => d.toUserId);

  // L'administrateur principal peut statuer sur toute étape.
  return { userIds: [...new Set([...roleUserIds, ...delegateIds, ...(await principalIds(companyId))])], roleUserIds };
}

// ─── Décision ───────────────────────────────────────────────────────────────

export interface DecideResult {
  ok: boolean;
  error?: string;
  status?: string;
}

/**
 * Enregistre une décision sur une demande en attente.
 * `ctx` = contexte de session (companyId + utilisateur connecté).
 */
export async function decideApproval(
  ctx: Pick<SessionContext, "companyId" | "dbUser">,
  requestId: string,
  decision: "APPROUVE" | "REFUSE",
  comment?: string,
): Promise<DecideResult> {
  const userId = ctx.dbUser?.id;
  if (!userId) return { ok: false, error: "Session expirée." };
  if (decision === "REFUSE" && !comment?.trim()) {
    return { ok: false, error: "Un motif de refus est obligatoire." };
  }

  const request = await prisma.approvalRequest.findFirst({
    where: { id: requestId, companyId: ctx.companyId! },
    include: {
      flow: { include: { steps: { orderBy: { order: "asc" } } } },
      decisions: true,
    },
  });
  if (!request) return { ok: false, error: "Demande introuvable." };
  if (request.status !== "EN_ATTENTE") return { ok: false, error: `Demande déjà ${APPROVAL_STATUS_LABELS[request.status]}.` };
  if (request.requesterId === userId) {
    return { ok: false, error: "Vous ne pouvez pas approuver votre propre demande." };
  }

  const step = request.flow?.steps.find((s) => s.order === request.currentStep);
  if (!request.flow || !step) return { ok: false, error: "Étape de validation introuvable (circuit modifié ?)." };

  // Éligibilité : rôle de l'étape ou délégation active.
  const approvers = await resolveApprovers(ctx.companyId!, request.agencyId, step.approverRoleId, request.flowId);
  const isDelegate = !approvers.roleUserIds.includes(userId) && approvers.userIds.includes(userId) && !(await principalIds(ctx.companyId!)).includes(userId);
  if (!approvers.userIds.includes(userId)) {
    return { ok: false, error: "Vous n'êtes pas habilité à statuer sur cette étape." };
  }

  const amount = Number(request.amount);
  const typeLabel = APPROVAL_DOC_TYPE_LABELS[request.documentType];

  if (decision === "REFUSE") {
    await prisma.$transaction(async (tx) => {
      await tx.approvalDecision.create({
        data: { requestId: request.id, stepOrder: step.order, approverId: userId, decision: "REFUSE", comment: comment!.trim() },
      });
      await tx.approvalRequest.update({
        where: { id: request.id },
        data: { status: "REFUSE", decidedAt: new Date() },
      });
    });
    if (request.requesterId) {
      await notify({
        companyId: ctx.companyId!, userId: request.requesterId, type: "validation",
        title: `${typeLabel} refusé`,
        body: `${request.documentId} — ${amount.toLocaleString("fr-FR")} FCFA — ${comment!.trim()}`,
        href: "/validation",
      });
    }
    await logAudit({
      companyId: ctx.companyId!, userId, agencyId: request.agencyId || null,
      action: "reject", entity: "approval_request", entityId: request.id,
      detail: `${typeLabel} ${request.documentId} refusé à l'étape ${step.order} — ${comment!.trim()}`,
    });
    return { ok: true, status: "REFUSE" };
  }

  // APPROUVE : enregistrement puis test du seuil de l'étape.
  await prisma.approvalDecision.create({
    data: { requestId: request.id, stepOrder: step.order, approverId: userId, decision: "APPROUVE", comment: comment?.trim() || null },
  });

  const approvalsAtStep = new Set(
    (await prisma.approvalDecision.findMany({
      where: { requestId: request.id, stepOrder: step.order, decision: "APPROUVE" },
      select: { approverId: true },
    })).map((d) => d.approverId),
  );
  const stepDone = approvalsAtStep.size >= step.requiredCount;

  if (!stepDone) {
    await notify({
      companyId: ctx.companyId!, userId: request.requesterId ?? undefined, type: "validation",
      title: `${typeLabel} — approbation partielle`,
      body: `${request.documentId} : ${approvalsAtStep.size}/${step.requiredCount} approbation(s) à l'étape ${step.order}.`,
      href: "/validation",
    }).catch(() => {});
    return { ok: true, status: "EN_ATTENTE" };
  }

  // Étape suivante applicable (bande de montant + ordre > currentStep).
  const applicable = request.flow.steps.filter(
    (s) => amount >= Number(s.minAmount) && (s.maxAmount == null || amount <= Number(s.maxAmount)),
  );
  const next = applicable.find((s) => s.order > request.currentStep);

  if (next) {
    await prisma.approvalRequest.update({
      where: { id: request.id },
      data: { currentStep: next.order },
    });
    const nextApprovers = await resolveApprovers(ctx.companyId!, request.agencyId, next.approverRoleId, request.flowId);
    for (const uid of nextApprovers.userIds) {
      await notify({
        companyId: ctx.companyId!, userId: uid, type: "validation",
        title: `Validation requise — ${typeLabel} (étape ${next.order})`,
        body: `${request.documentId} — ${amount.toLocaleString("fr-FR")} FCFA`,
        href: "/validation",
      });
    }
    return { ok: true, status: "EN_ATTENTE" };
  }

  // Toutes les étapes validées → APPROUVE + application du payload éventuel.
  await prisma.approvalRequest.update({
    where: { id: request.id },
    data: { status: "APPROUVE", decidedAt: new Date() },
  });

  let applyNote = "";
  if (request.payload != null) {
    try {
      await applyPayload(request, userId);
      applyNote = " — opération appliquée";
    } catch (e) {
      applyNote = ` — application automatique impossible : ${e instanceof Error ? e.message : "erreur"} (à traiter manuellement)`;
      await notify({
        companyId: ctx.companyId!, type: "alert",
        title: `${typeLabel} approuvé mais non appliqué`,
        body: `${request.documentId}${applyNote}`,
        href: "/validation",
      });
    }
  }

  if (request.requesterId) {
    await notify({
      companyId: ctx.companyId!, userId: request.requesterId, type: "validation",
      title: `${typeLabel} approuvé${isDelegate ? " (délégation)" : ""}`,
      body: `${request.documentId} — ${amount.toLocaleString("fr-FR")} FCFA${applyNote}`,
      href: "/validation",
    });
  }
  await logAudit({
    companyId: ctx.companyId!, userId, agencyId: request.agencyId || null,
    action: "validate", entity: "approval_request", entityId: request.id,
    detail: `${typeLabel} ${request.documentId} approuvé définitivement${isDelegate ? " via délégation" : ""}${applyNote}`,
  });
  return { ok: true, status: "APPROUVE" };
}

// ─── Application automatique après approbation (payload) ────────────────────

async function applyPayload(
  request: { id: string; companyId: string; documentType: ApprovalDocType; agencyId: string; payload: Prisma.JsonValue },
  approverId: string,
) {
  const p = request.payload as Record<string, unknown>;
  const base = { companyId: request.companyId, agencyId: request.agencyId || "", userId: approverId };
  switch (request.documentType) {
    case "AJUSTEMENT_STOCK": {
      const { adjustStock } = await import("@/lib/inventory");
      await adjustStock(base, {
        itemId: String(p.itemId), delta: Number(p.delta), reason: String(p.reason ?? "Ajustement validé"),
      });
      return;
    }
    case "CLOTURE_CAISSE": {
      const { closeCashSession } = await import("@/lib/cash");
      await closeCashSession({ ...base, agencyIds: request.agencyId ? [request.agencyId] : [] }, {
        sessionId: String(p.sessionId), countedAmount: Number(p.countedAmount), note: p.note ? String(p.note) : undefined,
        destination: p.destination === "bank" || p.destination === "agency" ? p.destination : "head_office", bankAccountId: p.bankAccountId ? String(p.bankAccountId) : undefined,
        targetAgencyId: p.targetAgencyId ? String(p.targetAgencyId) : undefined,
      });
      return;
    }
    case "PAIEMENT": {
      if (p.allocate) {
        const common = {
          method: p.method as "cash" | "bank" | "mobile_money" | "check", amount: Number(p.amount),
          reference: p.reference ? String(p.reference) : undefined, bankAccountId: p.bankAccountId ? String(p.bankAccountId) : undefined,
          paidAt: p.paidAt ? new Date(String(p.paidAt)) : undefined,
        };
        const bulk = await import("@/lib/bulk-payments");
        if (p.kind === "customer") await bulk.allocateCustomerPayment({ ...base, remiseLimitPct: null }, { ...common, customerId: String(p.customerId) });
        else await bulk.allocateSupplierPayment(base, { ...common, supplierId: String(p.supplierId) });
      } else if (p.kind === "customer") {
        const { registerCustomerPayment } = await import("@/lib/sales");
        const created = await registerCustomerPayment(
          { ...base, remiseLimitPct: null },
          {
            customerId: String(p.customerId),
            documentId: p.documentId ? String(p.documentId) : undefined,
            method: p.method as "cash" | "bank" | "mobile_money" | "check",
            amount: Number(p.amount), reference: p.reference ? String(p.reference) : undefined,
            paidAt: p.paidAt ? new Date(String(p.paidAt)) : undefined,
            bankAccountId: p.bankAccountId ? String(p.bankAccountId) : undefined,
          },
        );
        // Avance d'un client comptoir : rattachée à l'acheteur saisi.
        if (p.buyerId) {
          const { linkAdvanceBuyer } = await import("@/lib/advances");
          await linkAdvanceBuyer(request.companyId, created.id, String(p.buyerId));
        }
      } else {
        const { paySupplierInvoice } = await import("@/lib/purchases");
        await paySupplierInvoice(base, {
          invoiceId: String(p.invoiceId),
          method: p.method as "cash" | "bank" | "mobile_money" | "check",
          amount: Number(p.amount), reference: p.reference ? String(p.reference) : undefined,
          cashSessionId: p.cashSessionId ? String(p.cashSessionId) : undefined,
          bankAccountId: p.bankAccountId ? String(p.bankAccountId) : undefined,
        });
      }
      return;
    }
    default:
      // COMMANDE_ACHAT / TRANSFERT / REMISE / AVOIR / ECRITURE_MANUELLE :
      // le document reste dans son état « brouillon/en attente » — l'action
      // métier est relancée après APPROUVE (assertNoPendingApproval laisse passer).
      return;
  }
}

// ─── Consultations (écran « Mes validations » + badge) ──────────────────────

/** Demandes sur lesquelles l'utilisateur peut statuer maintenant. */
export async function pendingForUser(ctx: Pick<SessionContext, "companyId" | "dbUser" | "agencyIds">) {
  const userId = ctx.dbUser?.id;
  if (!userId) return [];
  await escalateOverdue(ctx.companyId!);
  const requests = await prisma.approvalRequest.findMany({
    where: { companyId: ctx.companyId!, status: "EN_ATTENTE" },
    include: { flow: { include: { steps: true } }, decisions: true },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  const out = [];
  for (const r of requests) {
    if (r.requesterId === userId) continue;
    const step = r.flow?.steps.find((s) => s.order === r.currentStep);
    if (!step) continue;
    const approvers = await resolveApprovers(ctx.companyId!, r.agencyId, step.approverRoleId, r.flowId);
    if (approvers.userIds.includes(userId)) out.push(r);
  }
  return out;
}

/** Nombre de validations en attente pour le badge de la barre supérieure. */
export async function pendingCountForUser(ctx: Pick<SessionContext, "companyId" | "dbUser" | "agencyIds">): Promise<number> {
  const list = await pendingForUser(ctx);
  return list.length;
}

/** Mes demandes (histogramme demandeur) + historique complet pour l'écran. */
export async function myRequests(ctx: Pick<SessionContext, "companyId" | "dbUser">, take = 100) {
  const userId = ctx.dbUser?.id;
  if (!userId) return [];
  return prisma.approvalRequest.findMany({
    where: { companyId: ctx.companyId!, OR: [{ requesterId: userId }, { decisions: { some: { approverId: userId } } }] },
    include: { flow: true, decisions: { orderBy: { decidedAt: "asc" } } },
    orderBy: { createdAt: "desc" },
    take,
  });
}

/** Toutes les demandes (direction / administration). */
export async function allRequests(ctx: Pick<SessionContext, "companyId">, take = 200) {
  return prisma.approvalRequest.findMany({
    where: { companyId: ctx.companyId! },
    include: { flow: { include: { steps: true } }, decisions: true },
    orderBy: { createdAt: "desc" },
    take,
  });
}

/** Escalade : notifie à nouveau les valideurs si le délai est dépassé. */
async function escalateOverdue(companyId: string) {
  if (await isGodReadOnly()) return;
  const now = new Date();
  const pending = await prisma.approvalRequest.findMany({
    where: { companyId, status: "EN_ATTENTE" },
    include: { flow: { include: { steps: true } } },
  });
  for (const r of pending) {
    if (!r.flow) continue;
    const step = r.flow.steps.find((s) => s.order === r.currentStep);
    if (!step) continue;
    const deadline = new Date(r.createdAt.getTime() + r.flow.escalationHours * 3600_000);
    const alreadyEscalated = r.lastEscalatedAt && r.lastEscalatedAt >= deadline;
    if (now <= deadline || alreadyEscalated) continue;

    const approvers = await resolveApprovers(companyId, r.agencyId, step.approverRoleId, r.flowId);
    for (const uid of approvers.userIds) {
      await notify({
        companyId, userId: uid, type: "alert",
        title: `Escalade — validation en retard`,
        body: `${APPROVAL_DOC_TYPE_LABELS[r.documentType]} ${r.documentId} — ${Number(r.amount).toLocaleString("fr-FR")} FCFA sans réponse depuis ${r.flow.escalationHours} h.`,
        href: "/validation",
      });
    }
    await prisma.approvalRequest.update({ where: { id: r.id }, data: { lastEscalatedAt: now } });
  }
}

// ─── Délégations ────────────────────────────────────────────────────────────

export async function createDelegation(
  ctx: SessionContext,
  input: { fromUserId: string; toUserId: string; startsAt: string; endsAt: string; flowIds?: string },
) {
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (!(endsAt > startsAt)) return { ok: false as const, error: "La fin doit être postérieure au début." };
  if (input.fromUserId === input.toUserId) return { ok: false as const, error: "Le délégant et le délégué doivent être différents." };
  const [from, to] = await Promise.all([
    prisma.user.findFirst({ where: { id: input.fromUserId, companyId: ctx.companyId!, isActive: true, ...hiddenUser }, select: { id: true, name: true } }),
    prisma.user.findFirst({ where: { id: input.toUserId, companyId: ctx.companyId!, isActive: true, ...hiddenUser }, select: { id: true, name: true } }),
  ]);
  if (!from || !to) return { ok: false as const, error: "Utilisateur introuvable ou inactif." };
  const delegation = await prisma.delegation.create({
    data: {
      companyId: ctx.companyId!,
      fromUserId: from.id,
      toUserId: to.id,
      startsAt,
      endsAt,
      flowIds: input.flowIds?.trim() ?? "",
      createdById: ctx.dbUser?.id ?? null,
    },
  });
  await notify({
    companyId: ctx.companyId!, userId: to.id, type: "info",
    title: "Délégation de validation",
    body: `${from.name} vous a délégué ses validations du ${startsAt.toLocaleDateString("fr-FR")} au ${endsAt.toLocaleDateString("fr-FR")}.`,
    href: "/validation",
  });
  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null,
    action: "create", entity: "delegation", entityId: delegation.id,
    detail: `Délégation ${from.name} → ${to.name} du ${startsAt.toISOString()} au ${endsAt.toISOString()}`,
  });
  return { ok: true as const, id: delegation.id };
}

export async function listDelegations(companyId: string) {
  return prisma.delegation.findMany({
    where: { companyId },
    orderBy: { startsAt: "desc" },
    take: 100,
  });
}

export async function deleteDelegation(ctx: SessionContext, id: string) {
  const d = await prisma.delegation.findFirst({ where: { id, companyId: ctx.companyId! } });
  if (!d) return { ok: false as const, error: "Délégation introuvable." };
  await prisma.delegation.delete({ where: { id: d.id } });
  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null,
    action: "delete", entity: "delegation", entityId: d.id,
    detail: `Délégation ${d.fromUserId} → ${d.toUserId} supprimée`,
  });
  return { ok: true as const };
}
