// Fenêtre « Caisse coffre » : solde, recettes des agences à recevoir, sorties en
// attente et derniers mouvements. Chaque opération ouvre sa propre fenêtre.

import { transferDestination } from "@/lib/transfer-label";
import Link from "next/link";
import { ArrowDownToLine, ArrowUpFromLine, BookOpen, Building2, HandCoins, Landmark, Receipt, Vault } from "lucide-react";
import { Window, Stat, StatRow } from "@/components/window";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { amount, dateFr } from "@/lib/format";
import { todayIso } from "@/lib/account-statement";
import { loadCoffre } from "./data";
import { EditName } from "@/components/record-editor";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { ConfirmButton } from "./coffre-forms";

export const instant = false;

export default async function CaisseCoffrePage() {
  const { ctx, coffre, balance, movements, incoming, outgoing } = await loadCoffre();
  const isAdmin = canEditValidated(ctx);
  const sum = (rows: { amount: number }[]) => rows.reduce((s, t) => s + t.amount, 0);
  const today = todayIso();
  const statement = `type=coffre&id=${coffre.registerId}&du=${today.slice(0, 4)}-01-01&au=${today}`;
  const operations = [
    { href: "/caisse-coffre/transfert-agence", label: "Transférer vers une caisse", icon: Building2 },
    { href: "/caisse-coffre/versement-banque", label: "Transférer vers la banque", icon: Landmark },
    { href: "/caisse-coffre/retrait-banque", label: "Retrait banque (chèque, virement, cash)", icon: ArrowDownToLine },
    { href: "/caisse-coffre/fournisseur", label: "Règlement fournisseur", icon: HandCoins },
    { href: "/caisse-coffre/depense", label: "Dépense (codes SYSCOHADA)", icon: Receipt },
    { href: "/caisse-coffre/entree", label: "Autre entrée au coffre", icon: ArrowUpFromLine },
  ];

  return (
    <Window
      domain="caisses"
      eyebrow={`Trésorerie · ${coffre.agencyName}`}
      title="Caisse coffre"
      subtitle="Reçoit les recettes des agences, alimente les agences et la banque, paie fournisseurs et dépenses."
      icon={Vault}
      actions={(
        <>
          <Link className="btn btn-secondary btn-sm" href={`/releves?${statement}`}><BookOpen size={14} /> Relevé du coffre</Link>
          <PdfPreviewButton url={`/api/releves?${statement}&format=pdf`} title="Relevé de la caisse coffre" className="btn btn-secondary btn-sm" />
        </>
      )}
    >
      <StatRow>
        <Stat label="Solde du coffre" value={`${amount(balance)} FCFA`} tone="accent" />
        <Stat label="Recettes à recevoir" value={`${amount(sum(incoming))} FCFA`} />
        <Stat label="Sorties à confirmer" value={`${amount(sum(outgoing))} FCFA`} />
      </StatRow>

      <nav aria-label="Opérations du coffre" style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))" }}>
        {operations.map((o) => (
          <Link key={o.href} href={o.href} className="card" style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", fontWeight: 600, fontSize: 13.5 }}>
            <o.icon size={19} style={{ color: "var(--accent-strong)", flexShrink: 0 }} aria-hidden />
            {o.label}
          </Link>
        ))}
      </nav>

      <section className="card">
        <header className="card-head"><div><h2>Recettes des agences à recevoir</h2><p>Les recettes de clôture entrent automatiquement au coffre. Ici n&apos;apparaissent que les versements faits en cours de journée : confirmez une fois l&apos;argent compté.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Envoi</th><th>Caisse d&apos;origine</th><th className="num">Montant</th><th>Action</th></tr></thead>
            <tbody>
              {incoming.map((t) => (
                <tr key={t.id}>
                  <td><b className="num">{t.reference}</b><br /><small className="cell-muted">{dateFr(t.createdAt)} · {t.createdByName}</small></td>
                  <td>{t.register}</td>
                  <td className="num cell-strong">{amount(t.amount)}</td>
                  <td><ConfirmButton id={t.id} question={`Confirmer la réception de ${amount(t.amount)} FCFA (${t.reference}) dans la caisse coffre ?`} label="Recevoir au coffre" /></td>
                </tr>
              ))}
              {incoming.length === 0 && <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune recette en attente.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {outgoing.length > 0 && (
        <section className="card">
          <header className="card-head"><div><h2>Sorties du coffre à confirmer</h2><p>Dépôt en banque : confirmez quand le bordereau est revenu. Envoi à une agence : la caissière de l&apos;agence confirme la réception dans sa caisse.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Envoi</th><th>Destination</th><th className="num">Montant</th><th>Action</th></tr></thead>
              <tbody>
                {outgoing.map((t) => (
                  <tr key={t.id}>
                    <td><b className="num">{t.reference}</b><br /><small className="cell-muted">{dateFr(t.createdAt)} · {t.createdByName}</small></td>
                    <td>{transferDestination(t)}</td>
                    <td className="num cell-strong">{amount(t.amount)}</td>
                    <td>{t.destination === "bank"
                      ? <ConfirmButton id={t.id} question={`Confirmer le dépôt en banque de ${amount(t.amount)} FCFA (${t.reference}) ?`} label="Confirmer le dépôt" />
                      : <span className="pill amber"><i />En attente de l&apos;agence</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <header className="card-head"><div><h2>Derniers mouvements du coffre</h2><p>Historique complet et PDF dans le relevé du coffre.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Libellé</th><th>Compte</th><th>Effectué par</th><th>Référence</th><th className="num">Montant</th><th>Pièce</th></tr></thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id}>
                  <td className="cell-muted">{dateFr(m.at)}</td>
                  <td className="cell-wrap">{m.reason ?? (m.direction === "IN" ? "Entrée" : "Sortie")}{m.party && <div className="cell-muted">Bénéficiaire : {m.party}</div>}{isAdmin && <div><EditName kind="cashMovement" id={m.id}>Modifier / supprimer</EditName></div>}</td>
                  <td className="cell-muted">{m.account}</td>
                  <td>{m.by}</td>
                  <td className="cell-muted">{m.reference ?? "—"}</td>
                  <td className="num cell-strong" style={{ color: m.direction === "OUT" ? "var(--red)" : "var(--green)" }}>{m.direction === "IN" ? "+" : "−"}{amount(m.amount)}</td>
                  <td><PdfPreviewButton url={`/api/pieces/${m.id}/pdf?source=mouvement`} title={m.direction === "IN" ? "Bon d'encaissement" : "Bon de décaissement"} label="Aperçu" className="btn btn-secondary btn-sm" /></td>
                </tr>
              ))}
              {movements.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement. Le coffre démarre à zéro : utilisez « Retrait banque » ou « Autre entrée au coffre » pour l&apos;approvisionner.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
