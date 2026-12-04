import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PermissionsClient } from "./permissions-client";
import { AdminTabs } from "../admin-tabs";

export const instant = false;

export default async function PermissionsPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");

  const roles = await prisma.role.findMany({
    where: { OR: [{ companyId: ctx.companyId! }, { companyId: null }] },
    include: { permissions: true, specialRights: true, _count: { select: { users: true } } },
    orderBy: { name: "asc" },
  });

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <AdminTabs />
      <PermissionsClient
        roles={roles.map((r) => ({
          id: r.id,
          name: r.name,
          scope: r.scope,
          isSystem: r.isSystem,
          users: r._count.users,
          grants: r.permissions.map((p) => ({ module: p.module, action: p.action })),
          specialRights: r.specialRights.map((s) => ({
            agencyId: s.agencyId, code: s.code, numericLimit: s.numericLimit != null ? Number(s.numericLimit) : null,
          })),
        }))}
        canEdit={ctx.can("administration", "edit")}
      />
    </div>
  );
}
