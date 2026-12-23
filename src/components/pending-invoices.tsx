"use client";

import { askConfirm, tell } from "@/lib/dialogs";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { removeWipAction } from "@/app/(app)/ventes/wip-actions";
import { DRAFTS_EVENT, mergeServerDrafts, removeInvoiceDraft, type InvoiceDraft } from "@/lib/invoice-draft-store";
import { amount } from "@/lib/format";

const total = (d: InvoiceDraft) => d.form.lines.reduce((s, l) => s + l.quantity * l.unitPrice * (1 - (l.discount || 0) / 100), 0);

/** Saisies de facture pas encore enregistrées (ce poste et les autres). */
export function PendingInvoices({ userId, server }: { userId: string; server: { drafts: InvoiceDraft[]; done: string[] } }) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<InvoiceDraft[]>([]);

  useEffect(() => {
    const load = () => setDrafts(mergeServerDrafts(userId, server));
    load();
    window.addEventListener(DRAFTS_EVENT, load);
    return () => window.removeEventListener(DRAFTS_EVENT, load);
  }, [userId, server]);

  async function remove(id: string) {
    if (!await askConfirm("Supprimer cette saisie en cours ?")) return;
    try {
      await removeWipAction(id, true);
    } catch {
      return tell("Connexion indisponible : réessayez.");
    }
    removeInvoiceDraft(userId, id);
    setDrafts((list) => list.filter((d) => d.id !== id));
    router.refresh();
  }

  if (!drafts.length) return null;
  return (
    <section className="card" style={{ marginBottom: 12 }}>
      <header className="card-head"><div><h2>Factures en cours de saisie</h2><p>Pas encore enregistrées : reprenez-les pour les terminer.</p></div></header>
      <div className="table-wrap">
        <table className="tbl tbl-compact">
          <thead><tr><th>Client</th><th>Dernière saisie</th><th className="num">Lignes</th><th className="num">Montant HT</th><th /></tr></thead>
          <tbody>
            {drafts.map((d) => (
              <tr key={d.id}>
                <td className="cell-strong">{d.label || "Client à préciser"}</td>
                <td className="cell-muted">{new Date(d.updatedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</td>
                <td className="num">{d.payload.lines.length}</td>
                <td className="num">{amount(total(d))}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <Link className="btn btn-primary btn-sm" href={`/ventes/factures/nouvelle?saisie=${encodeURIComponent(d.id)}`}>Reprendre</Link>{" "}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => remove(d.id)}>Supprimer</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
