import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { AgencesClient } from "./agences-client";
import { AdminTabs } from "../admin-tabs";
import { hiddenUser } from "@/lib/principal-admin";

export const instant = false;

const TYPE_LABEL: Record<string, string> = { AGENCE: "Agence", DEPOT: "Dépôt", POINT_OF_SALE: "Point de vente" };

export default async function AgencesPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");
  if (!ctx.canManageAgencies) redirect("/administration");

  const agencyScope = ctx.profile.scope === "agency";
  const agencyFilter = agencyScope ? { id: { in: ctx.agencyIds } } : {};
  const userAgencyFilter = agencyScope ? { agencies: { some: { agencyId: { in: ctx.agencyIds } } } } : {};

  const [agencies, users] = await Promise.all([
    prisma.agency.findMany({
      where: { companyId: ctx.companyId!, ...agencyFilter },
      orderBy: { code: "asc" },
      include: {
        _count: { select: { userAgencies: true, cashRegisters: true, documents: true } },
        parent: { select: { code: true, name: true } },
        manager: { select: { name: true } },
      },
    }),
    prisma.user.findMany({
      where: { companyId: ctx.companyId!, isActive: true, ...userAgencyFilter, ...hiddenUser },
      select: { id: true, name: true, role: { select: { scope: true } } },
      orderBy: { name: "asc" },
    }),
  ]);

  return (
    <div className="page-stack erp-home" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head erp-home-head">
        <div>
          <span className="eyebrow">Administration · agences</span>
          <h1>Agences &amp; sites</h1>
          <p>Agences commerciales, dépôts et points de vente de l’entreprise.</p>
        </div>
      </header>
      <AdminTabs />
      <AgencesClient
        agencies={agencies.map((a) => ({
          id: a.id,
          name: a.name,
          code: a.code,
          type: a.type,
          typeLabel: TYPE_LABEL[a.type] ?? a.type,
          address: a.address ?? "",
          phone: a.phone ?? "",
          isActive: a.isActive,
          users: a._count.userAgencies,
          caisses: a._count.cashRegisters,
          documents: a._count.documents,
          parentId: a.parentId ?? "",
          parentLabel: a.parent ? `${a.parent.code} — ${a.parent.name}` : "",
          managerId: a.managerId ?? "",
          managerName: a.manager?.name ?? "",
        }))}
        agencyOptions={agencies.map((a) => ({ id: a.id, label: `${a.code} — ${a.name}` }))}
        userOptions={users.map((u) => ({ id: u.id, label: u.name }))}
        teamOptions={users.filter((u) => u.role.scope === "AGENCY").map((u) => ({ id: u.id, label: u.name }))}
        canEdit={ctx.can("administration", "edit")}
        canCreate={!agencyScope && ctx.can("administration", "create")}
        canDelete={ctx.can("administration", "delete")}
      />
    </div>
  );
}
