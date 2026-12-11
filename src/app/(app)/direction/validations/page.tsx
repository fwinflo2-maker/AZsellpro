import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, isAgencyDirector } from "@/lib/direction";
import { allRequests, listDelegations, APPROVAL_DOC_TYPE_LABELS, APPROVAL_STATUS_LABELS } from "@/lib/approvals";
import { DirectionTabs } from "../direction-tabs";
import { DirectionValidationsClient } from "./validations-client";
import { prisma } from "@/lib/prisma";
import { hiddenUser } from "@/lib/principal-admin";

export const instant = false;

export default async function DirectionValidationsPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canAccessDirection(ctx)) redirect("/dashboard");

  const agencyIds = scopeAgencyIds(ctx);
  const [requests, delegations, users] = await Promise.all([
    allRequests(ctx, 300),
    listDelegations(ctx.companyId!),
    prisma.user.findMany({
      where: { companyId: ctx.companyId!, isActive: true, ...hiddenUser },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  const agencyCode = new Map(ctx.agencies.map((a) => [a.id, a.code]));

  const items = requests
    .filter((r) => !r.agencyId || agencyIds.includes(r.agencyId))
    .map((r) => {
      const step = r.flow?.steps.find((s) => s.order === r.currentStep);
      const approvedAtStep = new Set(
        r.decisions.filter((d) => d.stepOrder === r.currentStep && d.decision === "APPROUVE").map((d) => d.approverId),
      ).size;
      return {
        id: r.id,
        docType: APPROVAL_DOC_TYPE_LABELS[r.documentType] ?? r.documentType,
        documentId: r.documentId,
        amount: Number(r.amount),
        flow: r.flow?.name ?? "—",
        stepOrder: r.currentStep,
        stepRole: step ? `étape ${step.order}` : "?",
        required: step?.requiredCount ?? 1,
        approved: approvedAtStep,
        status: r.status,
        statusLabel: APPROVAL_STATUS_LABELS[r.status] ?? r.status,
        requester: r.requesterId ? nameOf.get(r.requesterId) ?? "?" : "—",
        agency: r.agencyId ? agencyCode.get(r.agencyId) ?? "?" : "Siège",
        date: r.createdAt.toISOString().slice(0, 10),
        decidedAt: r.decidedAt?.toISOString().slice(0, 10) ?? null,
        decisions: r.decisions.map((d) => ({
          approver: nameOf.get(d.approverId) ?? "?",
          decision: d.decision,
          comment: d.comment,
          at: d.decidedAt.toISOString().slice(0, 10),
        })),
        canDecide: r.status === "EN_ATTENTE" && r.requesterId !== ctx.dbUser?.id,
      };
    });

  const pending = items.filter((i) => i.status === "EN_ATTENTE");
  const history = items.filter((i) => i.status !== "EN_ATTENTE");

  const delegationRows = delegations.map((d) => ({
    id: d.id,
    from: nameOf.get(d.fromUserId) ?? "?",
    to: nameOf.get(d.toUserId) ?? "?",
    startsAt: d.startsAt.toISOString().slice(0, 10),
    endsAt: d.endsAt.toISOString().slice(0, 10),
    flowIds: d.flowIds,
  }));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · validations</span>
          <h1>Validations en attente</h1>
          <p>Toutes les demandes de circuits du périmètre — par type et par montant, avec décision et délégation.</p>
        </div>
        <span className="pill amber"><i />{pending.length} en attente</span>
      </header>
      <DirectionValidationsClient
        pending={pending}
        history={history}
        delegations={delegationRows}
        users={users.map((u) => ({ id: u.id, name: u.name, email: u.email }))}
        currentUserId={ctx.dbUser?.id ?? ""}
      />
    </div>
  );
}
