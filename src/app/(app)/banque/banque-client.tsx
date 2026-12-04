"use client";

import { useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Check, Landmark, Percent, Plus, X } from "lucide-react";
import { amount, dateFr } from "@/lib/format";
import { bankOpAction, createAccountAction, reconcileAction, setStatementAction } from "./actions";
import { Spinner } from "@/components/spinner";

export interface TxRow {
  id: string; type: string; amount: number; label: string | null; reference: string | null;
  date: string; reconciled: boolean;
}
export interface AccountRow {
  id: string; name: string; bankName: string | null; accountNumber: string | null;
  agencyLabel: string; balance: number; statementBalance: number; statementDate: string | null;
  gap: number; unreconciledCount: number; transactions: TxRow[];
}
interface AgencyOpt { id: string; label: string }

const inputStyle: CSSProperties = {
  width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

const TX_LABEL: Record<string, string> = {
  DEPOSIT: "Dépôt", WITHDRAWAL: "Retrait", TRANSFER_IN: "Virement entrant",
  TRANSFER_OUT: "Virement sortant", FEE: "Frais",
};
const TX_SIGN: Record<string, number> = {
  DEPOSIT: 1, TRANSFER_IN: 1, WITHDRAWAL: -1, TRANSFER_OUT: -1, FEE: -1,
};

function Modal({ title, sub, onClose, children, footer }: {
  title: string; sub?: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode;
}) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div><h3>{title}</h3>{sub && <p>{sub}</p>}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>
        <div className="modal-body">{children}</div>
        <footer className="modal-foot">{footer}</footer>
      </div>
    </div>
  );
}

