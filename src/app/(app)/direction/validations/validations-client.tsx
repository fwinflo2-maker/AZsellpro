"use client";

import { askText } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, XCircle, UserPlus, Trash2 } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { directionDecideAction, directionDelegateAction, directionDeleteDelegationAction } from "../actions";

interface Item {
  id: string;
  docType: string;
  documentId: string;
  amount: number;
  flow: string;
  stepOrder: number;
  stepRole: string;
  required: number;
  approved: number;
  status: string;
  statusLabel: string;
  requester: string;
  agency: string;
  date: string;
  decidedAt: string | null;
  decisions: { approver: string; decision: string; comment: string | null; at: string }[];
  canDecide: boolean;
}

const STATUS_PILL: Record<string, string> = { EN_ATTENTE: "amber", APPROUVE: "green", REFUSE: "red", ANNULE: "gray" };

export function DirectionValidationsClient(props: {
  pending: Item[];
  history: Item[];
  delegations: { id: string; from: string; to: string; startsAt: string; endsAt: string; flowIds: string }[];
  users: { id: string; name: string; email: string }[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [delegOpen, setDelegOpen] = useState(false);
  const [delegPending, setDelegPending] = useState(false);
  const [, startTransition] = useTransition();

  async function decide(item: Item, decision: "APPROUVE" | "REFUSE") {
    setError(null); setNotice(null);
    let comment: string | undefined;
    if (decision === "REFUSE") {
      const c = await askText("Motif du refus (obligatoire) :");
      if (c === null) return;
      if (!c.trim()) { setError("Le motif de refus est obligatoire."); return; }
      comment = c.trim();
    } else {
      comment = await askText("Commentaire (optionnel) :") ?? undefined;
    }
    setPendingId(item.id);
    startTransition(async () => {
      const res = await directionDecideAction({ requestId: item.id, decision, comment });
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(decision === "APPROUVE" ? "Approbation enregistrée." : "Refus enregistré."); router.refresh(); }
    });
  }

  function delegate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null); setNotice(null); setDelegPending(true);
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const res = await directionDelegateAction({
        fromUserId: String(fd.get("from")), toUserId: String(fd.get("to")),
        startsAt: String(fd.get("startsAt")), endsAt: String(fd.get("endsAt")),
        flowIds: String(fd.get("flowIds") ?? "") || undefined,
      });
      setDelegPending(false);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice("Délégation créée."); setDelegOpen(false); router.refresh(); }
    });
  }

  function removeDelegation(id: string) {
    startTransition(async () => {
      const res = await directionDeleteDelegationAction(id);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else router.refresh();
    });
  }

  const cols = 9;

  return (
    <>
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      {notice && <p style={{ marginBottom: 12, color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

      {/* En attente */}
      <section className="card">
        <header className="card-head">
          <div><h2>Demandes en attente</h2><p>Toutes les demandes du périmètre, triées par montant décroissant.</p></div>
          <button className="btn btn-secondary btn-sm" onClick={() => setDelegOpen((v) => !v)}>
            <UserPlus size={13} /> Déléguer
          </button>
        </header>

        {delegOpen && (
          <form onSubmit={delegate} className="card-body" style={{ borderBottom: "1px solid var(--line, #eef1f6)", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
            <label className="field"><span>De (délégant)</span>
              <select name="from" required defaultValue={props.currentUserId}>
                {props.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select></label>
            <label className="field"><span>À (délégué)</span>
              <select name="to" required>
                <option value="">Choisir…</option>
                {props.users.filter((u) => u.id !== props.currentUserId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select></label>
            <label className="field"><span>Du</span><input name="startsAt" type="date" required /></label>
            <label className="field"><span>Au</span><input name="endsAt" type="date" required /></label>
            <label className="field"><span>Circuits (ids, vide = tous)</span><input name="flowIds" placeholder="optionnel" /></label>
            <div style={{ alignSelf: "end" }}>
              <button className="btn btn-primary btn-sm" type="submit" disabled={delegPending}>
                {delegPending ? <><Spinner size={12} /> …</> : "Créer la délégation"}
              </button>
            </div>
          </form>
        )}

        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Type</th><th>Document</th><th className="num">Montant</th><th>Circuit</th>
                <th>Étape</th><th>Demandeur</th><th>Agence</th><th>Date</th><th />
              </tr>
            </thead>
            <tbody>
              {[...props.pending].sort((a, b) => b.amount - a.amount).map((a) => (
                <tr key={a.id}>
                  <td className="cell-strong">{a.docType}</td>
                  <td className="cell-muted num">{a.documentId}</td>
                  <td className="num cell-strong">{amount(a.amount)}</td>
                  <td className="cell-muted">{a.flow}</td>
                  <td className="cell-muted">{a.stepOrder} — {a.stepRole} ({a.approved}/{a.required})</td>
                  <td className="cell-muted">{a.requester}</td>
                  <td className="cell-muted">{a.agency}</td>
                  <td className="cell-muted">{dateFr(a.date)}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {a.canDecide ? (
                      <>
                        <button className="btn btn-primary btn-sm" disabled={pendingId === a.id} onClick={() => decide(a, "APPROUVE")}>
                          {pendingId === a.id ? <Spinner size={13} /> : <CheckCircle2 size={13} />} {pendingId === a.id ? "…" : "Approuver"}
                        </button>
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === a.id} style={{ marginLeft: 6, color: "var(--red)" }} onClick={() => decide(a, "REFUSE")}>
                          {pendingId === a.id ? <Spinner size={13} /> : <XCircle size={13} />} Refuser
                        </button>
                      </>
                    ) : (
                      <span className="cell-muted" style={{ fontSize: 11.5 }}>{a.requester === "—" ? "" : "propre demande"}</span>
                    )}
                  </td>
                </tr>
              ))}
              {props.pending.length === 0 && (
                <tr><td colSpan={cols} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune validation en attente.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Historique */}
      <section className="card">
        <header className="card-head"><div><h2>Historique</h2><p>Demandes traitées (approuvées, refusées, annulées).</p></div></header>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead>
              <tr><th>Type</th><th>Document</th><th className="num">Montant</th><th>Statut</th><th>Décisions</th><th>Date</th></tr>
            </thead>
            <tbody>
              {props.history.map((a) => (
                <tr key={a.id}>
                  <td className="cell-strong">{a.docType}</td>
                  <td className="cell-muted num">{a.documentId}</td>
                  <td className="num cell-strong">{amount(a.amount)}</td>
                  <td><span className={`pill ${STATUS_PILL[a.status] ?? "gray"}`}><i />{a.statusLabel}</span></td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>
                    {a.decisions.length === 0 && "—"}
                    {a.decisions.map((d, i) => (
                      <div key={i}>{d.approver} : {d.decision === "APPROUVE" ? "approuvé" : "refusé"}{d.comment ? ` — ${d.comment}` : ""}</div>
                    ))}
                  </td>
                  <td className="cell-muted">{a.decidedAt ?? a.date}</td>
                </tr>
              ))}
              {props.history.length === 0 && (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun historique.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Délégations */}
      <section className="card">
        <header className="card-head"><div><h2>Délégations actives et planifiées</h2><p>Transferts temporaires de pouvoir de validation.</p></div></header>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead><tr><th>De</th><th>À</th><th>Du</th><th>Au</th><th>Circuits</th><th /></tr></thead>
            <tbody>
              {props.delegations.map((d) => (
                <tr key={d.id}>
                  <td className="cell-strong">{d.from}</td>
                  <td>{d.to}</td>
                  <td className="cell-muted">{dateFr(d.startsAt)}</td>
                  <td className="cell-muted">{dateFr(d.endsAt)}</td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>{d.flowIds || "Tous"}</td>
                  <td style={{ textAlign: "right" }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => removeDelegation(d.id)} title="Supprimer">
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
              {props.delegations.length === 0 && (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune délégation.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
