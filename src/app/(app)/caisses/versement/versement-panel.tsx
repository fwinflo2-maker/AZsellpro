"use client";

import { askConfirm } from "@/lib/dialogs";
import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { Landmark, Vault, Wallet } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { useRouter } from "next/navigation";
import { Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { amount, dateFr } from "@/lib/format";
import type { CashTransfer } from "@/lib/cash-transfers";
import { transferDestination } from "@/lib/transfer-label";
import type { BankTransfer } from "@/lib/bank-transfers";
import { bankOpAction } from "@/app/(app)/banque/actions";
import type { CashSession } from "../data";
import { cancelTransferAction, declareTransferAction, verifyTransferAction, type TransferResult } from "./actions";

const STATUS = { pending: ["À vérifier", "amber"], verified: ["Vérifié", "green"], cancelled: ["Annulé", "gray"] } as const;

export function VersementPanel(props: {
  openSessions: CashSession[];
  origins: { id: string; name: string; agencyId: string; agencyName: string; sessionId: string; balance: number }[];
  /** Agence affichée en haut de l'écran (vide : toutes). */
  agencyId: string;
  banks: { id: string; name: string; bankName: string | null }[];
  registers: { id: string; name: string; agencyName: string; isOpen: boolean }[];
  /** Comptes pouvant être l'origine d'un transfert (droit bancaire requis). */
  bankOrigins: { id: string; name: string; bankName: string | null; balance: number }[];
  bankTransfers: BankTransfer[];
  /** Écritures SYSCOHADA de chaque transfert. */
  entries: Record<string, { id: string; debit: string; credit: string }[]>;
  canSeePieces: boolean;
  transfers: CashTransfer[];
  canCreate: boolean;
  canVerify: boolean;
  myAgencyIds: string[];
}) {
  const router = useRouter();
  const [originId, setOriginId] = useState(() => (
    props.origins.find((o) => o.sessionId && o.agencyId === props.agencyId) ?? props.origins.find((o) => o.sessionId) ?? props.origins[0]
  )?.id ?? (props.bankOrigins[0] ? `bank:${props.bankOrigins[0].id}` : ""));
  const [amountV, setAmountV] = useState("");
  const [targetId, setTargetId] = useState("");
  const [receiving, setReceiving] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const origin = props.origins.find((o) => o.id === originId) ?? null;
  const source = props.bankOrigins.find((b) => `bank:${b.id}` === originId) ?? null;
  const open = source ? true : !!origin?.sessionId;
  const destinations = props.registers.filter((r) => r.id !== originId);
  // Depuis une banque : une caisse ouverte (retrait) ou un autre compte (virement).
  const cashTarget = source ? props.openSessions.find((s) => `session:${s.id}` === targetId) ?? (targetId.startsWith("bank:") ? null : props.openSessions[0] ?? null) : null;
  const bankTarget = source
    ? props.bankOrigins.find((b) => b.id !== source.id && `bank:${b.id}` === targetId) ?? (cashTarget ? null : props.bankOrigins.find((b) => b.id !== source.id) ?? null)
    : null;
  const target = destinations.find((r) => r.id === targetId && r.isOpen) ?? null;
  const bank = props.banks.find((b) => `bank:${b.id}` === targetId) ?? null;
  const targetName = bank ? `Banque ${bank.name}` : target ? target.name : "Caisse coffre";
  const bankTargetName = cashTarget ? cashTarget.register : bankTarget ? `Banque ${bankTarget.name}` : "—";
  const rows = [
    ...props.transfers.map((t) => ({ at: t.createdAt, cash: t, bank: null as BankTransfer | null })),
    ...props.bankTransfers.map((b) => ({ at: b.createdAt, cash: null as CashTransfer | null, bank: b })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const inTransit = props.transfers.filter((t) => t.status === "pending").reduce((s, t) => s + t.amount, 0);

  /** Comptabilité / trésorerie, ou caissière de l'agence à qui l'envoi est fait. */
  const canReceive = (t: CashTransfer) => props.canVerify || (props.canCreate && t.destination === "agency" && !!t.targetAgencyId && props.myAgencyIds.includes(t.targetAgencyId));

  /** Versement entré directement : annulable tant que la caisse d'origine est ouverte. */
  const canUndo = (t: CashTransfer) => props.canVerify && t.status === "verified" && (t.destination === "head_office" || t.destination === "register") && props.openSessions.some((s) => s.id === t.sessionId);
  const cancel = async (t: CashTransfer) => await askConfirm(`Annuler le transfert ${t.reference} ? L'argent revient dans la caisse.`) && run(() => cancelTransferAction(t.id), (ref) => `Transfert ${ref} annulé.`);

  function run(action: () => Promise<TransferResult>, message: (ref: string) => string, after?: () => void) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(message(res.reference ?? ""));
      after?.();
      router.refresh();
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const a = Number(amountV);
    if (source) {
      if (!(a > 0)) return setError("Saisissez un montant positif.");
      if (!cashTarget && !bankTarget) return setError("Choisissez la destination (ouvrez une caisse au besoin).");
      return run(
        async () => {
          const res = await bankOpAction({ type: cashTarget ? "withdrawal" : "transfer", accountId: source.id, targetAccountId: bankTarget?.id, sessionId: cashTarget?.id, amount: a });
          return { ok: res.ok, error: res.error, reference: res.reference };
        },
        (ref) => `Transfert ${ref} enregistré : la somme est dans ${bankTargetName}.`,
        () => setAmountV(""),
      );
    }
    if (!origin?.sessionId) return setError("Cette caisse est fermée : ouvrez sa session avant de transférer.");
    if (!(a > 0)) return setError("Saisissez un montant positif.");
    run(
      () => declareTransferAction({ sessionId: origin.sessionId, targetRegisterId: target?.id, bankAccountId: bank?.id, amount: a }),
      (ref) => bank ? `Transfert ${ref} enregistré : le dépôt en banque est à confirmer.` : `Transfert ${ref} enregistré : la somme est dans ${target ? target.name : "la caisse coffre"}.`,
      () => setAmountV(""),
    );
  }

  return (
    <>
      <Flash notice={notice} error={error} />
      <div className={props.canCreate ? "win-split" : undefined}>
        {props.canCreate && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouveau transfert de fonds</h2><p>Entre les caisses, le coffre-fort et les banques.</p></div></header>
            <div className="card-body">
              {props.origins.length === 0 && props.bankOrigins.length === 0 ? (
                <p style={{ margin: 0, color: "var(--muted)" }}>Aucune caisse. <Link href="/caisses" style={{ color: "var(--accent-strong)" }}>Gérer les caisses</Link>.</p>
              ) : (
                <>
                  <CashFlowVisual
                    from={{ icon: source ? Landmark : Wallet, label: "Origine", name: source ? `Banque ${source.name}` : origin?.name ?? "—" }}
                    to={source ? { icon: cashTarget ? Wallet : Landmark, label: "Destination", name: bankTargetName } : { icon: bank ? Landmark : target ? Wallet : Vault, label: "Destination", name: targetName }}
                    value={Number(amountV)}
                  />
                  <div className="form-grid-2">
                    <label className="field"><span>Origine *</span>
                      <select style={fieldInput} value={originId} onChange={(e) => { setOriginId(e.target.value); setTargetId(""); setAmountV(""); setError(null); }}>
                        {props.origins.map((o) => <option key={o.id} value={o.id}>{o.name} — {o.agencyName}{o.sessionId ? "" : " (fermée)"}</option>)}
                        {props.bankOrigins.map((b) => <option key={b.id} value={`bank:${b.id}`}>Banque {b.name}{b.bankName ? ` — ${b.bankName}` : ""}</option>)}
                      </select>
                    </label>
                    <label className="field"><span>Destination *</span>
                      {source ? (
                      <select style={fieldInput} value={cashTarget ? `session:${cashTarget.id}` : bankTarget ? `bank:${bankTarget.id}` : ""} onChange={(e) => setTargetId(e.target.value)}>
                        {props.openSessions.map((s) => <option key={s.id} value={`session:${s.id}`}>{s.register} — {s.agency}</option>)}
                        {props.bankOrigins.filter((b) => b.id !== source.id).map((b) => <option key={b.id} value={`bank:${b.id}`}>Banque {b.name}{b.bankName ? ` — ${b.bankName}` : ""}</option>)}
                      </select>
                      ) : (
                      <select style={fieldInput} value={bank ? `bank:${bank.id}` : target?.id ?? ""} onChange={(e) => setTargetId(e.target.value)}>
                        <option value="">Caisse coffre (coffre-fort)</option>
                        {destinations.map((r) => <option key={r.id} value={r.id} disabled={!r.isOpen}>{r.name} — {r.agencyName}{r.isOpen ? "" : " (fermée)"}</option>)}
                        {props.banks.map((b) => <option key={b.id} value={`bank:${b.id}`}>Banque {b.name}{b.bankName ? ` — ${b.bankName}` : ""}</option>)}
                        {props.banks.length === 0 && <option value="bank:" disabled>Banque — aucun compte créé</option>}
                      </select>
                      )}
                    </label>
                    <label className="field"><span>Montant (FCFA) *</span>
                      <input style={fieldInput} type="number" min={0} step="any" value={amountV} onChange={(e) => setAmountV(e.target.value)} />
                    </label>
                  </div>
                  {props.banks.length === 0 && (
                    <p style={{ margin: 0, fontSize: 12.5 }}>
                      Pour transférer vers la banque, <Link href="/banque/nouveau-compte" style={{ color: "var(--accent-strong)" }}>créez d&apos;abord un compte bancaire</Link>.
                    </p>
                  )}
                  {source && (
                    <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>Solde de la banque {source.name} : <b className="num">{amount(source.balance)} FCFA</b></p>
                  )}
                  {origin && open && (
                    <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                      Solde de {origin.name} : <b className="num">{amount(origin.balance)} FCFA</b>{" "}
                      <button type="button" className="link-btn" onClick={() => setAmountV(String(origin.balance))}>Transférer la totalité</button>
                    </p>
                  )}
                  {origin && !open && (
                    <p role="status" style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                      {origin.name} est fermée : <Link href="/caisses" style={{ color: "var(--accent-strong)" }}>ouvrez sa session</Link> pour transférer des fonds.
                    </p>
                  )}
                </>
              )}
            </div>
            {source
              ? <EntryHint debit={cashTarget ? `571 ${bankTargetName}` : `521 ${bankTargetName}`} credit={`521 Banque ${source.name}`} note="Le solde de la banque est mis à jour dès l'enregistrement." />
              : <EntryHint debit={bank ? "585 Virements de fonds" : `571 ${targetName}`} credit="571 Caisse d'origine" note={bank ? "À la réception : débit 521 Banque · crédit 585." : "Passe par le 585 Virements de fonds ; les fonds arrivent dès l'enregistrement."} />}
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending || !open}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer le transfert"}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head"><div><h2>Suivi des transferts</h2><p>Origine, destination et écritures SYSCOHADA · En attente de vérification : <b className="num">{amount(inTransit)} FCFA</b></p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Transfert · origine</th><th>Destination</th><th>SYSCOHADA</th><th className="num">Montant</th><th>Vérification</th></tr></thead>
              <tbody>
                {rows.map(({ cash: t, bank: b }) => b ? (
                  <tr key={b.id}>
                    <td><b className="num">{b.reference}</b><br /><small className="cell-muted">{dateFr(b.createdAt)} · {b.from}</small></td>
                    <td>{b.to}</td>
                    <td><small className="num">D {b.debit} · C {b.credit}</small></td>
                    <td className="num cell-strong">{amount(b.amount)}</td>
                    <td><span className="pill green"><i />Effectué</span></td>
                  </tr>
                ) : t && (
                  <tr key={t.id}>
                    <td><b className="num">{t.reference}</b><br /><small className="cell-muted">{dateFr(t.createdAt)} · {t.register} · {t.createdByName}</small></td>
                    <td>{transferDestination(t)}{t.slip && <><br /><small className="cell-muted">Bordereau {t.slip}</small></>}</td>
                    <td>
                      {(props.entries[t.id] ?? []).map((e) => (
                        <small key={e.id} className="num" style={{ display: "block", whiteSpace: "nowrap" }}>
                          D {e.debit} · C {e.credit}
                          {props.canSeePieces && <> <PdfPreviewButton url={`/api/pieces/${e.id}/pdf?source=ecriture`} title={`Pièce comptable ${t.reference}`} label="Pièce" className="link-btn" /></>}
                        </small>
                      ))}
                    </td>
                    <td className="num cell-strong">{amount(t.amount)}</td>
                    <td>
                      <span className={`pill ${STATUS[t.status][1]}`}><i />{STATUS[t.status][0]}</span>
                      <span style={{ marginLeft: 8 }}><PdfPreviewButton url={`/api/caisses/versement/${t.id}/pdf`} title={`Bordereau ${t.reference}`} label="Aperçu / Imprimer" className="btn btn-secondary btn-sm" /></span>
                      {t.checkedByName && <small className="cell-muted" style={{ display: "block" }}>{t.checkedByName}</small>}
                      {t.status === "pending" && canReceive(t) && (
                        <span style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                          {t.destination === "agency" && !t.targetRegisterId && (
                            <select aria-label={`Caisse qui reçoit ${t.reference}`} style={{ ...fieldInput, width: 190, padding: "5px 8px" }} value={receiving[t.id] ?? ""} onChange={(e) => setReceiving((r) => ({ ...r, [t.id]: e.target.value }))}>
                              <option value="">— Caisse de l&apos;agence —</option>
                              {props.openSessions.filter((s) => s.id !== t.sessionId && s.agencyId === t.targetAgencyId).map((s) => <option key={s.id} value={s.id}>{s.register} — {s.agency}</option>)}
                            </select>
                          )}
                          <button type="button" className="btn btn-primary btn-sm" disabled={pending}
                            onClick={async () => await askConfirm(`Confirmer la réception de ${amount(t.amount)} FCFA (${t.reference}) ?`) && run(() => verifyTransferAction({ id: t.id, receivingSessionId: receiving[t.id] || undefined }), (ref) => `Transfert ${ref} vérifié.`)}>
                            Confirmer la réception
                          </button>
                          {props.canVerify && (
                            <button type="button" className="btn btn-secondary btn-sm" disabled={pending}
                              onClick={() => cancel(t)}>
                              Annuler
                            </button>
                          )}
                        </span>
                      )}
                      {canUndo(t) && (
                        <span style={{ display: "block", marginTop: 6 }}>
                          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => cancel(t)}>Annuler</button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun transfert.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
