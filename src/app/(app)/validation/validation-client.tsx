"use client";

import { askText } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { validatePendingAction, decideApprovalAction } from "./actions";

interface PendingItem {
  kind: "sales_doc" | "transfer" | "purchase_order" | "cash_session";
  id: string;
  ref: string;
  type: string;
  agency: string;
  author: string;
  date: string;
  detail: string;
  href: string;
  amount?: number;
}

interface ApprovalItem {
  id: string;
  docType: string;
  documentId: string;
  amount: number;
  flow: string;
  stepOrder: number;
  stepRole: string;
  required: number;
  approved: number;
  requester: string;
  date: string;
}

interface MyApprovalItem {
  id: string;
  docType: string;
  documentId: string;
  amount: number;
  flow: string;
  status: string;
  statusLabel: string;
  requester: string;
  date: string;
  decidedAt: string | null;
  decisions: { approver: string; decision: string; comment: string | null; at: string }[];
}

const KIND_PILL: Record<string, string> = {
  sales_doc: "blue",
  transfer: "violet",
  purchase_order: "amber",
  cash_session: "green",
};

const STATUS_PILL: Record<string, string> = {
  EN_ATTENTE: "amber",
  APPROUVE: "green",
  REFUSE: "red",
  ANNULE: "gray",
};

export function ValidationClient(props: {
  items: PendingItem[];
  approvals: ApprovalItem[];
  myApprovals: MyApprovalItem[];
  canValidateSales: boolean;
  canValidateStock: boolean;
  canValidatePurchases: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const canAct = (kind: string) =>
    (kind === "sales_doc" && props.canValidateSales) ||
    (kind === "transfer" && props.canValidateStock) ||
    (kind === "purchase_order" && props.canValidatePurchases);

  function validate(item: PendingItem) {
    if (!canAct(item.kind)) return;
    setError(null);
    setNotice(null);
    setPendingId(item.id);
    startTransition(async () => {
      const res = await validatePendingAction({ kind: item.kind as "sales_doc" | "transfer" | "purchase_order", id: item.id });
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur de validation.");
      else setNotice("Opération validée.");
    });
  }

  async function decide(item: ApprovalItem, decision: "APPROUVE" | "REFUSE") {
    setError(null);
    setNotice(null);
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
      const res = await decideApprovalAction({ requestId: item.id, decision, comment });
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else setNotice(decision === "APPROUVE" ? "Approbation enregistrée." : "Refus enregistré.");
    });
  }

  return (
    <ModulePage moduleKey="validation">
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      {notice && <p style={{ marginBottom: 12, color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

      {/* ─── Circuits de validation (PROMPT B) ─────────────────────────── */}
      {props.approvals.length > 0 && (
        <section className="card" style={{ marginBottom: 16 }}>
          <header className="card-head">
            <div>
              <h2>Mes validations</h2>
              <p>Demandes de circuits en attente de votre décision — approuvez ou refusez en un clic.</p>
            </div>
            <span className="pill amber"><i />{props.approvals.length} à traiter</span>
          </header>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Type</th><th>Document</th><th className="num">Montant</th><th>Circuit</th>
                  <th>Étape</th><th>Demandeur</th><th>Date</th><th />
                </tr>
              </thead>
              <tbody>
                {props.approvals.map((a) => (
                  <tr key={a.id}>
                    <td className="cell-strong">{a.docType}</td>
                    <td className="cell-muted num">{a.documentId}</td>
                    <td className="num cell-strong">{amount(a.amount)}</td>
                    <td className="cell-muted">{a.flow}</td>
                    <td className="cell-muted">{a.stepOrder} — {a.stepRole} ({a.approved}/{a.required})</td>
                    <td className="cell-muted">{a.requester}</td>
                    <td className="cell-muted">{a.date}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button className="btn btn-primary btn-sm" disabled={pendingId === a.id}
                        onClick={() => decide(a, "APPROUVE")}>
                        {pendingId === a.id ? <Spinner size={13} /> : <CheckCircle2 size={13} />} {pendingId === a.id ? "…" : "Approuver"}
                      </button>
                      <button className="btn btn-secondary btn-sm" disabled={pendingId === a.id}
                        style={{ marginLeft: 6, color: "var(--red)" }}
                        onClick={() => decide(a, "REFUSE")}>
                        {pendingId === a.id ? <Spinner size={13} /> : <XCircle size={13} />} Refuser
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ─── Historique de mes demandes ────────────────────────────────── */}
      {props.myApprovals.length > 0 && (
        <section className="card" style={{ marginBottom: 16 }}>
          <header className="card-head">
            <div>
              <h2>Mes demandes</h2>
              <p>Demandes que j&apos;ai soumises ou auxquelles j&apos;ai participé.</p>
            </div>
          </header>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Type</th><th>Document</th><th className="num">Montant</th><th>Circuit</th>
                  <th>Statut</th><th>Décisions</th><th>Date</th>
                </tr>
              </thead>
              <tbody>
                {props.myApprovals.map((a) => (
                  <tr key={a.id}>
                    <td className="cell-strong">{a.docType}</td>
                    <td className="cell-muted num">{a.documentId}</td>
                    <td className="num cell-strong">{amount(a.amount)}</td>
                    <td className="cell-muted">{a.flow}</td>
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
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ─── Opérations métier en attente (existant) ──────────────────── */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Opérations en attente</h2>
            <p>Documents, transferts, commandes et caisses soumis au circuit classique.</p>
          </div>
          <span className="pill amber"><i />{props.items.length} en attente</span>
        </header>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Référence</th><th>Type</th><th>Agence</th><th>Auteur</th>
                <th>Date</th><th className="num">Montant</th><th>Détail</th><th />
              </tr>
            </thead>
            <tbody>
              {props.items.map((item) => (
                <tr key={`${item.kind}-${item.id}`}>
                  <td className="cell-strong num">{item.ref}</td>
                  <td><span className={`pill ${KIND_PILL[item.kind] ?? "gray"}`}><i />{item.type}</span></td>
                  <td className="cell-muted">{item.agency}</td>
                  <td className="cell-muted">{item.author}</td>
                  <td className="cell-muted">{item.date}</td>
                  <td className="num cell-strong">{item.amount != null ? amount(item.amount) : "—"}</td>
                  <td className="cell-muted" style={{ fontSize: 12 }}>{item.detail}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {canAct(item.kind) && item.kind !== "cash_session" && (
                      <button className="btn btn-secondary btn-sm" disabled={pendingId === item.id}
                        onClick={() => validate(item)}>
                        {pendingId === item.id ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Valider
                      </button>
                    )}
                    <Link className="btn btn-secondary btn-sm" href={item.href} style={{ marginLeft: 6 }}>Ouvrir</Link>
                  </td>
                </tr>
              ))}
              {props.items.length === 0 && (
                <tr><td colSpan={8} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune opération en attente.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </ModulePage>
  );
}
