import { connection } from "next/server";
import { getSuperAdminContext } from "@/lib/superadmin";
import { companyOverviews } from "@/lib/superadmin-overview";

/** Liste des entreprises au format CSV (ouvrable dans Excel). */
export async function GET() {
  await connection();
  if (!(await getSuperAdminContext())) return new Response("Non autorisé", { status: 401 });
  const rows = await companyOverviews(new Date());
  const cell = (v: string | number) => {
    const s = String(v);
    // Neutralise les formules qu'un tableur exécuterait à l'ouverture.
    return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  const header = ["Entreprise", "Forme", "NIU", "Email", "Téléphone", "Administrateur", "Identifiant", "Statut", "Agences", "Utilisateurs", "Créée le", "Dernière connexion", "Abonnement", "Échéance"];
  const lines = rows.map((c) => [
    c.name, c.legalForm, c.taxId, c.email, c.phone, c.adminName, c.adminLogin,
    !c.isActive ? "Suspendue" : c.setupPending ? "À configurer" : "Active",
    c.agencies, c.users, c.createdAt, c.lastLogin, c.subscription?.plan ?? "", c.subscription?.expiresAt ?? "",
  ].map(cell).join(";"));
  return new Response("﻿" + [header.map(cell).join(";"), ...lines].join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="entreprises.csv"',
      "Cache-Control": "no-store",
    },
  });
}
