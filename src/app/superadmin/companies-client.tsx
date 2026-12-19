"use client";

import { GodModeButton } from "./god-mode-button";
import { DeleteCompanyButton } from "./entreprises/[id]/delete-company-button";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import type { CompanyOverview as CompanyRow } from "@/lib/superadmin-overview";
import { COMPANY_FILTERS, type CompanyFilter } from "./company-filters";

const frDate = (d: string) => (d ? d.split("-").reverse().join("/") : "—");

export function SuperadminCompanies({ companies, initialFilter }: { companies: CompanyRow[]; initialFilter: CompanyFilter }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CompanyFilter>(initialFilter);
  const match = COMPANY_FILTERS.find((f) => f.key === filter)?.match ?? (() => true);
  const shown = companies.filter((c) => match(c) && `${c.name} ${c.email} ${c.phone} ${c.taxId} ${c.adminName} ${c.adminLogin}`.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Entreprises</h2>
          <p>{shown.length} sur {companies.length}. Ouvrez une entreprise pour gérer ses agences, ses utilisateurs et son abonnement.</p>
        </div>
        <input className="sa-search" type="search" placeholder="Rechercher une entreprise, un admin…" aria-label="Rechercher une entreprise" value={query} onChange={(e) => setQuery(e.target.value)} />
      </header>
      <div className="sa-filters" role="group" aria-label="Filtrer les entreprises">
        {COMPANY_FILTERS.map((f) => (
          <button key={f.key} type="button" className={`sa-chip ${filter === f.key ? "is-active" : ""}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label} <b>{companies.filter(f.match).length}</b>
          </button>
        ))}
      </div>
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Entreprise</th>
              <th>Administrateur</th>
              <th className="num">Agences</th>
              <th className="num">Utilisateurs</th>
              <th>Dernière connexion</th>
              <th>Abonnement</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link href={`/superadmin/entreprises/${c.id}`} className="cell-strong" style={{ color: "var(--accent-strong)" }}>{c.name}</Link>{" "}
                  <span className={`pill ${!c.isActive ? "gray" : c.setupPending ? "amber" : "green"}`}><i />{!c.isActive ? "Suspendue" : c.setupPending ? "À configurer" : "Active"}</span>
                  <div className="cell-muted">{[c.legalForm, c.phone, `créée le ${frDate(c.createdAt)}`].filter(Boolean).join(" · ")}</div>
                </td>
                <td>
                  {c.adminName || "—"}
                  <div className="cell-muted">{c.adminLogin}</div>
                </td>
                <td className="num">{c.agenciesActive}<span className="cell-muted">/{c.agencies}</span></td>
                <td className="num">{c.users}</td>
                <td className="cell-muted num">{c.lastLogin ? frDate(c.lastLogin) : "Jamais"}</td>
                <td>
                  {c.subscription ? (
                    <>
                      <span className={`pill ${c.subscriptionState === "ok" ? "blue" : "amber"}`}>
                        {c.subscriptionState === "expired" ? "Expiré" : c.subscriptionState === "soon" ? "Bientôt échu" : c.subscription.plan || "Suivi"}
                      </span>
                      {c.subscription.expiresAt && <div className="cell-muted">{frDate(c.subscription.expiresAt)}</div>}
                    </>
                  ) : <span className="cell-muted">—</span>}
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <GodModeButton companyId={c.id} companyName={c.name} compact />
                  <Link className="btn btn-secondary btn-sm" href={`/superadmin/entreprises/${c.id}`}>Gérer <ArrowRight size={13} /></Link>{" "}
                  <DeleteCompanyButton companyId={c.id} companyName={c.name} agencies={c.agencies} users={c.users} compact />
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>{companies.length ? "Aucune entreprise pour ce filtre." : "Aucune entreprise enregistrée."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
