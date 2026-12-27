"use client";

import { DeleteButton } from "@/components/delete-button";
import { DraftEditor } from "@/components/draft-editor";
import { rowEdit } from "@/components/popup";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Banknote, CheckCircle2, Files, Eye, Pencil, Printer, RotateCcw } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { DocumentPreview } from "@/components/document-preview";
import { amount } from "@/lib/format";
import { askRefund } from "@/components/ask-refund";
import { convertSalesDocAction, invoiceSalesDocAction, validateSalesDocAction } from "./actions";
import { STATUS_PILL, isCreditable, isPayable, type SalesDoc } from "./types";

const TABS = [
  { key: "ALL", label: "Tous" },
  { key: "QUOTE", label: "Devis" },
  { key: "ORDER", label: "Commandes" },
  { key: "DELIVERY", label: "Livraisons" },
  { key: "INVOICE", label: "Factures" },
] as const;

const NEXT_LABEL: Record<string, string> = { QUOTE: "Commande", ORDER: "Livraison", DELIVERY: "Facture" };

export function DocumentsWindow(props: { docs: SalesDoc[]; initialTab: string; canCreate: boolean; canValidate: boolean; isAdmin: boolean; cashier?: boolean; pending?: ReactNode }) {
  const router = useRouter();
  const [tab, setTab] = useState(TABS.some((t) => t.key === props.initialTab) ? props.initialTab : "ALL");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; reference: string } | null>(null);
  const [, startTransition] = useTransition();

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return props.docs.filter((d) => d.type !== "CREDIT_NOTE" && (tab === "ALL" || d.type === tab) &&
      (!q || d.reference.toLowerCase().includes(q) || d.customer.toLowerCase().includes(q) || d.status.toLowerCase().includes(q)));
  }, [props.docs, tab, search]);

  function run(id: string, action: (id: string) => Promise<{ ok: boolean; error?: string; reference?: string }>, msg: string) {
    setError(null);
    setNotice(null);
    setPendingId(id);
    startTransition(async () => {
      const res = await action(id);
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(res.reference ? `Document ${res.reference} créé.` : msg); router.refresh(); }
    });
  }

  const totalTtc = list.reduce((s, d) => s + d.total, 0);
  const totalPaid = list.reduce((s, d) => s + d.paid, 0);

  return (
    <Window domain="ventes" eyebrow="Ventes" title="Documents de vente" subtitle="Suivi du cycle devis → commande → livraison → facture : validation et conversion." icon={Files}>
      <Flash notice={notice} error={error} />
      {props.pending}
      <DocumentPreview doc={preview} onClose={() => setPreview(null)} />
      {draftId && <DraftEditor kind="sales" id={draftId} onClose={() => setDraftId(null)} />}
      <section className="card">
        <header className="card-head">
          <div><h2>Documents</h2><p>{list.length} document(s).</p></div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <nav className="seg" aria-label="Type de document">
              {TABS.filter((t) => !props.cashier || (t.key !== "ORDER" && t.key !== "DELIVERY")).map((t) => (
                <button key={t.key} className={tab === t.key ? "is-active" : undefined} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</button>
              ))}
            </nav>
            <input aria-label="Rechercher" style={{ ...fieldInput, width: 200, padding: "7px 10px", fontSize: 12 }} placeholder="Réf., client, statut…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Référence</th><th>Type</th><th>Client</th><th>Date</th><th className="num">Total TTC</th><th className="num">Encaissé</th><th>Statut</th><th /></tr></thead>
            <tbody>
              {list.map((d) => {
                const busy = pendingId === d.id;
                return (
                  <tr key={d.id} {...rowEdit(d.statusKey === "DRAFT" && d.type !== "CREDIT_NOTE" && props.canCreate && (() => setDraftId(d.id)))}>
                    <td className="cell-strong num">{d.reference}</td>
                    <td><span className="pill gray"><i />{d.typeLabel}</span></td>
                    <td className="cell-strong">{d.customer}</td>
                    <td className="cell-muted">{d.date}</td>
                    <td className="num cell-strong">{amount(d.total)}</td>
                    <td className="num">{amount(d.paid)}</td>
                    <td><span className={`pill ${STATUS_PILL[d.statusKey] ?? "gray"}`}><i />{d.status}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <Link className="icon-btn" href={`/documents/${d.id}`} title={`Choisir l'impression A4 ou 80 mm pour ${d.reference}`} aria-label={`Impression ${d.reference}`}
                        style={{ display: "inline-grid", marginRight: 4, verticalAlign: "middle", color: "var(--accent-strong)" }}><Printer size={14} /></Link>
                      <button type="button" className="btn btn-secondary btn-sm" style={{ marginRight: 6 }} aria-label={`Aperçu ${d.reference}`} onClick={() => setPreview(d)}><Eye size={13} /> Aperçu</button>
                      {d.statusKey === "DRAFT" && (props.canValidate || props.cashier) && d.type !== "ORDER" && d.type !== "DELIVERY" && (
                        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(d.id, async (id) => {
                          const res = await validateSalesDocAction(id);
                          if (res.ok && d.type === "CREDIT_NOTE") {
                            const asked = await askRefund(id);
                            if (asked.error) return { ok: false, error: asked.error };
                          }
                          return res;
                        }, `${d.reference} validé.`)}>
                          {busy ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Valider
                        </button>
                      )}
                      {d.statusKey === "DRAFT" && props.canCreate && <DeleteButton kind="salesDraft" id={d.id} name={d.reference} />}
                      {d.statusKey === "DRAFT" && d.type !== "CREDIT_NOTE" && props.canCreate && <button type="button" className="icon-btn" title="Modifier le brouillon" aria-label={`Modifier ${d.reference}`} onClick={() => setDraftId(d.id)}><Pencil size={14} /></button>}
                      {props.isAdmin && d.statusKey !== "DRAFT" && d.statusKey !== "CANCELLED" && (
                        <button type="button" className="btn btn-secondary btn-sm" style={{ marginRight: 4 }} onClick={() => setDraftId(d.id)}><Pencil size={13} /> Modifier</button>
                      )}
                      {d.statusKey === "VALIDATED" && NEXT_LABEL[d.type] && d.type !== "DELIVERY" && props.canCreate && !props.cashier && (
                        <button className="btn btn-secondary btn-sm" disabled={busy} title={`Convertir en ${NEXT_LABEL[d.type].toLowerCase()}`} onClick={() => run(d.id, convertSalesDocAction, "Document converti.")}>
                          {busy ? <Spinner size={13} /> : <ArrowRight size={13} />} {NEXT_LABEL[d.type]}
                        </button>
                      )}
                      {(d.type === "ORDER" || d.type === "DELIVERY" ? d.statusKey === "DRAFT" || d.statusKey === "VALIDATED" : d.type === "QUOTE" && d.statusKey === "VALIDATED") && props.canCreate && props.canValidate && (
                        <button className="btn btn-primary btn-sm" style={{ marginLeft: 4 }} disabled={busy} title="Générer la facture : le stock sort immédiatement"
                          onClick={() => run(d.id, async (id) => {
                            const res = await invoiceSalesDocAction(id);
                            if (res.ok) setTab("INVOICE");
                            return res.ok ? { ok: true } : res;
                          }, `Facture générée depuis ${d.reference}.`)}>
                          {busy ? <Spinner size={13} /> : <ArrowRight size={13} />} Facturer
                        </button>
                      )}
                      {props.cashier && props.canCreate && d.type === "QUOTE" && d.statusKey === "VALIDATED" && !props.docs.some((x) => x.parentId === d.id && x.statusKey !== "CANCELLED") && (
                        <Link className="btn btn-primary btn-sm" style={{ marginLeft: 4 }} href={`/ventes/factures/nouvelle?devis=${d.id}`}><ArrowRight size={13} /> Facturer</Link>
                      )}
                      {props.canCreate && isPayable(d) && (
                        <Link className="btn btn-primary btn-sm" style={{ marginLeft: 4 }} href={`/ventes/reglements?facture=${d.id}`}><Banknote size={13} /> Encaisser</Link>
                      )}
                      {props.canCreate && isCreditable(d) && (
                        <Link className="btn btn-secondary btn-sm" style={{ marginLeft: 4 }} href={`/ventes/avoirs?facture=${d.id}`}><RotateCcw size={13} /> Avoir</Link>
                      )}
                    </td>
                  </tr>
                );
              })}
              {list.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun document.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="tbl-foot">
          <span>{list.length} document(s)</span>
          <span>Total TTC : <b className="num">{amount(totalTtc)} FCFA</b> · Encaissé : <b className="num">{amount(totalPaid)} FCFA</b></span>
        </div>
      </section>
    </Window>
  );
}
