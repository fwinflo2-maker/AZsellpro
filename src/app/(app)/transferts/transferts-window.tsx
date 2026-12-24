"use client";

import { useMemo, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, PackageCheck, Plus, Send, Trash2, Truck, XCircle, Warehouse, Store } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import {
  createTransferAction,
  validateTransferAction,
  shipTransferAction,
  receiveTransferAction,
  cancelTransferAction,
} from "../stocks/actions";
import type { AgencyCol, ItemOption } from "../stocks/types";
import { ComboSelect } from "@/components/combo-select";

interface Transfer {
  id: string;
  reference: string;
  status: string;
  statusLabel: string;
  source: string;
  target: string;
  sourceId: string;
  targetId: string;
  note: string | null;
  date: string;
  lines: { id: string; item: string; quantity: number; received: number }[];
}

const PILL: Record<string, string> = { DRAFT: "gray", REQUESTED: "amber", VALIDATED: "violet", SHIPPED: "blue", RECEIVED: "green", CANCELLED: "red" };
const STEPS = ["Demandé", "Validé", "Expédié", "Reçu"] as const;
const STEP_INDEX: Record<string, number> = { DRAFT: -1, REQUESTED: 0, VALIDATED: 1, SHIPPED: 2, RECEIVED: 3 };

type Line = { key: number; itemId: string; quantity: string };

