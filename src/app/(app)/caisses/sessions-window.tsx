"use client";

import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, ArrowUpFromLine, BookOpen, Lock, Unlock, Wallet, Vault } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { closeSessionAction, openSessionAction } from "./actions";
import type { CashRegister, CashSession } from "./data";
import { EditName } from "@/components/record-editor";

const stamp = (iso: string) => `${dateFr(iso)} ${iso.slice(11, 16)}`;

export function SessionsWindow(props: { sessions: CashSession[]; registers: CashRegister[]; canCreate: boolean; canClose: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const open = props.sessions.filter((s) => s.status === "OPEN");
  const [selectedId, setSelectedId] = useState<string | null>(open[0]?.id ?? props.sessions[0]?.id ?? null);
  const [registerId, setRegisterId] = useState("");
  const [opening, setOpening] = useState("");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const current = props.sessions.find((s) => s.id === selectedId) ?? null;
  const openRegisterIds = new Set(open.map((s) => s.registerId));
  const closedRegisters = props.registers.filter((r) => !openRegisterIds.has(r.id));

  function run(action: () => Promise<{ ok: boolean; error?: string }>, msg: string, after?: () => void) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(msg);
      after?.();
      router.refresh();
    });
  }

  function openSession(e: FormEvent) {
    e.preventDefault();
    if (!registerId) return setError("Choisissez la caisse à ouvrir.");
    run(() => openSessionAction({ registerId, openingAmount: Number(opening) || 0 }), "Caisse ouverte.", () => { setRegisterId(""); setOpening(""); });
  }

  function closeSession(e: FormEvent) {
    e.preventDefault();
    if (!current) return;
    if (counted === "") return setError("Saisissez le montant compté physiquement.");
    run(() => closeSessionAction({ sessionId: current.id, countedAmount: Number(counted) || 0, note: note.trim() || undefined, destination: "head_office" }), `Caisse ${current.register} clôturée : la recette est versée à la caisse coffre. Tirez la pièce avec « Aperçu de la clôture ».`, () => { setCounted(""); setNote(""); });
  }

  return (
    <Window
      domain="caisses"
      eyebrow="Caisse"
      title="Sessions de caisse"
      subtitle="Ouverture avec fond de caisse, suivi du solde, clôture avec comptage et écart."
      icon={Wallet}
      actions={open.length > 0 && props.canCreate ? (
        <>
          <Link className="btn btn-secondary btn-sm" href="/caisses/encaissement"><ArrowDownToLine size={14} /> Encaissement</Link>
          <Link className="btn btn-secondary btn-sm" href="/caisses/encaissement?type=avance"><ArrowDownToLine size={14} /> Avance client</Link>
          <Link className="btn btn-secondary btn-sm" href="/caisses/decaissement"><ArrowUpFromLine size={14} /> Décaissement</Link>
        </>
      ) : undefined}
    >
      <Flash notice={notice} error={error} />

      <div className="win-split">
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {props.canCreate && closedRegisters.length > 0 && (
            <form className="card win-form" onSubmit={openSession}>
              <header className="card-head"><div><h2>Ouvrir une caisse</h2><p>Saisissez le fond de caisse compté à l&apos;ouverture.</p></div></header>
              <div className="card-body">
                <CashFlowVisual
                  from={{ icon: Vault, label: "Origine", name: "Caisse coffre" }}
                  to={{ icon: Wallet, label: "Caisse", name: closedRegisters.find((r) => r.id === registerId)?.name ?? "À choisir" }}
                  value={Number(opening)}
                  empty="Fond"
                />
                <div className="form-grid-2">
                  <label className="field"><span>Caisse</span>
                    <select style={fieldInput} value={registerId} onChange={(e) => setRegisterId(e.target.value)}>
                      <option value="">— Choisir —</option>
                      {closedRegisters.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.agency})</option>)}
                    </select>
                  </label>
                  <label className="field"><span>Fond de caisse (FCFA)</span>
                    <input style={fieldInput} type="number" min={0} value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0" />
                  </label>
                </div>
              </div>
              <EntryHint debit="571 Caisse (fond d'ouverture)" credit="571 Caisse coffre" note="La part non couverte par le coffre va au 471. À la clôture, la recette passe au coffre par le 585 et l'écart au 658 ou au 758." />
              <footer className="win-form-foot">
                <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> Ouverture…</> : <><Unlock size={14} /> Ouvrir la caisse</>}</button>
              </footer>
            </form>
          )}

          <section className="card">
            <header className="card-head"><div><h2>Sessions</h2><p>Cliquer sur une session pour voir son détail.</p></div></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Caisse</th><th>Agence</th><th>Ouverture</th><th className="num">En caisse</th><th>Statut</th></tr></thead>
                <tbody>
                  {props.sessions.map((s) => (
                    <tr key={s.id} className={`is-clickable ${current?.id === s.id ? "is-selected" : ""}`} onClick={() => setSelectedId(s.id)}>
                      <td className="cell-strong"><EditName kind="cashRegister" id={s.registerId}>{s.register}</EditName></td>
                      <td className="cell-muted">{s.agency}</td>
                      <td className="cell-muted">{stamp(s.openedAt)}</td>
                      <td className="num cell-strong">{amount(s.status === "OPEN" ? s.theoretical : s.remaining)}</td>
                      <td><span className={`pill ${s.status === "OPEN" ? "green" : "gray"}`}><i />{s.status === "OPEN" ? "Ouverte" : "Clôturée"}</span></td>
                    </tr>
                  ))}
                  {props.sessions.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune session — ouvrez la première caisse.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {current && (
          <section className="card">
            <header className="card-head">
              <div><h2>{current.register}</h2><p>Ouverte le {stamp(current.openedAt)}{current.closedAt ? ` · clôturée le ${stamp(current.closedAt)}` : ""}</p></div>
              <span className={`pill ${current.status === "OPEN" ? "green" : "gray"}`}><i />{current.status === "OPEN" ? "Ouverte" : "Clôturée"}</span>
            </header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Heure</th><th>Mouvement</th><th className="num">Montant</th><th>Pièce</th></tr></thead>
                <tbody>
                  <tr><td className="cell-muted">—</td><td className="cell-strong">Fond d&apos;ouverture</td><td className="num cell-strong">+{amount(current.opening)}</td><td /></tr>
                  {current.movements.map((m) => (
                    <tr key={m.id}>
                      <td className="cell-muted">{m.time.slice(11, 16)}</td>
                      <td>{m.direction === "IN" ? "Encaissement" : "Décaissement"}{m.reason ? ` — ${m.reason}` : ""}{props.isAdmin && <span style={{ marginLeft: 8 }}><EditName kind="cashMovement" id={m.id}>Modifier</EditName></span>}</td>
                      <td className="num" style={{ color: m.direction === "OUT" ? "var(--red)" : "var(--green)", fontWeight: 650 }}>{m.direction === "IN" ? "+" : "−"}{amount(m.amount)}</td>
                      <td><PdfPreviewButton url={`/api/pieces/${m.id}/pdf?source=mouvement`} title={m.direction === "IN" ? "Bon d'encaissement" : "Bon de décaissement"} label="Aperçu" className="btn btn-secondary btn-sm" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="list-row"><div className="grow"><b>Encaissements</b></div><span className="amount-col num" style={{ color: "var(--green)" }}>+{amount(current.ins)}</span></div>
              <div className="list-row"><div className="grow"><b>Décaissements</b></div><span className="amount-col num" style={{ color: "var(--red)" }}>−{amount(current.outs)}</span></div>
              <div className="list-row"><div className="grow"><b>Solde théorique</b></div><span className="amount-col num solde-total">{amount(current.theoretical)} FCFA</span></div>
              {current.sent !== 0 && (
                <>
                  <div className="list-row"><div className="grow"><b>Montant envoyé</b></div><span className="amount-col num">−{amount(current.sent)} FCFA</span></div>
                  <div className="list-row"><div className="grow"><b>Reste en caisse</b></div><span className="amount-col num">{amount(current.remaining)} FCFA</span></div>
                </>
              )}

              {current.status === "OPEN" && props.canClose && (
                <form onSubmit={closeSession} style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 14px", border: "1px solid var(--line-2)", borderRadius: 10 }}>
                  <b style={{ fontSize: 13 }}>Clôturer la caisse</b>
                  <CashFlowVisual
                    from={{ icon: Wallet, label: "Caisse", name: current.register }}
                    to={{ icon: Vault, label: "Destination", name: "Caisse coffre" }}
                    value={Number(counted)}
                    empty="Recette"
                  />
                  <div className="form-grid-2">
                    <label className="field"><span>Montant compté (FCFA)</span>
                      <input style={fieldInput} type="number" min={0} value={counted} onChange={(e) => setCounted(e.target.value)} />
                    </label>
                    <label className="field"><span>Justification de l&apos;écart</span>
                      <input style={fieldInput} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Si besoin" />
                    </label>
                  </div>
                  <small style={{ color: "var(--muted)" }}>Toute la recette comptée est versée directement à la <b>caisse coffre</b> : la caisse finit à zéro.</small>
                  {counted !== "" && (
                    <small style={{ color: Number(counted) === current.theoretical ? "var(--green)" : "var(--red)" }}>
                      Écart : {amount(Number(counted) - current.theoretical)} FCFA
                    </small>
                  )}
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? <><Spinner size={13} /> Clôture…</> : <><Lock size={13} /> Clôturer</>}</button>
                  </div>
                </form>
              )}

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                <Link className="btn btn-secondary btn-sm" href={`/releves?type=caisse&id=${current.registerId}`}><BookOpen size={13} /> Relevé de caisse</Link>
                <PdfPreviewButton key={`${current.id}-${current.status}-${current.movements.length}`} url={`/api/caisses/cloture/${current.id}/pdf`} title={current.register} label={current.status === "CLOSED" ? "Aperçu de la clôture" : "Aperçu des mouvements"} className="btn btn-primary btn-sm" />
              </div>

              {current.status === "CLOSED" && current.variance != null && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px", borderRadius: 10, background: current.variance === 0 ? "var(--green-soft)" : "var(--red-soft, #fdecec)" }}>
                  <b style={{ color: current.variance === 0 ? "var(--green)" : "var(--red)", fontSize: 12 }}>Écart : {current.variance > 0 ? "+" : ""}{amount(current.variance)} FCFA</b>
                  <span className={`pill ${current.variance === 0 ? "green" : "red"}`}><i />{current.variance === 0 ? "Caisse équilibrée" : "Écart à justifier"}</span>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </Window>
  );
}
