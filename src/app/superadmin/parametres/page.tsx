import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSuperAdminContext } from "@/lib/superadmin";
import { getPlatformSettings } from "@/lib/platform-settings";
import { prisma } from "@/lib/prisma";
import { ParametresClient } from "./parametres-client";

export const instant = false;

function fmtDate(d: Date | null) {
  return d ? d.toISOString().slice(0, 16).replace("T", " ") : "—";
}

export default async function SuperadminParametresPage() {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");

  const [settings, superAdmins, sessions] = await Promise.all([
    getPlatformSettings(),
    prisma.superAdmin.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        sessions: {
          where: { revokedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true },
        },
        _count: { select: { sessions: true } },
      },
    }),
    prisma.superAdminSession.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: "desc" },
      take: 50,
      include: { superAdmin: { select: { name: true, email: true } } },
    }),
  ]);


  const adminRows = superAdmins.map((a) => ({
    id: a.id,
    name: a.name,
    email: a.email,
    isActive: a.isActive,
    lastLoginAt: fmtDate(a.lastLoginAt),
    activeSessions: a.sessions.length,
  }));

  const sessionRows = sessions.map((s) => ({
    id: s.id,
    adminName: s.superAdmin.name,
    adminEmail: s.superAdmin.email,
    ip: s.ip ?? "—",
    userAgent: s.userAgent ?? "—",
    createdAt: fmtDate(s.createdAt),
    lastSeenAt: fmtDate(s.lastSeenAt),
    expiresAt: fmtDate(s.expiresAt),
    isCurrent: s.id === ctx.sessionId,
  }));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="page-head">
        <div>
          <span className="eyebrow">Supervision plateforme</span>
          <h1>Paramètres</h1>
          <p>Paramètres globaux de la plateforme, comptes superadmin et sessions actives.</p>
        </div>
        <div className="head-actions">
          <Link className="btn btn-secondary" href="/superadmin">Retour au tableau de bord</Link>
        </div>
      </div>

      <ParametresClient
        settings={settings}
        currentAdmin={{ id: ctx.admin.id, name: ctx.admin.name, email: ctx.admin.email }}
        superAdmins={adminRows}
        sessions={sessionRows}
      />
    </div>
  );
}
