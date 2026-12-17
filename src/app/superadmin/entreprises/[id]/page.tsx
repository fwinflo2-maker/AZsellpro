import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { notFound } from "next/navigation";
import { getSuperAdminContext } from "@/lib/superadmin";
import { prisma } from "@/lib/prisma";
import { AgencyManager } from "./agency-manager-client";
import { UserManager } from "./user-manager-client";
import { DeleteCompanyButton } from "./delete-company-button";
import { ResetAdminPasswordButton } from "./reset-admin-button";
import { PRINCIPAL_ROLE_NAME } from "@/lib/principal-admin";
import { PrincipalAdminCard } from "./principal-admin-card";
import { GodModeButton } from "../../god-mode-button";

export const instant = false;

const TYPE_LABEL: Record<string, string> = { AGENCE: "Agence", DEPOT: "Dépôt", POINT_OF_SALE: "Point de vente" };

export default async function SuperadminCompanyPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");
  const { id } = await params;

  const company = await prisma.company.findUnique({
    where: { id },
    include: {
      agencies: {
        orderBy: { code: "asc" },
        include: {
          _count: { select: { userAgencies: true, cashRegisters: true, documents: true } },
          parent: { select: { code: true, name: true } },
        },
      },
      _count: { select: { users: true, agencies: true } },
    },
  });
  if (!company) notFound();

  const users = await prisma.user.findMany({
    where: { companyId: company.id },
    select: {
      id: true, name: true, email: true, isActive: true, lastLoginAt: true,
      roleId: true, role: { select: { name: true } },
      agencies: { select: { agencyId: true } },
    },
    orderBy: { name: "asc" },
  });

  // Compte administrateur = premier utilisateur créé à l'onboarding.
  const adminUser = await prisma.user.findFirst({
    where: { companyId: company.id },
    orderBy: { createdAt: "asc" },
    select: { name: true, email: true },
  });

  const principal = await prisma.user.findFirst({
    where: { companyId: company.id, role: { name: PRINCIPAL_ROLE_NAME } },
    select: { email: true },
  });

  const roles = await prisma.role.findMany({
    where: { OR: [{ companyId: company.id }, { companyId: null }] },
    select: { id: true, name: true, scope: true },
    orderBy: { name: "asc" },
  });

  const activity = await prisma.auditLog.findMany({
    where: { companyId: company.id },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  const activityUserIds = [...new Set(activity.map((l) => l.userId).filter((x): x is string => Boolean(x)))];
  const activityUsers = await prisma.user.findMany({
    where: { id: { in: activityUserIds } },
    select: { id: true, name: true },
  });
  const activityUserName = new Map(activityUsers.map((u) => [u.id, u.name]));

  const agencyRows = company.agencies.map((a) => ({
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
    parentLabel: a.parent ? `${a.parent.code} — ${a.parent.name}` : "",
  }));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="page-head">
        <div>
          <span className="eyebrow"><Link href="/superadmin" style={{ color: "var(--accent-strong)" }}>← Toutes les entreprises</Link></span>
          <h1>{company.name}</h1>
          <p>
            {[company.legalForm, company.taxId, company.rccm].filter(Boolean).join(" · ") || "Entreprise enregistrée"}
            {" — "}{company._count.agencies} agence(s), {company._count.users} utilisateur(s)
          </p>
        </div>
        <div className="head-actions">
          <span className={`pill ${company.isActive ? "green" : "gray"}`}><i />{company.isActive ? "Active" : "Inactive"}</span>
          <GodModeButton companyId={company.id} companyName={company.name} />
          <DeleteCompanyButton
            companyId={company.id}
            companyName={company.name}
            agencies={company._count.agencies}
            users={company._count.users}
          />
        </div>
      </div>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        <PrincipalAdminCard companyId={company.id} login={principal?.email ?? null} />
        <div className="card" style={{ padding: "16px 18px" }}>
          <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>Contact</div>
          <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-2)", lineHeight: 1.7 }}>
            <div>{company.email || "—"}</div>
            <div>{company.phone || "—"}</div>
            <div className="cell-muted">{company.address || "Adresse non renseignée"}</div>
          </div>
        </div>
        <div className="card" style={{ padding: "16px 18px" }}>
          <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>Identifiants légaux</div>
          <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-2)", lineHeight: 1.7 }}>
            <div>N° fiscal : {company.taxId || "—"}</div>
            <div>RCCM : {company.rccm || "—"}</div>
            <div>Capital : {company.shareCapital ? `${Number(company.shareCapital).toLocaleString("fr-FR")} FCFA` : "—"}</div>
          </div>
        </div>
        <div className="card" style={{ padding: "16px 18px" }}>
          <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>Périmètre</div>
          <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-2)", lineHeight: 1.7 }}>
            <div>{company._count.agencies} agence(s) / site(s)</div>
            <div>{company._count.users} compte(s) utilisateur</div>
            <div className="cell-muted">Créée le {company.createdAt.toISOString().slice(0, 10)}</div>
          </div>
        </div>
        {adminUser && (
          <div className="card" style={{ padding: "16px 18px" }}>
            <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>Compte administrateur</div>
            <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-2)", lineHeight: 1.7 }}>
              <div className="cell-strong">{adminUser.name}</div>
              <div className="cell-muted">{adminUser.email}</div>
            </div>
            <ResetAdminPasswordButton companyId={company.id} adminEmail={adminUser.email} />
          </div>
        )}
      </section>

      <AgencyManager companyId={company.id} agencies={agencyRows} />

      <section className="card">
        <header className="card-head">
          <div>
            <h2>Activité récente</h2>
            <p>10 dernières actions tracées dans le journal d’audit de cette entreprise.</p>
          </div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Entité</th><th>Détail</th></tr></thead>
            <tbody>
              {activity.map((l) => (
                <tr key={l.id}>
                  <td className="cell-muted num" style={{ whiteSpace: "nowrap" }}>{l.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td>
                  <td className="cell-muted">{l.userId ? activityUserName.get(l.userId) ?? "—" : "système"}</td>
                  <td><span className="pill blue"><i />{l.action}</span></td>
                  <td className="cell-muted">{l.entity}</td>
                  <td className="cell-muted" style={{ maxWidth: 320 }}>{l.detail ?? "—"}</td>
                </tr>
              ))}
              {activity.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune activité.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <UserManager
        companyId={company.id}
        users={users.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          isActive: u.isActive,
          lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
          roleName: u.role.name,
          roleId: u.roleId,
          agencyIds: u.agencies.map((a) => a.agencyId),
        }))}
        roles={roles}
        agencies={company.agencies.map((a) => ({ id: a.id, code: a.code, name: a.name }))}
      />
    </div>
  );
}