export function TransfertsWindow(props: {
  transfers: Transfer[];
  items: ItemOption[];
  sourceAgencies: AgencyCol[];
  allAgencies: AgencyCol[];
  defaultAgencyId: string;
  myAgencyIds: string[];
  canCreate: boolean;
  canValidate: boolean;
  canEdit: boolean;
  canCancel: boolean;
  canReceive: boolean;
  direct?: boolean;
}) {
  const router = useRouter();
  const firstTarget = () => props.allAgencies.find((a) => a.id !== props.defaultAgencyId)?.id ?? "";
  const [sourceId, setSourceId] = useState(props.defaultAgencyId);
  const [targetId, setTargetId] = useState(firstTarget);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([{ key: 1, itemId: "", quantity: "1" }]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nextKey = useMemo(() => Math.max(0, ...lines.map((l) => l.key)) + 1, [lines]);

  const active = props.transfers.filter((t) => !["RECEIVED", "CANCELLED"].includes(t.status));
  const history = props.transfers.filter((t) => ["RECEIVED", "CANCELLED"].includes(t.status));
  const inScope = (t: Transfer) => props.myAgencyIds.includes(t.sourceId) || props.myAgencyIds.includes(t.targetId);

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = lines.filter((l) => l.itemId && Number(l.quantity) > 0).map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity) }));
    if (!sourceId || !targetId) return setError("Choisissez l'agence source et l'agence destinataire.");
    if (sourceId === targetId) return setError("La source et la destination doivent être différentes.");
    if (!payload.length) return setError("Ajoutez au moins un article avec une quantité.");
    startTransition(async () => {
      const res = await createTransferAction({ sourceId, targetId, note: note.trim() || undefined, lines: payload });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`Transfert ${res.reference ?? ""} ${props.direct ? "expédié" : "créé"}${res.pending ? " — soumis au circuit de validation" : ""}.`);
      setLines([{ key: 1, itemId: "", quantity: "1" }]);
      setNote("");
      router.refresh();
    });
  }

  function run(id: string, action: (id: string) => Promise<{ ok: boolean; error?: string }>, msg: string) {
    setError(null);
    setNotice(null);
    setPendingId(id);
    startTransition(async () => {
      const res = await action(id);
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(msg); router.refresh(); }
    });
  }

  return (
    <Window domain="stocks" eyebrow="Stock" title="Transferts entre agences" subtitle="Demande, validation, expédition et réception des mouvements de stock entre agences." icon={Truck}>
      <Flash notice={notice} error={error} />

      <div className={props.canCreate ? "win-split" : undefined}>
        {props.canCreate && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouveau transfert</h2><p>{props.direct ? "La marchandise sort du stock aussitôt ; l'agence destinataire confirme la réception." : "La demande suit ensuite le circuit : validation → expédition → réception."}</p></div></header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: Warehouse, label: "Source", name: props.allAgencies.find((a) => a.id === sourceId)?.name ?? "—" }}
                to={{ icon: Store, label: "Destination", name: props.allAgencies.find((a) => a.id === targetId)?.name ?? "À choisir" }}
                value={lines.reduce((s, l) => s + (l.itemId ? Number(l.quantity) || 0 : 0), 0)}
                unit="unité(s)"
                empty="Articles"
              />
              <div className="form-grid-2">
                <label className="field"><span>Agence source</span>
                  <select style={fieldInput} value={sourceId} onChange={(e) => { setSourceId(e.target.value); if (targetId === e.target.value) setTargetId(""); }}>
                    {props.sourceAgencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
                <label className="field"><span>Agence destinataire</span>
                  <select style={fieldInput} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                    <option value="">— Destination —</option>
                    {props.allAgencies.filter((a) => a.id !== sourceId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
              </div>
              <div className="table-wrap">
                <table className="tbl tbl-lines">
                  <thead><tr><th>Article</th><th className="num" style={{ width: 110 }}>Quantité</th><th style={{ width: 36 }} /></tr></thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.key}>
                        <td>
                          <ComboSelect style={fieldInput} value={l.itemId} onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, itemId: e.target.value } : x)))}>
                            <option value="">— Article —</option>
                            {props.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                          </ComboSelect>
                        </td>
                        <td><input style={fieldInput} type="number" min={0} step="any" value={l.quantity}
                          onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, quantity: e.target.value } : x)))} /></td>
                        <td><button type="button" className="icon-btn" disabled={lines.length === 1} aria-label="Supprimer la ligne"
                          onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={14} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLines((ls) => [...ls, { key: nextKey, itemId: "", quantity: "1" }])}>
                  <Plus size={14} /> Ajouter un article
                </button>
              </div>
              <label className="field" style={{ marginTop: 10 }}><span>Motif / note</span>
                <input style={fieldInput} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Réapprovisionnement, renvoi…" />
              </label>
            </div>
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending && !pendingId ? <><Spinner size={13} /> Création…</> : <><Send size={14} /> {props.direct ? "Transférer" : "Créer la demande"}</>}
              </button>
            </footer>
          </form>
        )}

        <section className="card">
          <header className="card-head"><div><h2>Transferts en cours</h2><p>{active.length} transfert(s) à suivre.</p></div></header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {active.length === 0 && <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>Aucun transfert en cours.</p>}
            {active.map((t) => {
              const step = STEP_INDEX[t.status] ?? 0;
              const busy = pendingId === t.id;
              return (
                <div key={t.id} style={{ padding: "12px 14px", border: "1px solid var(--line-2)", borderRadius: 12, background: "var(--surface-2)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <div>
                      <b className="num" style={{ fontSize: 13 }}>{t.reference}</b>
                      <span style={{ marginLeft: 8, fontSize: 11.5, color: "var(--muted)" }}>
                        {t.source} <ArrowRight size={11} style={{ display: "inline", verticalAlign: -1 }} /> {t.target}
                      </span>
                    </div>
                    <span className={`pill ${PILL[t.status] ?? "gray"}`}><i />{t.statusLabel}</span>
                  </div>
                  <div style={{ display: "flex", marginBottom: 10 }}>
                    {STEPS.map((label, i) => {
                      const done = i < step;
                      const current = i === step;
                      return (
                        <div key={label} style={{ flex: 1, textAlign: "center", position: "relative" }}>
                          {i > 0 && <span style={{ position: "absolute", top: 7, right: "50%", width: "100%", height: 2, background: done || current ? "var(--win-color)" : "var(--line)" }} />}
                          <span style={{ position: "relative", zIndex: 1, display: "inline-grid", placeItems: "center", width: 16, height: 16, borderRadius: "50%", background: done || current ? "var(--win-color)" : "var(--surface-3, #e3e8f3)", color: "#fff", fontSize: 9 }}>
                            {done ? "✓" : i + 1}
                          </span>
                          <div style={{ fontSize: 9.5, marginTop: 4, color: done || current ? "var(--ink-2)" : "var(--faint)" }}>{label}</div>
                        </div>
                      );
                    })}
                  </div>
                  <small className="cell-muted" style={{ display: "block", marginBottom: 8 }}>
                    {t.lines.map((l) => `${l.item} ×${amount(l.quantity)}`).join(", ")}
                  </small>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <PdfPreviewButton url={`/api/transferts/${t.id}/pdf`} title={`Reçu de transfert ${t.reference}`} label="Aperçu / Imprimer" className="btn btn-secondary btn-sm" />
                    {t.status === "REQUESTED" && props.canValidate && inScope(t) && (
                      <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(t.id, validateTransferAction, `Transfert ${t.reference} validé.`)}>
                        {busy ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Valider
                      </button>
                    )}
                    {t.status === "VALIDATED" && props.canEdit && props.myAgencyIds.includes(t.sourceId) && (
                      <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(t.id, shipTransferAction, `Transfert ${t.reference} expédié.`)}>
                        {busy ? <Spinner size={13} /> : <Send size={13} />} Expédier
                      </button>
                    )}
                    {t.status === "SHIPPED" && props.canReceive && props.myAgencyIds.includes(t.targetId) && (
                      <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => run(t.id, receiveTransferAction, `Réception de ${t.reference} confirmée.`)}>
                        {busy ? <Spinner size={13} /> : <PackageCheck size={13} />} Confirmer la réception
                      </button>
                    )}
                    {["DRAFT", "REQUESTED", "VALIDATED"].includes(t.status) && props.canCancel && inScope(t) && (
                      <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(t.id, cancelTransferAction, `Transfert ${t.reference} annulé.`)}>
                        {busy ? <Spinner size={13} /> : <XCircle size={13} />} Annuler
                      </button>
                    )}
                    {t.status === "SHIPPED" && !props.myAgencyIds.includes(t.targetId) && (
                      <span style={{ fontSize: 11, color: "var(--muted)", alignSelf: "center" }}>En transit — réception à confirmer par {t.target}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <section className="card">
        <header className="card-head"><div><h2>Historique</h2><p>Transferts reçus ou annulés.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Référence</th><th>Date</th><th>Source</th><th>Destination</th><th>Articles</th><th>Statut</th><th>Reçu</th></tr></thead>
            <tbody>
              {history.map((t) => (
                <tr key={t.id}>
                  <td className="cell-strong num">{t.reference}</td>
                  <td className="cell-muted">{dateFr(t.date)}</td>
                  <td>{t.source}</td>
                  <td>{t.target}</td>
                  <td className="cell-muted" style={{ fontSize: 12 }}>{t.lines.map((l) => `${l.item} ×${amount(l.received || l.quantity)}`).join(", ")}</td>
                  <td><span className={`pill ${PILL[t.status] ?? "gray"}`}><i />{t.statusLabel}</span></td>
                  <td><PdfPreviewButton url={`/api/transferts/${t.id}/pdf`} title={`Reçu de transfert ${t.reference}`} label="Aperçu / Imprimer" className="btn btn-secondary btn-sm" /></td>
                </tr>
              ))}
              {history.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun transfert terminé.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
