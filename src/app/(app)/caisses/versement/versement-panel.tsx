"use client";

import { askConfirm } from "@/lib/dialogs";
import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { amount, dateFr } from "@/lib/format";
import type { CashTransfer } from "@/lib/cash-transfers";
import type { CashSession } from "../data";
import { cancelTransferAction, declareTransferAction, verifyTransferAction, type TransferResult } from "./actions";

const STATUS = { pending: ["À vérifier", "amber"], verified: ["Vérifié", "green"], cancelled: ["Annulé", "gray"] } as const;

export function VersementPanel(props: {
  openSessions: CashSession[];
  banks: { id: string; name: string; bankName: string | null }[];
  agencies: { id: string; name: string }[];
  transfers: CashTransfer[];
  canCreate: boolean;
  canVerify: boolean;
  myAgencyIds: string[];
}) {
  const router = useRouter();
  const [sessionId, setSessionId] = useState(props.openSessions[0]?.id ?? "");
  const [destination, setDestination] = useState<CashTransfer["destination"]>("bank");
  const [agencyId, setAgencyId] = useState("");
  const [bankId, setBankId] = useState(props.banks[0]?.id ?? "");
  const [amountV, setAmountV] = useState("");
  const [slip, setSlip] = useState("");
  const [receiving, setReceiving] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const session = props.openSessions.find((s) => s.id === sessionId) ?? null;
  const selectedBankId = props.banks.some((b) => b.id === bankId) ? bankId : props.banks[0]?.id ?? "";
  const otherAgencies = props.agencies.filter((a) => a.id !== session?.agencyId);
  const targetAgencyId = otherAgencies.some((a) => a.id === agencyId) ? agencyId : otherAgencies[0]?.id ?? "";
  const inTransit = props.transfers.filter((t) => t.status === "pending").reduce((s, t) => s + t.amount, 0);

  /** Comptabilité / trésorerie, ou caissière de l'agence à qui l'envoi est fait. */
  const canReceive = (t: CashTransfer) => props.canVerify || (props.canCreate && t.destination === "agency" && !!t.targetAgencyId && props.myAgencyIds.includes(t.targetAgencyId));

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
    if (!session) return setError("Aucune caisse ouverte.");
    if (!(a > 0)) return setError("Saisissez un montant positif.");
    if (destination === "bank" && !selectedBankId) return setError("Aucun compte bancaire : créez-en un dans Banque.");
    if (destination === "agency" && !targetAgencyId) return setError("Aucune autre agence disponible.");
    run(
      () => declareTransferAction({ sessionId: session.id, destination, bankAccountId: selectedBankId, targetAgencyId, amount: a, slip }),
      (ref) => `Versement ${ref} enregistré : la réception est à confirmer.`,
      () => { setAmountV(""); setSlip(""); },
    );
  }

  return (
    <>
      <Flash notice={notice} error={error} />
      <div className={props.canCreate ? "win-split" : undefined}>
        {props.canCreate && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouveau versement</h2><p>Transfert de fonds vers la banque, la caisse coffre ou une autre agence.</p></div></header>
            <div className="card-body">
              {props.openSessions.length === 0 ? (
                <p style={{ margin: 0, color: "var(--muted)" }}>Aucune caisse ouverte. <Link href="/caisses" style={{ color: "var(--accent-strong)" }}>Ouvrez une session</Link> (le versement se fait avant la clôture).</p>
              ) : (
                <>
                  <div className="form-grid-2">
                    <label className="field"><span>Caisse</span>
                      <select style={fieldInput} value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
                        {props.openSessions.map((s) => <option key={s.id} value={s.id}>{s.register} — {s.agency}</option>)}
                      </select>
                    </label>
                    <label className="field"><span>Destination *</span>
                      <select style={fieldInput} value={destination} onChange={(e) => setDestination(e.target.value as CashTransfer["destination"])}>
                        <option value="bank">Banque</option>
                        <option value="head_office">Caisse coffre</option>
                        <option value="agency">Autre agence</option>
                      </select>
                    </label>
                    {destination === "bank" && (props.banks.length === 0 ? (
                      <div className="field" style={{ gridColumn: "1 / -1" }}>
                        <span>Compte bancaire *</span>
                        <Link href="/banque/nouveau-compte" style={{ color: "var(--accent-strong)" }}>— Aucun compte bancaire. Créer un compte bancaire —</Link>
                      </div>
                    ) : (
                      <label className="field" style={{ gridColumn: "1 / -1" }}><span>Compte bancaire *</span>
                        <select style={fieldInput} value={selectedBankId} onChange={(e) => setBankId(e.target.value)}>
                          {props.banks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.bankName ? ` — ${b.bankName}` : ""}</option>)}
                        </select>
                      </label>
                    ))}
                    {destination === "agency" && (
                      <label className="field" style={{ gridColumn: "1 / -1" }}><span>Agence destinataire *</span>
                        <select style={fieldInput} value={targetAgencyId} onChange={(e) => setAgencyId(e.target.value)}>
                          {otherAgencies.length === 0 && <option value="">Aucune autre agence</option>}
                          {otherAgencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      </label>
                    )}
                    <label className="field"><span>Montant (FCFA) *</span>
                      <input style={fieldInput} type="number" min={0} step="any" value={amountV} onChange={(e) => setAmountV(e.target.value)} />
                    </label>
                    <label className="field"><span>N° de bordereau</span>
                      <input style={fieldInput} value={slip} onChange={(e) => setSlip(e.target.value)} placeholder="Bordereau ou reçu" />
                    </label>
                  </div>
                  {session && (
                    <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                      Solde de {session.register} : <b className="num">{amount(session.theoretical)} FCFA</b>{" "}
                      <button type="button" className="link-btn" onClick={() => setAmountV(String(session.theoretical))}>Verser la totalité</button>
                    </p>
                  )}
                </>
              )}
            </div>
            <EntryHint debit="585 Virements de fonds" credit="571 Caisse" note={`À la réception : débit ${destination === "bank" ? "521 Banque" : "571 Caisse"} · crédit 585.`} />
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending || !session || (destination === "bank" && !selectedBankId)}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer le versement"}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head"><div><h2>Suivi des versements</h2><p>Banque, caisse coffre ou autre agence · En attente de vérification : <b className="num">{amount(inTransit)} FCFA</b></p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Versement</th><th>Destination</th><th className="num">Montant</th><th>Vérification</th></tr></thead>
              <tbody>
                {props.transfers.map((t) => (
                  <tr key={t.id}>
                    <td><b className="num">{t.reference}</b><br /><small className="cell-muted">{dateFr(t.createdAt)} · {t.register} · {t.createdByName}</small></td>
                    <td>{t.destination === "bank" ? t.bankName : t.destination === "agency" ? `Agence ${t.targetAgencyName ?? ""}` : "Caisse coffre"}{t.slip && <><br /><small className="cell-muted">Bordereau {t.slip}</small></>}</td>
                    <td className="num cell-strong">{amount(t.amount)}</td>
                    <td>
                      <span className={`pill ${STATUS[t.status][1]}`}><i />{STATUS[t.status][0]}</span>
                      <span style={{ marginLeft: 8 }}><PdfPreviewButton url={`/api/caisses/versement/${t.id}/pdf`} title={`Bordereau ${t.reference}`} label="Aperçu / Imprimer" className="btn btn-secondary btn-sm" /></span>
                      {t.checkedByName && <small className="cell-muted" style={{ display: "block" }}>{t.checkedByName}</small>}
                      {t.status === "pending" && canReceive(t) && (
                        <span style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                          {t.destination === "agency" && (
                            <select aria-label={`Caisse qui reçoit ${t.reference}`} style={{ ...fieldInput, width: 190, padding: "5px 8px" }} value={receiving[t.id] ?? ""} onChange={(e) => setReceiving((r) => ({ ...r, [t.id]: e.target.value }))}>
                              <option value="">— Caisse de l&apos;agence —</option>
                              {props.openSessions.filter((s) => s.id !== t.sessionId && (t.destination !== "agency" || s.agencyId === t.targetAgencyId)).map((s) => <option key={s.id} value={s.id}>{s.register} — {s.agency}</option>)}
                            </select>
                          )}
                          <button type="button" className="btn btn-primary btn-sm" disabled={pending}
                            onClick={async () => await askConfirm(`Confirmer la réception de ${amount(t.amount)} FCFA (${t.reference}) ?`) && run(() => verifyTransferAction({ id: t.id, receivingSessionId: receiving[t.id] || undefined }), (ref) => `Versement ${ref} vérifié.`)}>
                            Confirmer la réception
                          </button>
                          {props.canVerify && (
                            <button type="button" className="btn btn-secondary btn-sm" disabled={pending}
                              onClick={async () => await askConfirm(`Annuler le versement ${t.reference} ? L'argent revient dans la caisse.`) && run(() => cancelTransferAction(t.id), (ref) => `Versement ${ref} annulé.`)}>
                              Annuler
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {props.transfers.length === 0 && <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun versement.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
