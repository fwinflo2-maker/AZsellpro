import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { PRINCIPAL_ROLE_NAME } from "@/lib/principal-admin";
import { getSuperAdminContext } from "@/lib/superadmin";
import { GodModeButton } from "../god-mode-button";

export const instant = false;

const SECTIONS: { title: string; links: [string, string][] }[] = [
  { title: "Commerce", links: [["Ventes", "/ventes"], ["Point de vente", "/pos"], ["Achats", "/achats"], ["Clients", "/clients"], ["Fournisseurs", "/fournisseurs"], ["Vendeuses", "/vendeuses"]] },
  { title: "Stock", links: [["Articles", "/articles"], ["Stocks", "/stocks"], ["Prix", "/prix"], ["Transferts", "/transferts"], ["Inventaires", "/inventaires"]] },
  { title: "Argent & comptabilité", links: [["Caisses", "/caisses"], ["Caisse coffre", "/caisse-coffre"], ["Banque", "/banque"], ["Comptabilité", "/comptabilite/journal"], ["Fiscalité", "/fiscalite"], ["Rapports", "/rapports/etats"]] },
  { title: "Administration", links: [["Utilisateurs", "/administration/utilisateurs"], ["Profils & droits", "/administration/permissions"], ["Agences", "/administration/agences"], ["Paramétrage", "/administration/parametrage"], ["Journal d'audit", "/administration/journal"], ["Suppression", "/suppression"], ["Zone de danger", "/administration/donnees"]] },
];

export default async function TotalControlPage() {
  await connection();
  if (!(await getSuperAdminContext())) redirect("/connexion");
  const companies = await prisma.company.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, isActive: true,
      users: { where: { isActive: true, role: { name: PRINCIPAL_ROLE_NAME } }, select: { id: true }, take: 1 },
    },
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="page-head">
        <div>
          <span className="eyebrow">Superadmin</span>
          <h1>Contrôle total</h1>
          <p>Entrez dans n&apos;importe quelle entreprise avec tous les droits, directement sur l&apos;écran voulu. Session de 2 h, « Quitter » vous ramène ici. Dans la Zone de danger, c&apos;est votre mot de passe superadmin qui est demandé.</p>
        </div>
      </div>
      {companies.length === 0 && <p className="cell-muted">Aucune entreprise enregistrée.</p>}
      {companies.map((c) => (
        <details key={c.id} className="card" open={companies.length <= 3}>
          <summary style={{ padding: "14px 18px", cursor: "pointer", display: "flex", gap: 10, alignItems: "center" }}>
            <b>{c.name}</b>
            <span className={`pill ${c.isActive ? "green" : "gray"}`}><i />{c.isActive ? "Active" : "Suspendue"}</span>
          </summary>
          <div style={{ padding: "0 18px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
            {c.users.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13 }}>
                Cette entreprise n&apos;a pas d&apos;administrateur principal actif.{" "}
                <Link href={`/superadmin/entreprises/${c.id}`} style={{ color: "var(--accent-strong)" }}>Créez-le ou réactivez-le</Link> pour y entrer.
              </p>
            ) : (
              <>
                <div><GodModeButton companyId={c.id} companyName={c.name} label="Entrer dans le logiciel" /></div>
                {SECTIONS.map((s) => (
                  <div key={s.title}>
                    <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600, marginBottom: 6 }}>{s.title}</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {s.links.map(([label, to]) => <GodModeButton key={to} companyId={c.id} companyName={c.name} label={label} to={to} />)}
                    </div>
                  </div>
                ))}
              </>
            )}
            <div><Link href={`/superadmin/entreprises/${c.id}`} className="cell-muted" style={{ fontSize: 12.5 }}>Fiche de l&apos;entreprise : comptes, mots de passe, agences, suppression →</Link></div>
          </div>
        </details>
      ))}
    </div>
  );
}
