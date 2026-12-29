import { BelowCostAlert } from "@/components/below-cost-alert";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { belowCostSales } from "@/lib/below-cost";
import { connection } from "next/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isCashier } from "@/lib/classic-home";
import { cashierMayOpen } from "@/lib/cashier-access";
import { ClassicShell } from "@/components/classic/classic-shell";
import { classicMenus, classicSearchModes, classicSidebar } from "@/lib/classic-home";
import { ChangePasswordForm } from "@/components/change-password-form";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getAvatar } from "@/lib/user-avatar";
import { TwoFactorSetup } from "./securite/two-factor-setup";
import { CompanySetup } from "./company-setup";
import { isSetupPending } from "@/lib/company-setup";
import { getAnnouncement } from "@/lib/announcement";
import { WelcomeSound } from "@/components/welcome-sound";
import { InvoiceDraftSync } from "@/components/invoice-draft-sync";
import { EntryAccounts } from "@/components/entry-hint";
import { configuredAccounts } from "@/lib/settings";
import { leaveGodModeAction } from "@/app/superadmin/god-mode";

export const instant = false;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const ctx = await getSessionContext();

  // Caissière : seules les pages de la vente et de la caisse s'ouvrent, même par adresse directe.
  if (ctx && isCashier(ctx)) {
    const path = (await headers()).get("x-pathname");
    if (path && !cashierMayOpen(path)) redirect("/espace");
  }

  // Mot de passe temporaire : l'application reste inaccessible tant que
  // l'utilisateur n'a pas choisi son propre mot de passe.
  if (ctx?.dbUser?.mustChangePassword && !ctx.godMode) {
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

  // Compte ouvert avec le seul nom de l'administrateur : l'entreprise est à
  // renseigner avant d'entrer dans l'application.
  if (ctx?.companyId && !ctx.godMode && ctx.can("administration", "edit") && (await isSetupPending(ctx.companyId))) {
    return (
      <div className="login-scene">
        <main className="login-glass" style={{ maxWidth: 940, width: "min(940px, 96vw)" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 18 }}>
            <span style={{ fontSize: 10, fontWeight: 750, letterSpacing: "1.4px", textTransform: "uppercase", color: "var(--accent-strong)" }}>
              AZsellpro+ · Première connexion
            </span>
            <h1 style={{ margin: 0, fontSize: 22, color: "var(--ink)" }}>Votre entreprise</h1>
            <p style={{ margin: 0, color: "var(--muted)", fontSize: 12.5 }}>Bienvenue {ctx.dbUser?.name}. En cinq étapes, configurez votre société, votre activité, votre identité visuelle et le modèle de vos factures.</p>
          </div>
          <CompanySetup needsAgency={ctx.agencies.length === 0} />
        </main>
      </div>
    );
  }

  // Menus, raccourcis et modes de recherche : filtrés côté serveur selon les
  // droits effectifs (src/lib/classic-home.ts — miroir des gardes de pages).
  const company = ctx?.companyId
    ? await prisma.company.findUnique({
        where: { id: ctx.companyId },
        select: { name: true, legalForm: true, logoUrl: true },
      })
    : null;
  const avatar = ctx?.companyId && ctx.dbUser ? await getAvatar(ctx.companyId, ctx.dbUser.id) : null;

  const announcement = ctx ? await getAnnouncement() : null;
  const entryAccounts = ctx?.companyId ? await configuredAccounts(ctx.companyId) : {};

  // Toutes les agences autorisées, pas seulement l'agence active. En mode God, la vue
  // est celle du compte ouvert (diagnostic), pas celle d'un administrateur.
  const belowCost = ctx?.companyId && (ctx.dbUser || ctx.godMode)
    ? await belowCostSales({ companyId: ctx.companyId, userId: ctx.dbUser?.id ?? "god", agencyIds: ctx.agencyIds, all: canEditValidated(ctx.dbUser ? { ...ctx, godMode: false } : ctx) })
    : [];

  return (
    <ClassicShell
      avatar={avatar}
      canValidate={ctx ? (["sales", "purchases", "stock", "cash", "accounting"] as const).some((m) => ctx.can(m, "validate")) : false}
      minimal={ctx ? isCashier(ctx) : false}
      profile={ctx?.profile ?? null}
      agencies={ctx?.agencies ?? []}
      company={company}
      menus={ctx ? classicMenus(ctx) : []}
      sidebar={ctx ? classicSidebar(ctx) : []}
      searchModes={ctx ? classicSearchModes(ctx) : []}
    >
      {/* Agences réservées à l'administrateur principal : aucun lien n'y mène pour les autres. */}
      {ctx && !ctx.canManageAgencies && <style>{'a[href="/administration/agences"]{display:none!important}'}</style>}
      <WelcomeSound />
      {ctx?.dbUser && !ctx.readOnly && ctx.can("sales", "create") && <InvoiceDraftSync userId={ctx.dbUser.id} />}
      {ctx?.godMode && (
        <form action={leaveGodModeAction} className="platform-banner warning" role="status" style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "center", flexWrap: "wrap" }}>
          <span><b>Mode God</b> — vous êtes dans « {company?.name} » {ctx.readOnly ? "en mode diagnostic (lecture seule)." : "avec la modification activée."}</span>
          <button type="submit" className="btn btn-secondary btn-sm">Quitter</button>
        </form>
      )}
      {announcement && (
        <p className={`platform-banner ${announcement.level}`} role="status">{announcement.text}</p>
      )}
      <BelowCostAlert sales={belowCost} readOnly={Boolean(ctx?.godMode)} />
      <EntryAccounts map={entryAccounts}>{children}</EntryAccounts>
    </ClassicShell>
  );
}
