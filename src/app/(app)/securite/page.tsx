import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { listUserSessions, getPasswordPolicy } from "@/lib/security";
import { SecuriteClient } from "./securite-client";

export const instant = false;

export default async function SecuritePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) redirect("/connexion");

  const user = ctx.dbUser;
  const [sessions, policy] = await Promise.all([
    listUserSessions(user.id),
    getPasswordPolicy(ctx.companyId),
  ]);

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 860 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Mon compte</span>
          <h1>Sécurité</h1>
          <p>Double authentification, sessions actives et restrictions de connexion.</p>
        </div>
      </header>
      <SecuriteClient
        totpEnabled={user.totpEnabled}
        backupCodesCount={Array.isArray(user.backupCodes) ? user.backupCodes.length : 0}
        mustSetup={ctx.mustSetupTwoFactor}
        twoFactorRequiredByRole={user.role.requiresTwoFactor}
        restrictions={{
          hoursStart: user.allowedHoursStart ?? "",
          hoursEnd: user.allowedHoursEnd ?? "",
          ips: Array.isArray(user.allowedIps) ? (user.allowedIps as string[]).join(", ") : "",
        }}
        sessions={sessions.map((s) => ({
          id: s.id,
          ip: s.ip ?? "—",
          userAgent: s.userAgent ?? "Appareil inconnu",
          createdAt: s.createdAt.toISOString().slice(0, 16).replace("T", " "),
          lastSeenAt: s.lastSeenAt.toISOString().slice(0, 16).replace("T", " "),
          current: s.id === ctx.sessionId,
          revoked: s.revokedAt != null,
        }))}
        policy={{
          minLength: policy.minLength,
          maxAgeDays: policy.maxAgeDays,
          complexity: [
            policy.requireUpper && "majuscule",
            policy.requireLower && "minuscule",
            policy.requireDigit && "chiffre",
            policy.requireSpecial && "spécial",
          ].filter(Boolean).join(", ") || "aucune",
        }}
      />
    </div>
  );
}
