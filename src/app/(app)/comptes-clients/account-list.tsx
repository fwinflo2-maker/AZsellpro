"use client";

import Link from "next/link";
import { useState } from "react";
import { fieldInput } from "@/components/window";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { amount, dateFr } from "@/lib/format";
import type { ClientAccountRow } from "@/lib/client-accounts";

type Kind = "all" | "customer" | "counter";

export function AccountList({ rows, initialKind }: { rows: ClientAccountRow[]; initialKind: Kind }) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) =>
    (kind === "all" || r.kind === kind)
    && (!needle || [r.name, r.code, r.phone, r.email, r.access?.login].some((v) => v?.toLowerCase().includes(needle))));
  const count = (k: Kind) => rows.filter((r) => k === "all" || r.kind === k).length;

  const listUrl = `/api/comptes-clients/pdf${kind === "all" ? "" : `?type=${kind === "counter" ? "comptoir" : "compte"}`}`;

  return (
    <section className="card">
      <header className="card-head" style={{ flexWrap: "wrap", gap: 8 }}>
        <div><h2>Tous les clients</h2><p>Cliquez un nom pour voir son profil, ses activités et son accès.</p></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {([["all", "Tous"], ["customer", "En compte"], ["counter", "Comptoir"]] as const).map(([k, label]) => (
            <button key={k} type="button" className={`btn btn-sm ${kind === k ? "btn-primary" : "btn-secondary"}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {label} ({count(k)})
            </button>
          ))}
          <input aria-label="Rechercher un client" type="search" placeholder="Nom, téléphone, identifiant…" style={{ ...fieldInput, width: 230 }} value={q} onChange={(e) => setQ(e.target.value)} />
          <PdfPreviewButton key={listUrl} url={listUrl} title="Liste des clients" label="Imprimer la liste" className="btn btn-primary btn-sm" />
        </div>
      </header>
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Client</th><th>Coordonnées</th><th className="num">Factures</th><th className="num">Achats</th><th className="num">Réglé</th><th className="num">Avances</th><th className="num">Solde</th><th>Dernière activité</th><th>Accès en ligne</th><th>État</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/comptes-clients?id=${encodeURIComponent(r.id)}`} className="cell-strong">{r.name}</Link>
                  <div className="cell-muted" style={{ fontSize: 11 }}>{r.kind === "counter" ? `Comptoir${r.agency ? ` · ${r.agency}` : ""}` : r.code}{r.isActive ? "" : " · inactif"}</div>
                </td>
                <td>{r.phone ?? "—"}{(r.address || r.email) && <div className="cell-muted" style={{ fontSize: 11 }}>{[r.address, r.email].filter(Boolean).join(" · ")}</div>}</td>
                <td className="num">{r.invoices}</td>
                <td className="num">{amount(r.purchases)}</td>
                <td className="num">{amount(r.paid)}</td>
                <td className="num cell-muted">{amount(r.advances)}</td>
                <td className="num cell-strong" style={{ color: r.balance < -0.005 ? "var(--red)" : r.balance > 0.005 ? "var(--green)" : undefined }}>
                  {r.balance > 0.005 ? "+ " : r.balance < -0.005 ? "− " : ""}{amount(Math.abs(r.balance))}
                </td>
                <td>{r.lastActivity ? dateFr(r.lastActivity) : "—"}</td>
                <td>{r.access ? <span className={`pill ${r.access.enabled ? "green" : "red"}`}><i />{r.access.login}</span> : <span className="cell-muted">Aucun</span>}</td>
                <td><PdfPreviewButton url={`/api/comptes-clients/releve/pdf?id=${encodeURIComponent(r.id)}`} title={`Relevé — ${r.name}`} label="Relevé" className="btn btn-secondary btn-sm" /></td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={10} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun client.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
