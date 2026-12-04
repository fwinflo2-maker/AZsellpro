"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Landmark,
  Link2,
  Lock,
  Scale,
  Unlink,
  Wallet,
} from "lucide-react";
import { closeSessionAction } from "../caisses/actions";
import { reconcileAction, setStatementAction } from "../banque/actions";
import { Spinner } from "@/components/spinner";
import { amount, dateFr, fcfa } from "@/lib/format";

const REASON_LABEL: Record<string, string> = {
  sale: "Vente",
  purchase: "Achat",
  transfer: "Transfert",
  inventory: "Inventaire",
  adjustment: "Ajustement",
  null: "—",
};

const TX_TYPE_LABEL: Record<string, string> = {
  DEPOSIT: "Dépôt",
  WITHDRAWAL: "Retrait",
  TRANSFER_IN: "Virement reçu",
  TRANSFER_OUT: "Virement émis",
  FEE: "Frais",
};


interface SessionData {
  id: string;
  registerLabel: string;
  agencyCode: string;
  openedAt: string;
  cashier: string;
  openingAmount: number;
  movements: {
    id: string;
    direction: string;
    amount: number;
    reason: string | null;
    reference: string | null;
    date: string;
  }[];
}

interface BankTx {
  id: string;
  type: string;
  amount: number;
  label: string | null;
  reference: string | null;
  date: string;
  reconciled: boolean;
}

interface BankAccountData {
  id: string;
  name: string;
  bankName: string | null;
  accountNumber: string | null;
  agencyLabel: string;
  balance: number;
  statementBalance: number;
  statementDate: string | null;
  gap: number;
  transactions: BankTx[];
}

interface TreasuryRow {
  id: string;
  code: string;
  name: string;
  cash: number;
  bank: number;
  total: number;
}

interface Echeance {
  id: string;
  date: string;
  kind: "in" | "out";
  kindLabel: string;
  party: string;
  reference: string;
  agencyCode: string;
  amount: number;
}

