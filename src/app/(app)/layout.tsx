import { connection } from "next/server";
import { AppShell } from "@/components/app-shell";
import { ChangePasswordForm } from "@/components/change-password-form";
import { getSessionContext } from "@/lib/session";
import { visibleModules } from "@/lib/module-access";
import { prisma } from "@/lib/prisma";
import { TwoFactorSetup } from "./securite/two-factor-setup";

export const instant = false;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const ctx = await getSessionContext();

  // Mot de passe temporaire : l'application reste inaccessible tant que
  // l'utilisateur n'a pas choisi son propre mot de passe.
  if (ctx?.dbUser?.mustChangePassword) {
    return (
      <div className="login-scene">
        <main className="login-glass" style={{ maxWidth: 440 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 18 }}>
            <span style={{ fontSize: 10, fontWeight: 750, letterSpacing: "1.4px", textTransform: "uppercase", color: "var(--accent-strong)" }}>
              AZsellpro+ · Sécurité
            </span>
            <h1 style={{ margin: 0, fontSize: 22, color: "var(--ink)" }}>Changer votre mot de passe</h1>
            <p style={{ margin: 0, color: "var(--muted)", fontSize: 12.5 }}>
              Connecté en tant que <b style={{ color: "var(--ink-2)" }}>{ctx.dbUser.name}</b>
            </p>
          </div>
          <ChangePasswordForm />
        </main>
      </div>
    );
  }

  // 2FA obligatoire pour ce profil et pas encore configurée (PROMPT D §1) :
  // l'application reste inaccessible tant que l'utilisateur n'a pas activé
  // la double authentification et ses codes de secours.
  if (ctx?.mustSetupTwoFactor) {
    return (
      <div className="login-scene">
        <main className="login-glass" style={{ maxWidth: 480 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 18 }}>
            <span style={{ fontSize: 10, fontWeight: 750, letterSpacing: "1.4px", textTransform: "uppercase", color: "var(--accent-strong)" }}>
              AZsellpro+ · Sécurité
            </span>
            <h1 style={{ margin: 0, fontSize: 22, color: "var(--ink)" }}>Double authentification requise</h1>
          </div>
          <TwoFactorSetup userName={ctx.dbUser!.name} />
        </main>
      </div>
    );
  }

  // Écrans visibles = miroir exact des gardes serveur (évite les liens
  // qui mènent à une redirection — ex. Direction générale pour un comptable).
  const [access, company] = await Promise.all([
    ctx ? visibleModules(ctx).then((s) => [...s]) : Promise.resolve(undefined),
    ctx?.companyId
      ? prisma.company.findUnique({
          where: { id: ctx.companyId },
          select: { name: true, legalForm: true, logoUrl: true },
        })
      : Promise.resolve(null),
  ]);

  return (
    <AppShell profile={ctx?.profile ?? null} agencies={ctx?.agencies ?? []} access={access} company={company}>
      {children}
    </AppShell>
  );
}
