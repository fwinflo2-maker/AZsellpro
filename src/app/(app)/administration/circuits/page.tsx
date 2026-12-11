import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { AdminTabs } from "../admin-tabs";
import { CircuitsClient } from "./circuits-client";
import { APPROVAL_DOC_TYPE_LABELS } from "@/lib/approvals";
import { hiddenUser } from "@/lib/principal-admin";

export const instant = false;

export default async function CircuitsPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");
  // Les circuits de validation sont nationaux : réservés au périmètre entreprise.
  if (ctx.profile.scope === "agency") redirect("/administration");

  const [flows, roles, agencies, users, delegations] = await Promise.all([
    prisma.approvalFlow.findMany({
      where: { companyId: ctx.companyId! },
      include: { steps: { orderBy: { order: "asc" } }, _count: { select: { requests: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.role.findMany({
      where: { OR: [{ companyId: ctx.companyId! }, { companyId: null }] },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.agency.findMany({ where: { companyId: ctx.companyId!, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
    prisma.user.findMany({ where: { companyId: ctx.companyId!, isActive: true, ...hiddenUser }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }),
    prisma.delegation.findMany({
      where: { companyId: ctx.companyId! },
      orderBy: { startsAt: "desc" },
      take: 50,
    }),
  ]);

  const userName = new Map(users.map((u) => [u.id, u.name]));

  return (
    <div className="page-stack erp-home" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head erp-home-head">
        <div>
          <span className="eyebrow">Administration · circuits</span>
          <h1>Circuits de validation</h1>
          <p>Étapes d’approbation par montant, délégations et test à blanc.</p>
        </div>
      </header>
      <AdminTabs />
      <CircuitsClient
        flows={flows.map((f) => ({
          id: f.id,
          name: f.name,
          documentType: f.documentType,
          documentTypeLabel: APPROVAL_DOC_TYPE_LABELS[f.documentType] ?? f.documentType,
          agencyId: f.agencyId,
          agencyLabel: f.agencyId ? (agencies.find((a) => a.id === f.agencyId)?.code ?? f.agencyId) : "Toutes agences",
          escalationHours: f.escalationHours,
          active: f.active,
          requests: f._count.requests,
          steps: f.steps.map((s) => ({
            order: s.order,
            minAmount: Number(s.minAmount),
            maxAmount: s.maxAmount == null ? null : Number(s.maxAmount),
            approverRoleId: s.approverRoleId,
            approverRoleName: roles.find((r) => r.id === s.approverRoleId)?.name ?? "?",
            requiredCount: s.requiredCount,
          })),
        }))}
        roles={roles}
        agencies={agencies}
        users={users}
        delegations={delegations.map((d) => ({
          id: d.id,
          fromUserId: d.fromUserId,
          fromName: userName.get(d.fromUserId) ?? d.fromUserId,
          toUserId: d.toUserId,
          toName: userName.get(d.toUserId) ?? d.toUserId,
          startsAt: d.startsAt.toISOString().slice(0, 10),
          endsAt: d.endsAt.toISOString().slice(0, 10),
          flowIds: d.flowIds,
          active: d.endsAt >= new Date(),
        }))}
        docTypes={Object.entries(APPROVAL_DOC_TYPE_LABELS).map(([value, label]) => ({ value, label }))}
        canEdit={ctx.can("administration", "edit")}
        canDelete={ctx.can("administration", "delete")}
      />
    </div>
  );
}
