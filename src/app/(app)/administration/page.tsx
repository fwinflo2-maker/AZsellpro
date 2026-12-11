import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import {
  Building2, FileCheck2, GitBranch, KeyRound, ScrollText, Settings2,
  ShieldCheck, Users, Activity, ImageIcon, Trophy, MonitorSmartphone, UserRoundCheck, FileBarChart2, SlidersHorizontal,
} from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canAccessDirection, canViewPerformance } from "@/lib/direction";
import { WelcomeBanner } from "@/components/welcome-banner";
import { hiddenRole, hiddenUser } from "@/lib/principal-admin";

export const instant = false;

export default async function AdministrationPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");
  const companyId = ctx.companyId!;

  const [company, agencies, users, drafts, transfers, openSessions, roles] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
    prisma.agency.count({ where: { companyId, isActive: true } }),
    prisma.user.count({ where: { companyId, isActive: true, ...hiddenUser } }),
    prisma.salesDocument.count({ where: { companyId, status: "DRAFT" } }),
    prisma.stockTransfer.count({ where: { companyId, status: { in: ["REQUESTED", "VALIDATED", "SHIPPED"] } } }),
    prisma.cashSession.count({ where: { status: "OPEN", register: { agency: { companyId } } } }),
    prisma.role.count({ where: { companyId, ...hiddenRole } }),
  ]);

  const agencyScope = ctx.profile.scope === "agency";
  const shortcuts = [
    ...(ctx.canManageAgencies ? [{ label: "Agences et sites", detail: "Gérer les implantations et leurs responsables", href: "/administration/agences", icon: Building2 }] : []),
    { label: "Utilisateurs et profils", detail: "Créer les comptes de vos collaborateurs", href: "/administration/utilisateurs", icon: Users },
    ...(!agencyScope ? [
      { label: "Permissions", detail: "Définir les actions autorisées", href: "/administration/permissions", icon: ShieldCheck },
      { label: "Circuits de validation", detail: "Organiser les étapes de décision", href: "/administration/circuits", icon: GitBranch },
      { label: "Logo & en-tête des documents", detail: "Charger le logo et le papier à en-tête des factures", href: "/administration/identite-visuelle", icon: ImageIcon },
      { label: "Paramétrage entreprise", detail: "Informations et réglages généraux", href: "/administration/parametrage", icon: Settings2 },
      { label: "Sécurité", detail: "Politiques de connexion et protection", href: "/administration/securite", icon: KeyRound },
      { label: "Postes desktop", detail: "Listing et révocation des postes Windows", href: "/administration/securite#postes", icon: MonitorSmartphone },
    ] : []),
    { label: "Journal d’audit", detail: "Consulter les actions de l’entreprise", href: "/administration/journal", icon: ScrollText },
    ...(ctx.can("reports", "view") ? [{ label: "États SYSCOHADA", detail: "Accéder aux rapports comptables", href: "/rapports", icon: FileCheck2 }] : []),
    ...(canViewPerformance(ctx) ? [{ label: "Vendeuses (commerciales)", detail: "Ventes comptoir, objectifs journaliers, écarts et marges", href: "/vendeuses", icon: UserRoundCheck }] : []),
    ...(ctx.can("reports", "view") || canViewPerformance(ctx) ? [{ label: "États & rapports", detail: "Ventes, stocks, caisse, clients, exploitation", href: "/rapports/etats", icon: FileBarChart2 }] : []),
    ...(ctx.can("stock", "edit") ? [{ label: "Modifier le stock", detail: "Fixer ou corriger la quantité d'un article", href: "/ajustements", icon: SlidersHorizontal }] : []),
    ...(canViewPerformance(ctx) ? [{ label: "Performance des équipes", detail: "Résultats et classement de chaque collaborateur", href: "/direction/performance", icon: Trophy }] : []),
    ...(canAccessDirection(ctx) ? [{ label: "Supervision multi-agences", detail: "Résultats consolidés du réseau", href: "/direction/synthese", icon: Activity }] : []),
  ];
  const pending = drafts + transfers + openSessions;

  return (
    <div className="page-stack erp-home">
      <header className="page-head erp-home-head">
        <div>
          <span className="eyebrow">Administration entreprise · {ctx.profile.name}</span>
          <h1>{company?.name ?? "Administration"}</h1>
          <p>Gérez les agences, les utilisateurs et les réglages de l’entreprise.</p>
        </div>
      </header>

      <WelcomeBanner ctx={ctx} />

      <section className="erp-home-stats" aria-label="Résumé de l’entreprise">
        {[
          { label: "Agences actives", value: agencies, hint: "Périmètres opérationnels", icon: Building2 },
          { label: "Utilisateurs actifs", value: users, hint: "Comptes entreprise", icon: Users },
          { label: "Profils disponibles", value: roles, hint: "Rôles configurés", icon: ShieldCheck },
          { label: "À traiter", value: pending, hint: `${drafts} brouillons · ${transfers} transferts · ${openSessions} caisses`, icon: FileCheck2 },
        ].map(({ label, value, hint, icon: Icon }) => (
          <article className="erp-stat" key={label}>
            <span className="erp-stat-icon blue"><Icon size={19} strokeWidth={1.9} /></span>
            <span className="erp-stat-copy"><small>{label}</small><b>{value.toLocaleString("fr-FR")}</b><em>{hint}</em></span>
          </article>
        ))}
      </section>

      <section className="erp-launch-group">
        <h2>Gestion de l’entreprise</h2>
        <div className="erp-launch-grid">
          {shortcuts.map(({ label, detail, href, icon: Icon }) => (
            <Link key={href} href={href} className="admin-launch-card">
              <span className="erp-launch-icon"><Icon size={25} strokeWidth={1.8} /></span>
              <b>{label}</b>
              <small>{detail}</small>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
