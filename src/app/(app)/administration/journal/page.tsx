import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { verifyAuditChain } from "@/lib/security";
import { JournalClient } from "./journal-client";
import { AdminTabs } from "../admin-tabs";

export const instant = false;

export default async function JournalPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");

  const companyId = ctx.companyId!;
  const [logs, users, agencies, chain] = await Promise.all([
    prisma.auditLog.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    prisma.user.findMany({ where: { companyId }, select: { id: true, email: true, name: true } }),
    prisma.agency.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }),
    verifyAuditChain(companyId),
  ]);

  const userById = new Map(users.map((u) => [u.id, `${u.name} (${u.email})`]));
  const agencyById = new Map(agencies.map((a) => [a.id, a.code]));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <AdminTabs />
      <JournalClient
        logs={logs.map((l) => ({
          id: l.id,
          date: l.createdAt.toISOString().slice(0, 19).replace("T", " "),
          userId: l.userId ?? "",
          user: l.userId ? (userById.get(l.userId) ?? l.userId.slice(0, 8)) : "Système",
          agency: l.agencyId ? (agencyById.get(l.agencyId) ?? "—") : "—",
          action: l.action,
          entity: l.entity,
          entityId: l.entityId ?? "",
          detail: l.detail ?? "",
          ip: l.ip ?? "",
        }))}
        users={users.map((u) => ({ id: u.id, label: `${u.name} (${u.email})` }))}
        chain={{ ok: chain.ok, checked: chain.checked, brokenId: chain.brokenId ?? null }}
        canExport={ctx.can("administration", "export")}
      />
    </div>
  );
}