export function CaissesBanqueClient(props: {
  session: SessionData | null;
  accounts: BankAccountData[];
  treasury: TreasuryRow[];
  echeances: Echeance[];
  canCloseCash: boolean;
  canBankEdit: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // ─── Caisse ──────────────────────────────────────────────────────────
  const [counted, setCounted] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [showClose, setShowClose] = useState(false);

  const sessionStats = useMemo(() => {
    if (!props.session) return null;
    const ins = props.session.movements
      .filter((m) => m.direction === "IN")
      .reduce((s, m) => s + m.amount, 0);
    const outs = props.session.movements
      .filter((m) => m.direction === "OUT")
      .reduce((s, m) => s + m.amount, 0);
    const theoretical = props.session.openingAmount + ins - outs;
    const countedNum = counted === "" ? null : Number(counted);
    const variance = countedNum === null ? null : countedNum - theoretical;
    return { ins, outs, theoretical, countedNum, variance };
  }, [props.session, counted]);

  function closeCash() {
    if (!props.session || sessionStats?.countedNum == null) return;
    setError(null);
    setPending("close");
    startTransition(async () => {
      const res = await closeSessionAction({
        sessionId: props.session!.id,
        countedAmount: sessionStats!.countedNum!,
        note: closeNote || undefined,
      });
      setPending(null);
      if (res.ok) {
        setShowClose(false);
        setNotice("Session de caisse clôturée — soldes et écart enregistrés.");
        router.refresh();
      } else {
        setError(res.error ?? "Erreur lors de la clôture.");
      }
    });
  }

  // ─── Rapprochement bancaire ──────────────────────────────────────────
  const [accountId, setAccountId] = useState(props.accounts[0]?.id ?? "");
  const account = props.accounts.find((a) => a.id === accountId) ?? props.accounts[0] ?? null;
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);
  const [statementInput, setStatementInput] = useState("");

  const selectedTx = account?.transactions.find((t) => t.id === selectedTxId) ?? null;

  function reconcile(txId: string, flag: boolean) {
    setError(null);
    setPending(`recon-${txId}`);
    startTransition(async () => {
      const res = await reconcileAction(txId, flag);
      setPending(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else router.refresh();
    });
  }

  function saveStatement() {
    if (!account || statementInput === "") return;
    setError(null);
    setPending("statement");
    startTransition(async () => {
      const res = await setStatementAction(account.id, Number(statementInput));
      setPending(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else {
        setStatementInput("");
        setNotice("Solde de relevé mis à jour.");
        router.refresh();
      }
    });
  }

  // ─── Trésorerie & échéances ──────────────────────────────────────────
  const maxTreasury = Math.max(1, ...props.treasury.map((t) => Math.abs(t.total)));
  const totalEncaisse = props.echeances.filter((e) => e.kind === "in").reduce((s, e) => s + e.amount, 0);
  const totalPayer = props.echeances.filter((e) => e.kind === "out").reduce((s, e) => s + e.amount, 0);

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Trésorerie</span>
          <h1>Caisses &amp; banque</h1>
          <p>Session de caisse du jour, rapprochement bancaire, trésorerie par agence et échéances à 7 jours.</p>
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}
      {notice && <p style={{ margin: 0, color: "var(--green)", fontSize: 12.5 }}>{notice}</p>}

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", alignItems: "start", gap: 20 }}>
        {/* ═══ Colonne gauche : caisse du jour ═══ */}
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Caisse — session du jour</h2>
              <p>
                {props.session
                  ? `${props.session.registerLabel} · ${props.session.agencyCode} · ${props.session.cashier} · ouverte à ${new Date(props.session.openedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`
                  : "Aucune session de caisse ouverte"}
              </p>
            </div>
            <Wallet size={16} style={{ color: "var(--faint)" }} />
          </header>

          {!props.session || !sessionStats ? (
            <div className="card-body">
              <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                Aucune session ouverte sur cette agence.{" "}
                <a href="/caisses" style={{ color: "var(--accent, #4f46e5)" }}>Ouvrir une session</a> pour suivre les encaissements.
              </p>
            </div>
          ) : (
            <>
              <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {[
                  { label: "Solde d'ouverture", value: props.session.openingAmount, strong: false },
                  { label: "Encaissements du jour", value: sessionStats.ins, strong: false, color: "var(--green)" },
                  { label: "Décaissements du jour", value: sessionStats.outs, strong: false, color: "var(--red, #e5484d)" },
                  { label: "Solde théorique", value: sessionStats.theoretical, strong: true },
                ].map((r) => (
                  <div key={r.label} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "7px 0", borderBottom: "1px solid var(--line-2)" }}>
                    <span style={{ color: r.strong ? "var(--ink)" : "var(--muted)", fontWeight: r.strong ? 700 : 400 }}>{r.label}</span>
                    <span className="num" style={{ fontWeight: r.strong ? 750 : 600, color: r.color ?? "var(--ink)", fontSize: r.strong ? 16 : 13 }}>
                      {fcfa(Math.round(r.value))}
                    </span>
                  </div>
                ))}

                <div style={{ display: "flex", gap: 10, alignItems: "flex-end", marginTop: 6 }}>
                  <label className="field" style={{ flex: 1 }}>
                    <span>Solde physique compté (FCFA)</span>
                    <input
                      style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 14 }}
                      type="number"
                      min={0}
                      value={counted}
                      onChange={(e) => setCounted(e.target.value)}
                      placeholder={String(Math.round(sessionStats.theoretical))}
                    />
                  </label>
                  {sessionStats.variance !== null && (
                    <div
                      style={{
                        padding: "9px 14px",
                        borderRadius: 10,
                        fontWeight: 700,
                        fontSize: 14,
                        background: Math.abs(sessionStats.variance) < 0.005 ? "var(--green-soft, #e6f7f2)" : "var(--red-soft, #fdecec)",
                        color: Math.abs(sessionStats.variance) < 0.005 ? "var(--green, #12b886)" : "var(--red, #e5484d)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Écart : {sessionStats.variance > 0 ? "+" : ""}{amount(Math.round(sessionStats.variance))}
                    </div>
                  )}
                </div>
              </div>

              {/* Mouvements du jour */}
              <div className="table-wrap" style={{ maxHeight: 240, overflowY: "auto" }}>
                <table className="tbl">
                  <tbody>
                    {props.session.movements.map((m) => (
                      <tr key={m.id}>
                        <td style={{ width: 90 }} className="cell-muted">
                          {new Date(m.date).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                        </td>
                        <td>
                          <span className={`pill ${m.direction === "IN" ? "green" : "blue"}`}><i />{m.direction === "IN" ? "Entrée" : "Sortie"}</span>{" "}
                          <span className="cell-muted" style={{ fontSize: 11.5 }}>
                            {m.reason ? (REASON_LABEL[m.reason] ?? m.reason) : ""}{m.reference ? ` · ${m.reference}` : ""}
                          </span>
                        </td>
                        <td className="num cell-strong" style={{ color: m.direction === "IN" ? "var(--green)" : "var(--ink)" }}>
                          {m.direction === "IN" ? "+" : "−"}{amount(Math.round(m.amount))}
                        </td>
                      </tr>
                    ))}
                    {props.session.movements.length === 0 && (
                      <tr><td style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun mouvement sur la session.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="card-body" style={{ borderTop: "1px solid var(--line-2)" }}>
                <button
                  className="btn btn-danger"
                  style={{ width: "100%" }}
                  disabled={!props.canCloseCash || pending === "close" || sessionStats.countedNum === null}
                  title={!props.canCloseCash ? "Permission « clôturer » requise" : sessionStats.countedNum === null ? "Saisissez d'abord le solde compté" : undefined}
                  onClick={() => setShowClose(true)}
                >
                  {pending === "close" ? <Spinner size={15} /> : <Lock size={15} />} {pending === "close" ? "Clôture…" : "Clôturer la caisse"}
                </button>
              </div>
            </>
          )}
        </section>

        {/* ═══ Colonne droite : rapprochement bancaire ═══ */}
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Rapprochement bancaire</h2>
              <p>Lignes du relevé — pointer une opération avec son écriture.</p>
            </div>
            <Landmark size={16} style={{ color: "var(--faint)" }} />
          </header>

          {props.accounts.length === 0 ? (
            <div className="card-body">
              <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>Aucun compte bancaire actif.</p>
            </div>
          ) : (
            <>
              {props.accounts.length > 1 && (
                <div className="card-body" style={{ paddingBottom: 0 }}>
                  <select
                    style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 13, width: "100%" }}
                    value={accountId}
                    onChange={(e) => {
                      setAccountId(e.target.value);
                      setSelectedTxId(null);
                    }}
                  >
                    {props.accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.name} — {a.agencyLabel}</option>
                    ))}
                  </select>
                </div>
              )}

              {account && (
                <>
                  {/* Soldes */}
                  <div className="card-body" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                    <div style={{ padding: "10px 12px", borderRadius: 10, background: "var(--surface-3, #f4f6fb)" }}>
                      <small style={{ color: "var(--muted)", fontSize: 10.5 }}>Solde relevé</small>
                      <b className="num" style={{ fontSize: 15, display: "block" }}>{fcfa(Math.round(account.statementBalance))}</b>
                    </div>
                    <div style={{ padding: "10px 12px", borderRadius: 10, background: "var(--surface-3, #f4f6fb)" }}>
                      <small style={{ color: "var(--muted)", fontSize: 10.5 }}>Solde comptable</small>
                      <b className="num" style={{ fontSize: 15, display: "block" }}>{fcfa(Math.round(account.balance))}</b>
                    </div>
                    <div style={{ padding: "10px 12px", borderRadius: 10, background: Math.abs(account.gap) < 0.005 ? "var(--green-soft, #e6f7f2)" : "var(--amber-soft, #fdf3e0)", color: Math.abs(account.gap) < 0.005 ? "var(--green)" : "var(--amber, #b45309)" }}>
                      <small style={{ fontSize: 10.5 }}>Écart à justifier</small>
                      <b className="num" style={{ fontSize: 15, display: "block" }}>
                        {account.gap > 0 ? "+" : ""}{amount(Math.round(account.gap))}
                      </b>
                    </div>
                  </div>

                  {/* Mise à jour du solde relevé */}
                  {props.canBankEdit && (
                    <div className="card-body" style={{ paddingTop: 0, display: "flex", gap: 8 }}>
                      <input
                        style={{ flex: 1, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 13 }}
                        type="number"
                        placeholder={`Nouveau solde relevé (actuel ${Math.round(account.statementBalance)})`}
                        value={statementInput}
                        onChange={(e) => setStatementInput(e.target.value)}
                      />
                      <button className="btn btn-secondary btn-sm" disabled={pending === "statement" || statementInput === ""} onClick={saveStatement}>
                        {pending === "statement" ? <Spinner size={13} /> : <Scale size={13} />} Relevé
                      </button>
                    </div>
                  )}

                  {/* Lignes du relevé */}
                  <div className="table-wrap" style={{ maxHeight: 260, overflowY: "auto" }}>
                    <table className="tbl">
                      <tbody>
                        {account.transactions.map((t) => {
                          const isCredit = t.type === "DEPOSIT" || t.type === "TRANSFER_IN";
                          const selected = t.id === selectedTxId;
                          return (
                            <tr
                              key={t.id}
                              onClick={() => setSelectedTxId(selected ? null : t.id)}
                              style={{ cursor: "pointer", background: selected ? "var(--accent-soft, #eef2ff)" : undefined }}
                            >
                              <td style={{ width: 34 }}>
                                {isCredit
                                  ? <ArrowDownLeft size={15} style={{ color: "var(--green)" }} />
                                  : <ArrowUpRight size={15} style={{ color: "var(--muted)" }} />}
                              </td>
                              <td>
                                <b style={{ fontSize: 12 }}>{t.label ?? TX_TYPE_LABEL[t.type] ?? t.type}</b>
                                <br />
                                <small className="cell-muted">
                                  {dateFr(t.date)}{t.reference ? ` · ${t.reference}` : ""}
                                </small>
                              </td>
                              <td className="num cell-strong" style={{ color: isCredit ? "var(--green)" : "var(--ink)" }}>
                                {isCredit ? "+" : "−"}{amount(Math.round(t.amount))}
                              </td>
                              <td style={{ width: 110, textAlign: "right" }}>
                                <span className={`pill ${t.reconciled ? "green" : "amber"}`}><i />{t.reconciled ? "Rapproché" : "À justifier"}</span>
                              </td>
                            </tr>
                          );
                        })}
                        {account.transactions.length === 0 && (
                          <tr><td style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune opération sur ce compte.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Détail ligne sélectionnée */}
                  {selectedTx && (
                    <div className="card-body" style={{ borderTop: "1px solid var(--line-2)", background: "var(--surface-2)" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <div>
                          <b style={{ fontSize: 12.5 }}>{selectedTx.label ?? TX_TYPE_LABEL[selectedTx.type]}</b>
                          <br />
                          <small className="cell-muted">
                            {dateFr(selectedTx.date)} · réf. {selectedTx.reference ?? "—"} · {account.name}
                          </small>
                        </div>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <b className="num" style={{ fontSize: 15 }}>
                            {(selectedTx.type === "DEPOSIT" || selectedTx.type === "TRANSFER_IN" ? "+" : "−")}{fcfa(Math.round(selectedTx.amount))}
                          </b>
                          {props.canBankEdit && (
                            selectedTx.reconciled ? (
                              <button className="btn btn-secondary btn-sm" disabled={pending === `recon-${selectedTx.id}`}
                                onClick={() => reconcile(selectedTx.id, false)}>
                                {pending === `recon-${selectedTx.id}` ? <Spinner size={13} /> : <Unlink size={13} />} Dépointer
                              </button>
                            ) : (
                              <button className="btn btn-primary btn-sm" disabled={pending === `recon-${selectedTx.id}`}
                                onClick={() => reconcile(selectedTx.id, true)}>
                                {pending === `recon-${selectedTx.id}` ? <Spinner size={13} /> : <Link2 size={13} />} Pointer l&apos;écriture
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </section>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", alignItems: "start", gap: 20 }}>
        {/* ═══ Trésorerie par agence ═══ */}
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Trésorerie par agence</h2>
              <p>Caisse (solde théorique des sessions ouvertes) + comptes bancaires.</p>
            </div>
          </header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {props.treasury.map((t) => (
              <div key={t.id}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 4 }}>
                  <b>{t.code} — {t.name}</b>
                  <span className="num cell-muted">
                    caisse {fcfa(Math.round(t.cash))} · banque {fcfa(Math.round(t.bank))} ·{" "}
                    <b style={{ color: "var(--ink)" }}>{fcfa(Math.round(t.total))}</b>
                  </span>
                </div>
                <div className="meter">
                  <i style={{ width: `${(Math.abs(t.total) / maxTreasury) * 100}%` }} />
                </div>
              </div>
            ))}
            {props.treasury.length === 0 && (
              <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>Aucune agence dans le périmètre.</p>
            )}
          </div>
        </section>

        {/* ═══ Échéances 7 jours ═══ */}
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Échéances — 7 prochains jours</h2>
              <p>
                Encaissements <b className="num" style={{ color: "var(--green)" }}>{fcfa(Math.round(totalEncaisse))}</b> ·
                paiements <b className="num" style={{ color: "var(--red, #e5484d)" }}>{fcfa(Math.round(totalPayer))}</b>
              </p>
            </div>
            <CheckCircle2 size={16} style={{ color: "var(--faint)" }} />
          </header>
          <div className="table-wrap" style={{ maxHeight: 300, overflowY: "auto" }}>
            <table className="tbl">
              <thead>
                <tr><th>Date</th><th>Type</th><th>Tiers</th><th>Agence</th><th className="num">Montant</th></tr>
              </thead>
              <tbody>
                {props.echeances.map((e) => (
                  <tr key={`${e.kind}-${e.id}`}>
                    <td className="cell-muted num">{dateFr(e.date)}</td>
                    <td>
                      <span className={`pill ${e.kind === "in" ? "green" : "red"}`}><i />{e.kindLabel}</span>
                    </td>
                    <td>
                      <b style={{ fontSize: 12 }}>{e.party}</b>
                      <br />
                      <small className="cell-muted num">{e.reference}</small>
                    </td>
                    <td className="cell-muted">{e.agencyCode}</td>
                    <td className="num cell-strong">{fcfa(Math.round(e.amount))}</td>
                  </tr>
                ))}
                {props.echeances.length === 0 && (
                  <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune échéance sur les 7 prochains jours.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* ─── Confirmation de clôture ─────────────────────────── */}
      {showClose && props.session && sessionStats && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgb(10 18 40 / 45%)",
            display: "grid",
            placeItems: "center",
          }}
          onClick={() => setShowClose(false)}
        >
          <div className="card" style={{ width: 400, maxWidth: "92vw" }} onClick={(e) => e.stopPropagation()}>
            <header className="card-head">
              <div><h2>Clôturer la caisse</h2><p>{props.session.registerLabel}</p></div>
            </header>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                <span>Solde théorique</span><b className="num">{fcfa(Math.round(sessionStats.theoretical))}</b>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                <span>Espèces comptées</span><b className="num">{fcfa(sessionStats.countedNum ?? 0)}</b>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, fontWeight: 700 }}>
                <span>Écart</span>
                <b className="num" style={{ color: Math.abs(sessionStats.variance ?? 0) < 0.005 ? "var(--green)" : "var(--red, #e5484d)" }}>
                  {(sessionStats.variance ?? 0) > 0 ? "+" : ""}{amount(Math.round(sessionStats.variance ?? 0))}
                </b>
              </div>
              <label className="field">
                <span>Note d&apos;écart (optionnel)</span>
                <input
                  style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 13 }}
                  value={closeNote}
                  onChange={(e) => setCloseNote(e.target.value)}
                  placeholder="Motif de l'écart constaté…"
                />
              </label>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button className="btn btn-secondary" onClick={() => setShowClose(false)}>Annuler</button>
                <button className="btn btn-danger" disabled={pending === "close"} onClick={closeCash}>
                  {pending === "close" ? <Spinner size={14} /> : <Lock size={14} />} {pending === "close" ? "Clôture…" : "Confirmer la clôture"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
