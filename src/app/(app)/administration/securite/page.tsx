import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { listCompanyDevices } from "@/lib/sync-server";
import { AdminTabs } from "../admin-tabs";
import { SecuriteAdminClient } from "./securite-admin-client";
import { hiddenRole, hiddenUser } from "@/lib/principal-admin";

export const instant = false;

export default async function AdminSecuritePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");
  // La sécurité est nationale : réservée au périmètre entreprise.
  if (ctx.profile.scope === "agency") redirect("/administration");

  const companyId = ctx.companyId!;
  const [roles, settings, sessions, devices] = await Promise.all([
    prisma.role.findMany({
      where: { OR: [{ companyId }, { companyId: null }], ...hiddenRole },
      select: { id: true, name: true, scope: true, isSystem: true, requiresTwoFactor: true, _count: { select: { users: true } } },
      orderBy: { name: "asc" },
    }),
    getSettings(companyId, "security."),
    prisma.userSession.findMany({
      where: { user: { companyId, ...hiddenUser }, revokedAt: null },
      orderBy: { lastSeenAt: "desc" },
      take: 60,
      include: { user: { select: { id: true, name: true, email: true } } },
    }),
    listCompanyDevices(companyId),
  ]);

  const get = (k: string) => settings.get(`security.${k}`)?.value;
  const complexity = typeof get("passwordComplexity") === "string" ? String(get("passwordComplexity")).split(",").filter(Boolean) : ["upper", "lower", "digit"];

  return (
    <div className="page-stack erp-home" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <AdminTabs />
      <header className="page-head erp-home-head">
        <div>
          <span className="eyebrow">Administration · sécurité</span>
          <h1>Sécurité &amp; accès</h1>
          <p>Politique de mots de passe, sessions et double authentification obligatoire par profil.</p>
        </div>
      </header>
      <SecuriteAdminClient
        canEdit={ctx.can("administration", "edit")}
        policy={{
          passwordMinLength: Number(get("passwordMinLength") ?? 8),
          complexity,
          passwordMaxAgeDays: Number(get("passwordMaxAgeDays") ?? 0),
          passwordHistoryCount: Number(get("passwordHistoryCount") ?? 3),
          sessionIdleMinutes: Number(get("sessionIdleMinutes") ?? 240),
        }}
        roles={roles.map((r) => ({
          id: r.id, name: r.name, scope: r.scope, isSystem: r.isSystem,
          requiresTwoFactor: r.requiresTwoFactor, users: r._count.users,
        }))}
        sessions={sessions.map((s) => ({
          id: s.id,
          userId: s.user.id,
          user: `${s.user.name} (${s.user.email})`,
          ip: s.ip ?? "—",
          userAgent: s.userAgent ?? "Appareil inconnu",
          lastSeenAt: s.lastSeenAt.toISOString().slice(0, 16).replace("T", " "),
        }))}
        devices={devices.map((d) => ({
          id: d.id,
          name: d.name,
          platform: d.platform,
          fingerprintPrefix: d.fingerprintPrefix,
          user: `${d.userName}${d.userEmail ? ` (${d.userEmail})` : ""}`,
          agencyLabel: d.agencyLabel,
          lastSeenAt: d.lastSeenAt.toISOString().slice(0, 16).replace("T", " "),
          lastSyncAt: d.lastSyncAt ? d.lastSyncAt.toISOString().slice(0, 16).replace("T", " ") : "Jamais",
          revoked: Boolean(d.revokedAt),
        }))}
      />
    </div>
  );
}
