"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Landmark, Pencil, Plus, Trash2 } from "lucide-react";
import { Window, Flash, Stat, StatRow, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { reconcileAction, removeAccountAction, setStatementAction } from "./actions";
import { TX_LABEL, TX_SIGN, type AccountRow } from "./types";
import { EditName } from "@/components/record-editor";
import { PdfPreviewButton } from "@/components/pdf-preview-button";

function StatementForm({ account, onDone }: { account: AccountRow; onDone: (msg: string | null, err?: string) => void }) {
  const [balance, setBalance] = useState(String(account.statementBalance));
  const [date, setDate] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const res = await setStatementAction(account.id, Number(balance), date || undefined);
          onDone(res.ok ? `Relevé de ${account.name} enregistré.` : null, res.ok ? undefined : res.error ?? "Erreur.");
        });
      }}
      style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", padding: "10px 16px", borderTop: "1px solid var(--line-2)" }}
    >
      <label className="field" style={{ margin: 0, flex: "1 1 140px" }}><span>Solde du relevé</span>
        <input style={fieldInput} type="number" min={0} value={balance} onChange={(e) => setBalance(e.target.value)} />
      </label>
      <label className="field" style={{ margin: 0, flex: "1 1 140px" }}><span>Date du relevé</span>
        <input style={fieldInput} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-secondary btn-sm" disabled={pending}>{pending ? <Spinner size={13} /> : "Enregistrer le relevé"}</button>
    </form>
  );
}

export function ComptesWindow(props: { accounts: AccountRow[]; canCreate: boolean; canEdit: boolean; canDelete: boolean; children?: React.ReactNode }) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function remove(a: AccountRow) {
    setError(null);
    setNotice(null);
    if (!await askConfirm(`Supprimer le compte « ${a.name} » ?`)) return;
    startTransition(async () => {
      const res = await removeAccountAction(a.id);
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.reference === "archived" ? `Compte ${a.name} retiré des listes (son historique est conservé).` : `Compte ${a.name} supprimé.`);
      router.refresh();
    });
  }

  function toggleTx(id: string, reconciled: boolean) {
    setError(null);
    startTransition(async () => {
      const res = await reconcileAction(id, reconciled);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else router.refresh();
    });
  }

  const total = props.accounts.reduce((s, a) => s + a.balance, 0);
  const gap = props.accounts.reduce((s, a) => s + Math.abs(a.gap), 0);
  const toPoint = props.accounts.reduce((s, a) => s + a.unreconciledCount, 0);

  return (
    <Window
      domain="banque"
      eyebrow="Banque"
      title="Comptes bancaires & rapprochement"
      subtitle="Soldes, opérations récentes, pointage et saisie des relevés."
      icon={Landmark}
      actions={props.canCreate ? <Link className="btn btn-secondary btn-sm" href="/banque/nouveau-compte"><Plus size={14} /> Nouveau compte</Link> : undefined}
    >
      <Flash notice={notice} error={error} />
      <StatRow>
        <Stat label="Trésorerie bancaire" value={`${amount(total)} FCFA`} hint={`${props.accounts.length} compte(s)`} />
        <Stat label="Opérations à pointer" value={toPoint} tone={toPoint ? "amber" : "green"} />
        <Stat label="Écart cumulé relevés" value={`${amount(gap)} FCFA`} tone={gap > 0 ? "red" : "green"} hint="relevé − écritures" />
      </StatRow>
      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))" }}>
        {props.accounts.map((a) => (
          <article className="card" key={a.id}>
            <header className="card-head">
              <div><h2><EditName kind="bankAccount" id={a.id}>{a.name}</EditName></h2><p>{a.bankName ?? "Banque"}{a.accountNumber ? ` · ${a.accountNumber}` : ""} · {a.agencyLabel}</p></div>
              <div style={{ textAlign: "right" }}>
                <div className="num" style={{ fontWeight: 700 }}>{amount(a.balance)} FCFA</div>
                <span className={`pill ${Math.abs(a.gap) < 0.5 ? "green" : "amber"}`}><i />{Math.abs(a.gap) < 0.5 ? "Rapproché" : `Écart ${amount(Math.abs(a.gap))}`}</span>
                <div style={{ display: "flex", gap: 4, justifyContent: "flex-end", marginTop: 6 }}>
                  {props.canEdit && <EditName kind="bankAccount" id={a.id}><Pencil size={14} aria-label={`Modifier ${a.name}`} /></EditName>}
                  {props.canDelete && <button type="button" className="icon-btn" title="Supprimer le compte" aria-label={`Supprimer ${a.name}`} onClick={() => remove(a)}><Trash2 size={14} /></button>}
                </div>
              </div>
            </header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Opération</th><th className="num">Montant</th><th>Relevé</th><th>Avis</th>{props.canEdit && <th />}</tr></thead>
                <tbody>
                  {a.transactions.map((t) => {
                    const sign = TX_SIGN[t.type] ?? 1;
                    return (
                      <tr key={t.id}>
                        <td className="cell-muted" style={{ fontSize: 12 }}>{dateFr(t.date)}</td>
                        <td><span className="cell-strong" style={{ fontSize: 12 }}>{TX_LABEL[t.type] ?? t.type}</span>{t.label && <div className="cell-muted" style={{ fontSize: 11 }}>{t.label}</div>}</td>
                        <td className="num cell-strong" style={{ color: sign > 0 ? "var(--green)" : undefined }}>{sign > 0 ? "+" : "−"}{amount(t.amount)}</td>
                        <td><span className={`pill ${t.reconciled ? "green" : "amber"}`}><i />{t.reconciled ? "Pointé" : "À pointer"}</span></td>
                        <td><PdfPreviewButton url={`/api/banque/operations/${t.id}/pdf`} title={`Avis d'opération — ${a.name}`} label="Aperçu" className="btn btn-secondary btn-sm" /></td>
                        {props.canEdit && <td style={{ textAlign: "right" }}><button className="icon-btn" title={t.reconciled ? "Dépointer" : "Pointer"} aria-label={t.reconciled ? "Dépointer" : "Pointer"} onClick={() => toggleTx(t.id, !t.reconciled)}><Check size={14} /></button></td>}
                      </tr>
                    );
                  })}
                  {a.transactions.length === 0 && <tr><td colSpan={props.canEdit ? 6 : 5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune opération.</td></tr>}
                </tbody>
              </table>
            </div>
            <div style={{ padding: "8px 16px 0", fontSize: 12, color: "var(--muted)" }}>
              Dernier relevé : {a.statementDate ? dateFr(a.statementDate) : "—"} · {amount(a.statementBalance)} FCFA · {a.unreconciledCount} à pointer
            </div>
            {props.canEdit && <StatementForm account={a} onDone={(msg, err) => { setNotice(msg); setError(err ?? null); if (msg) router.refresh(); }} />}
          </article>
        ))}
        {props.accounts.length === 0 && (
          <article className="card" style={{ padding: 32, textAlign: "center", color: "var(--muted)" }}>
            Aucun compte bancaire.{props.canCreate && <> <Link href="/banque/nouveau-compte" style={{ color: "var(--accent-strong)" }}>Créer le premier compte</Link>.</>}
          </article>
        )}
      </section>
      {props.children}
    </Window>
  );
}
