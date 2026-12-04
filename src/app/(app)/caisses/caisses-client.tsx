"use client";

import { useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { Lock, Plus, Unlock } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { openSessionAction, addMovementAction, closeSessionAction } from "./actions";

interface Register { id: string; name: string; code: string; agency: string; agencyId: string }
interface Movement { id: string; time: string; direction: string; amount: number; reason: string | null; reference: string | null }
interface Session {
  id: string; register: string; registerId: string; agency: string; agencyCode: string;
  openedAt: string; closedAt: string | null;
  opening: number; theoretical: number; closing: number | null; variance: number | null;
  status: string; ins: number; outs: number; movements: Movement[];
}

const inputStyle: CSSProperties = {
  width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

export function CaissesClient(props: {
  registers: Register[];
  sessions: Session[];
  agencies: { id: string; name: string; code: string }[];
  defaultAgencyId: string;
  canCreate: boolean;
  canClose: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Formulaires
  const [openRegister, setOpenRegister] = useState("");
  const [openAmount, setOpenAmount] = useState(0);
  const [mvDirection, setMvDirection] = useState<"IN" | "OUT">("OUT");
  const [mvAmount, setMvAmount] = useState(0);
  const [mvReason, setMvReason] = useState("");
  const [closeCounted, setCloseCounted] = useState<number | null>(null);
  const [closeNote, setCloseNote] = useState("");

  const current = props.sessions.find((s) => s.id === selectedId) ?? props.sessions.find((s) => s.status === "OPEN") ?? props.sessions[0] ?? null;
  const openSession = props.sessions.find((s) => s.status === "OPEN");
  const agencyRegisters = props.registers;

  function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  const fmtDate = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  return (
    <ModulePage moduleKey="caisses">
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}

      <nav className="seg" aria-label="Outils caisses">
        <Link href="/caisses/point-de-vente">Point de vente</Link>
        <Link href="/caisses-banque">Vue caisses &amp; banque</Link>
      </nav>

      <section className="grid grid-main">
        <article className="card">
          <header className="card-head">
            <div>
              <h2>Sessions de caisse</h2>
              <p>Ouverture, mouvements, clôture avec écart automatique.</p>
            </div>
            {props.canCreate && !openSession && (
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <select style={{ ...inputStyle, width: "auto" }} value={openRegister} onChange={(e) => setOpenRegister(e.target.value)}>
                  <option value="">— Caisse —</option>
                  {agencyRegisters.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.agency})</option>)}
                </select>
                <input style={{ ...inputStyle, width: 130 }} type="number" min={0} placeholder="Fond FCFA" value={openAmount || ""}
                  onChange={(e) => setOpenAmount(Number(e.target.value))} />
                <button className="btn btn-primary btn-sm" disabled={pending || !openRegister}
                  onClick={() => run(() => openSessionAction({ registerId: openRegister, openingAmount: openAmount }))}>
                  {pending ? <><Spinner size={13} /> Ouverture…</> : <><Unlock size={13} /> Ouvrir</>}
                </button>
              </div>
            )}
            {openSession && <span className="pill green"><i />Session ouverte — {openSession.register}</span>}
          </header>

          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead><tr><th>Session</th><th>Caisse</th><th>Agence</th><th>Ouverture</th><th className="num">Fond</th><th className="num">Théorique</th><th>Statut</th></tr></thead>
              <tbody>
                {props.sessions.map((s) => (
                  <tr key={s.id} style={{ cursor: "pointer", background: current?.id === s.id ? "var(--surface-2)" : undefined }}
                    onClick={() => setSelectedId(s.id)}>
                    <td className="cell-muted num">{s.id.slice(-6)}</td>
                    <td className="cell-strong">{s.register}</td>
                    <td className="cell-muted">{s.agency}</td>
                    <td className="cell-muted">{fmtDate(s.openedAt)}</td>
                    <td className="num">{amount(s.opening)}</td>
                    <td className="num cell-strong">{amount(s.theoretical)}</td>
                    <td><span className={`pill ${s.status === "OPEN" ? "green" : "gray"}`}><i />{s.status === "OPEN" ? "Ouverte" : "Clôturée"}</span></td>
                  </tr>
                ))}
                {props.sessions.length === 0 && (
                  <tr><td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune session — ouvrez la première caisse.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </article>

        {current && (
          <article className="card">
            <header className="card-head">
              <div>
                <h2>{current.register} — détail</h2>
                <p>Ouverte le {fmtDate(current.openedAt)}{current.closedAt ? ` · clôturée le ${fmtDate(current.closedAt)}` : ""}</p>
              </div>
              <span className={`pill ${current.status === "OPEN" ? "green" : "gray"}`}><i />{current.status === "OPEN" ? "Ouverte" : "Clôturée"}</span>
            </header>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="tbl">
                <thead><tr><th>Heure</th><th>Mouvement</th><th className="num">Montant</th></tr></thead>
                <tbody>
                  <tr><td className="cell-muted">—</td><td className="cell-strong">Fond d&apos;ouverture</td><td className="num cell-strong">+{amount(current.opening)}</td></tr>
                  {current.movements.map((m) => (
                    <tr key={m.id}>
                      <td className="cell-muted">{m.time}</td>
                      <td className="cell-strong">{m.direction === "IN" ? "Encaissement" : "Décaissement"}{m.reason ? ` — ${m.reason}` : ""}</td>
                      <td className="num" style={{ color: m.direction === "OUT" ? "var(--red)" : "var(--green)", fontWeight: 650 }}>
                        {m.direction === "IN" ? "+" : "−"}{amount(m.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="list-row">
                <div className="grow"><b>Encaissements</b><small>{current.movements.filter((m) => m.direction === "IN").length} opérations</small></div>
                <span className="amount-col num" style={{ color: "var(--green)" }}>+{amount(current.ins)}</span>
              </div>
              <div className="list-row">
                <div className="grow"><b>Décaissements</b><small>avances et dépenses autorisées</small></div>
                <span className="amount-col num" style={{ color: "var(--red)" }}>−{amount(current.outs)}</span>
              </div>
              <div className="list-row">
                <div className="grow"><b>Solde théorique</b><small>calculé par le système</small></div>
                <span className="amount-col num">{amount(current.theoretical)} FCFA</span>
              </div>

              {current.status === "OPEN" && props.canCreate && (
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "10px 12px", border: "1px solid var(--line-2)", borderRadius: 10 }}>
                  <select style={{ ...inputStyle, width: "auto" }} value={mvDirection} onChange={(e) => setMvDirection(e.target.value as "IN" | "OUT")}>
                    <option value="OUT">Décaissement</option>
                    <option value="IN">Entrée manuelle</option>
                  </select>
                  <input style={{ ...inputStyle, width: 120 }} type="number" min={0} placeholder="Montant" value={mvAmount || ""} onChange={(e) => setMvAmount(Number(e.target.value))} />
                  <input style={{ ...inputStyle, flex: 1, minWidth: 140 }} placeholder={mvDirection === "OUT" ? "Motif obligatoire…" : "Motif…"} value={mvReason} onChange={(e) => setMvReason(e.target.value)} />
                  <button className="btn btn-secondary btn-sm" disabled={pending || !(mvAmount > 0) || (mvDirection === "OUT" && !mvReason.trim())}
                    onClick={() => run(() => addMovementAction({ sessionId: current.id, direction: mvDirection, amount: mvAmount, reason: mvReason || undefined }).then((r) => { if (r.ok) { setMvAmount(0); setMvReason(""); } return r; }))}>
                    {pending ? <Spinner size={13} /> : <Plus size={13} />} Ajouter
                  </button>
                </div>
              )}

              {current.status === "OPEN" && props.canClose && (
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "10px 12px", border: "1px solid var(--line-2)", borderRadius: 10 }}>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>Comptage physique :</span>
                  <input style={{ ...inputStyle, width: 140 }} type="number" min={0} placeholder="Montant compté" value={closeCounted ?? ""} onChange={(e) => setCloseCounted(Number(e.target.value))} />
                  <input style={{ ...inputStyle, flex: 1, minWidth: 140 }} placeholder="Justification écart (si besoin)…" value={closeNote} onChange={(e) => setCloseNote(e.target.value)} />
                  <button className="btn btn-primary btn-sm" disabled={pending || closeCounted == null}
                    onClick={() => run(() => closeSessionAction({ sessionId: current.id, countedAmount: closeCounted ?? 0, note: closeNote || undefined }))}>
                    {pending ? <><Spinner size={13} /> Clôture…</> : <><Lock size={13} /> Clôturer</>}
                  </button>
                </div>
              )}

              {current.status === "CLOSED" && current.variance != null && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px", borderRadius: 10, background: current.variance === 0 ? "var(--green-soft)" : "var(--red-soft, #fdecec)", border: `1px solid ${current.variance === 0 ? "#bfe6d4" : "#f3c1c1"}` }}>
                  <b style={{ color: current.variance === 0 ? "var(--green)" : "var(--red)", fontSize: 12 }}>
                    Écart : {current.variance > 0 ? "+" : ""}{amount(current.variance)} FCFA
                  </b>
                  <span className={`pill ${current.variance === 0 ? "green" : "red"}`}><i />{current.variance === 0 ? "Caisse équilibrée" : "Écart à justifier"}</span>
                </div>
              )}
            </div>
          </article>
        )}
      </section>
    </ModulePage>
  );
}
