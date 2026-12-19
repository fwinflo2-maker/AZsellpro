import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Download, Plus } from "lucide-react";
import { getSuperAdminContext } from "@/lib/superadmin";
import { companyOverviews } from "@/lib/superadmin-overview";
import { SuperadminCompanies } from "../companies-client";
import { COMPANY_FILTERS, type CompanyFilter } from "../company-filters";

export const instant = false;

export default async function SuperadminCompaniesPage({ searchParams }: { searchParams: Promise<{ filtre?: string }> }) {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");
  const { filtre } = await searchParams;
  const filter: CompanyFilter = COMPANY_FILTERS.find((f) => f.key === filtre)?.key ?? "toutes";
  const companies = await companyOverviews(new Date());

  return (
    <div className="sa-home">
      <div className="page-head">
        <div>
          <span className="eyebrow">Plateforme</span>
          <h1>Entreprises</h1>
          <p>Toutes les entreprises clientes, leur statut et leur abonnement.</p>
        </div>
        <div className="sa-actions">
          <a className="btn btn-secondary" href="/superadmin/export" download><Download size={14} /> Exporter (CSV)</a>
          <Link className="btn btn-primary" href="/superadmin/entreprises/nouvelle"><Plus size={14} /> Nouvelle entreprise</Link>
        </div>
      </div>
      <SuperadminCompanies key={filter} companies={companies} initialFilter={filter} />
    </div>
  );
}