function OpForm({ accounts, onClose }: { accounts: AccountRow[]; onClose: () => void }) {
  const [type, setType] = useState<"deposit" | "withdrawal" | "transfer" | "fee">("deposit");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [targetId, setTargetId] = useState("");
  const [amountV, setAmountV] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      const res = await bankOpAction({
        type, accountId, targetAccountId: type === "transfer" ? targetId : undefined,
        amount: Number(amountV), label: label || undefined,
      });
      if (res.ok) onClose(); else setError(res.error ?? "Erreur.");
    });
  }

  const ops = [
    { k: "deposit" as const, label: "Dépôt", icon: ArrowDownToLine },
    { k: "withdrawal" as const, label: "Retrait", icon: ArrowUpFromLine },
    { k: "transfer" as const, label: "Virement", icon: ArrowLeftRight },
    { k: "fee" as const, label: "Frais", icon: Percent },
  ];

  return (
    <Modal title="Opération bancaire" sub="Écriture comptable générée automatiquement (journal BQ)." onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending || !accountId || !(Number(amountV) > 0)}>
            {pending ? <><Spinner size={13} /> Enregistrement…</> : "Valider"}
          </button>
        </>
      }>
      <div className="form-grid-2">
        <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, flexWrap: "wrap" }}>
          {ops.map((o) => (
            <button key={o.k} type="button"
              className={`btn btn-sm ${type === o.k ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setType(o.k)}>
              <o.icon size={14} /> {o.label}
            </button>
          ))}
        </div>
        <label className="field"><span>Compte</span>
          <select style={inputStyle} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} — {a.agencyLabel}</option>)}
          </select>
        </label>
        {type === "transfer" && (
          <label className="field"><span>Compte cible</span>
            <select style={inputStyle} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              <option value="">— Sélectionner —</option>
              {accounts.filter((a) => a.id !== accountId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )}
        <label className="field"><span>Montant (FCFA)</span>
          <input style={inputStyle} type="number" min={1} value={amountV} onChange={(e) => setAmountV(e.target.value)} />
        </label>
        <label className="field"><span>Libellé (optionnel)</span>
          <input style={inputStyle} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Motif de l'opération" />
        </label>
      </div>
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

function AccountForm({ agencies, onClose }: { agencies: AgencyOpt[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [agencyId, setAgencyId] = useState("");
  const [opening, setOpening] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      const res = await createAccountAction({
        name, bankName: bankName || undefined, accountNumber: accountNumber || undefined,
        agencyId: agencyId || undefined, openingBalance: Number(opening) || 0,
      });
      if (res.ok) onClose(); else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <Modal title="Nouveau compte bancaire" sub="Le solde d'ouverture génère une écriture d'apport (521/101)." onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending || !name.trim()}>
            {pending ? <><Spinner size={13} /> Création…</> : "Créer"}
          </button>
        </>
      }>
      <div className="form-grid-2">
        <label className="field" style={{ gridColumn: "1 / -1" }}><span>Nom du compte</span>
          <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Compte principal — SG CI" />
        </label>
        <label className="field"><span>Banque</span>
          <input style={inputStyle} value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="SG CI, BOA, Ecobank…" />
        </label>
        <label className="field"><span>N° de compte</span>
          <input style={inputStyle} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />
        </label>
        <label className="field"><span>Agence (vide = central)</span>
          <select style={inputStyle} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
            <option value="">— Central / siège —</option>
            {agencies.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
        <label className="field"><span>Solde d&apos;ouverture (FCFA)</span>
          <input style={inputStyle} type="number" min={0} value={opening} onChange={(e) => setOpening(e.target.value)} />
        </label>
      </div>
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

function StatementForm({ account, onClose }: { account: AccountRow; onClose: () => void }) {
  const [balance, setBalance] = useState(String(account.statementBalance));
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      const res = await setStatementAction(account.id, Number(balance), date || undefined);
      if (res.ok) onClose(); else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <Modal title={`Relevé — ${account.name}`} sub="Saisissez le solde figurant sur le dernier relevé bancaire pour calculer l&apos;écart." onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending || !(Number(balance) >= 0)}>
            {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer le relevé"}
          </button>
        </>
      }>
      <div className="form-grid-2">
        <label className="field"><span>Solde du relevé (FCFA)</span>
          <input style={inputStyle} type="number" min={0} value={balance} onChange={(e) => setBalance(e.target.value)} />
        </label>
        <label className="field"><span>Date du relevé</span>
          <input style={inputStyle} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

export function BanqueClient(props: {
  accounts: AccountRow[];
  agencies: AgencyOpt[];
  canCreate: boolean;
  canEdit: boolean;
}) {
  const [opForm, setOpForm] = useState(false);
  const [accountForm, setAccountForm] = useState(false);
  const [statementFor, setStatementFor] = useState<AccountRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function toggleTx(txId: string, reconciled: boolean) {
    setError(null);
    startTransition(async () => {
      const res = await reconcileAction(txId, reconciled);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  const totalBalance = props.accounts.reduce((s, a) => s + a.balance, 0);
  const totalGap = props.accounts.reduce((s, a) => s + Math.abs(a.gap), 0);
  const pendingTx = props.accounts.reduce((s, a) => s + a.unreconciledCount, 0);

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Trésorerie</span>
          <h1>Banque &amp; rapprochement</h1>
          <p>Comptes bancaires, opérations et pointage des relevés.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Link className="btn btn-secondary btn-sm" href="/caisses-banque">Caisses &amp; banque</Link>
          {props.canCreate && (
            <button className="btn btn-secondary btn-sm" onClick={() => setAccountForm(true)}>
              <Plus size={14} /> Compte
            </button>
          )}
          {props.canCreate && props.accounts.length > 0 && (
            <button className="btn btn-primary btn-sm" onClick={() => setOpForm(true)}>
              <Landmark size={14} /> Opération
            </button>
          )}
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <article className="card" style={{ padding: "16px 18px" }}>
          <small style={{ color: "var(--muted)", fontSize: 11.5 }}>Trésorerie bancaire</small>
          <div className="num" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{amount(totalBalance)} FCFA</div>
          <small style={{ color: "var(--faint)", fontSize: 11 }}>{props.accounts.length} compte(s)</small>
        </article>
        <article className="card" style={{ padding: "16px 18px" }}>
          <small style={{ color: "var(--muted)", fontSize: 11.5 }}>Transactions à pointer</small>
          <div className="num" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: pendingTx > 0 ? "var(--amber, #b45309)" : "var(--green, #12805c)" }}>{pendingTx}</div>
          <small style={{ color: "var(--faint)", fontSize: 11 }}>sur les 30 dernières opérations</small>
        </article>
        <article className="card" style={{ padding: "16px 18px" }}>
          <small style={{ color: "var(--muted)", fontSize: 11.5 }}>Écart cumulé relevés</small>
          <div className="num" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: totalGap > 0 ? "var(--red, #dc2626)" : "var(--green, #12805c)" }}>{amount(totalGap)} FCFA</div>
          <small style={{ color: "var(--faint)", fontSize: 11 }}>relevé − écritures</small>
        </article>
      </section>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
        {props.accounts.map((a) => (
          <article className="card" key={a.id}>
            <header className="card-head">
              <div>
                <h2>{a.name}</h2>
                <p>{a.bankName ?? "Banque"}{a.accountNumber ? ` · ${a.accountNumber}` : ""} · {a.agencyLabel}</p>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="num" style={{ fontWeight: 700 }}>{amount(a.balance)} FCFA</div>
                <span className={`pill ${Math.abs(a.gap) < 0.5 ? "green" : "amber"}`}><i />{Math.abs(a.gap) < 0.5 ? "Rapproché" : `Écart ${amount(Math.abs(a.gap))}`}</span>
              </div>
            </header>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="tbl">
                <thead><tr><th>Date</th><th>Opération</th><th className="num">Montant</th><th>Relevé</th>{props.canEdit && <th />}</tr></thead>
                <tbody>
                  {a.transactions.map((t) => {
                    const sign = TX_SIGN[t.type] ?? 1;
                    return (
                      <tr key={t.id}>
                        <td className="cell-muted" style={{ fontSize: 12 }}>{dateFr(t.date)}</td>
                        <td>
                          <span className="cell-strong" style={{ fontSize: 12 }}>{TX_LABEL[t.type] ?? t.type}</span>
                          {t.label && <div className="cell-muted" style={{ fontSize: 11 }}>{t.label}</div>}
                          {t.reference && <div className="cell-muted num" style={{ fontSize: 10 }}>{t.reference}</div>}
                        </td>
                        <td className="num cell-strong" style={{ color: sign > 0 ? "var(--green, #12805c)" : "var(--ink)" }}>
                          {sign > 0 ? "+" : "−"}{amount(t.amount)}
                        </td>
                        <td><span className={`pill ${t.reconciled ? "green" : "amber"}`}><i />{t.reconciled ? "Pointé" : "À pointer"}</span></td>
                        {props.canEdit && (
                          <td style={{ textAlign: "right" }}>
                            <button className="icon-btn" title={t.reconciled ? "Dépointer" : "Pointer"}
                              onClick={() => toggleTx(t.id, !t.reconciled)}>
                              <Check size={14} />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {a.transactions.length === 0 && (
                    <tr><td colSpan={props.canEdit ? 5 : 4} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune opération.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {props.canEdit && (
              <div style={{ padding: "10px 16px", borderTop: "1px solid var(--line-2)", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                <span className="cell-muted">
                  Relevé : {a.statementDate ? dateFr(a.statementDate) : "—"} · {a.statementBalance.toLocaleString("fr-FR")} FCFA · {a.unreconciledCount} à pointer
                </span>
                <button className="btn btn-secondary btn-sm" onClick={() => setStatementFor(a)}>Relevé</button>
              </div>
            )}
          </article>
        ))}
        {props.accounts.length === 0 && (
          <article className="card" style={{ padding: 32, textAlign: "center", color: "var(--muted)" }}>
            Aucun compte bancaire. {props.canCreate ? "Créez le premier compte pour commencer." : ""}
          </article>
        )}
      </section>

      {opForm && <OpForm accounts={props.accounts} onClose={() => setOpForm(false)} />}
      {accountForm && <AccountForm agencies={props.agencies} onClose={() => setAccountForm(false)} />}
      {statementFor && <StatementForm account={statementFor} onClose={() => setStatementFor(null)} />}
    </div>
  );
}
