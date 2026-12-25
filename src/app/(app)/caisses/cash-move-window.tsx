"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, ArrowUpFromLine, UserRound, Wallet } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { addMovementAction, refundReturnAction } from "./actions";
import type { PendingRefund } from "@/lib/counter-refunds";
import { detectExpense, detectReceipt, suggestAccount } from "@/lib/expense-accounts";
import { AccountSelect } from "@/components/account-select";
import { EditName } from "@/components/record-editor";
import type { AccountChoice } from "@/lib/cash-accounts";
import type { CashRegister, CashSession } from "./data";
import { OpenRegisterForm } from "./open-register-form";
import { EncaissementTabs } from "./encaissement-tabs";
import { PdfPreviewButton } from "@/components/pdf-preview-button";

// Fuseau fixe (Brazzaville) : pas d'écart serveur / client.
const time = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Brazzaville", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export function CashMoveWindow(props: { direction: "IN" | "OUT"; accounts: AccountChoice[]; openSessions: CashSession[]; canCreate: boolean; isAdmin?: boolean; refunds?: PendingRefund[]; transfer?: ReactNode; showTransfer?: boolean; pendingTransfers?: number; capital?: { capital: number; paid: number; remaining: number }; closedRegisters?: CashRegister[]; mustChoose?: boolean }) {
  const isIn = props.direction === "IN";
  const router = useRouter();
  const [sessionId, setSessionId] = useState(props.mustChoose ? "" : props.openSessions[0]?.id ?? "");
  const [amountV, setAmountV] = useState("");
  const [reason, setReason] = useState("");
  const [chosen, setChosen] = useState("");
  const [partyName, setPartyName] = useState("");
  const [partyPhone, setPartyPhone] = useState("");
  // Le motif remplit le compte ; un choix dans la liste l'emporte.
  const code = chosen || suggestAccount(reason, !isIn, props.accounts);
  const account = props.accounts.find((a) => a.code === code) ?? null;
  const elsewhere = (isIn ? detectReceipt : detectExpense)(reason).elsewhere;
  const [notice, setNotice] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // L'administrateur choisit lui-même sa caisse ; les autres prennent la première ouverte.
  const session = props.openSessions.find((s) => s.id === sessionId) ?? (props.mustChoose ? null : props.openSessions[0] ?? null);
  const [openingOther, setOpeningOther] = useState(false);
  const closed = props.canCreate ? props.closedRegisters ?? [] : [];
  const openForm = closed.length > 0 && (
    <OpenRegisterForm mustChoose={props.mustChoose} registers={closed} onError={(m) => { setNotice(null); setError(m); }} onOpened={() => { setOpeningOther(false); setNotice("Caisse ouverte."); }} />
  );
  const moves = session?.movements.filter((m) => m.direction === props.direction) ?? [];

  const refunds = props.refunds ?? [];
  // Décaissement : solde disponible, sorties de la session et solde après l'opération.
  const spent = moves.reduce((t, m) => t + m.amount, 0);
  const after = session ? session.theoretical - (Number(amountV) || 0) : 0;

  async function refund(r: PendingRefund) {
    setError(null);
    setNotice(null);
    // La caisse choisie si elle est de l'agence du retour, sinon la première ouverte de cette agence.
    if (props.mustChoose && !session) return setError("Choisissez d'abord la caisse.");
    const from = session?.agencyId === r.agencyId ? session : props.openSessions.find((s) => s.agencyId === r.agencyId);
    if (!from) return setError(`Ouvrez une caisse dans l'agence du retour ${r.reference} pour le rembourser.`);
    if (!await askConfirm(`Rendre ${amount(r.amount)} FCFA à ${r.buyer} depuis ${from.register} ?`)) return;
    startTransition(async () => {
      const res = await refundReturnAction({ creditNoteId: r.id, sessionId: from.id });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`Retour ${r.reference} remboursé : ${amount(r.amount)} FCFA sortis de ${from.register}.`);
      router.refresh();
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const a = Number(amountV);
    if (!session) return setError(props.openSessions.length ? "Choisissez la caisse." : "Aucune caisse ouverte.");
    if (!(a > 0)) return setError("Saisissez un montant positif.");
    if (!isIn && !reason.trim()) return setError("Le motif est obligatoire pour un décaissement.");
    if (!account) return setError("Motif non reconnu : choisissez le compte SYSCOHADA dans la liste.");
    if (!partyName.trim()) return setError(`Saisissez le nom et le prénom du ${isIn ? "déposant" : "bénéficiaire"}.`);
    if (!isIn && a > session.theoretical) return setError(`Montant supérieur au solde de la caisse (${amount(session.theoretical)} FCFA).`);
    startTransition(async () => {
      const res = await addMovementAction({ sessionId: session.id, direction: props.direction, amount: a, reason: reason.trim() || undefined, accountCode: account.code, beneficiaryName: partyName, beneficiaryPhone: partyPhone });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`${isIn ? "Encaissement" : "Décaissement"} de ${amount(a)} FCFA enregistré au compte ${account.code} — ${account.label}.`);
      if (res.reference) setReceipt(`/api/pieces/${res.reference}/pdf?source=mouvement`);
      setChosen("");
      setPartyName("");
      setPartyPhone("");
      setAmountV("");
      setReason("");
      router.refresh();
    });
  }

  return (
    <Window
      domain="caisses"
      eyebrow="Caisse"
      title={props.showTransfer ? "Transfert de fonds" : isIn ? "Encaissement espèces" : "Décaissement espèces"}
      subtitle={props.showTransfer ? "Caisse d'origine, caisse de destination et écritures SYSCOHADA." : isIn ? "Entrée d'espèces dans la caisse ouverte (apport, remboursement, recette diverse)." : "Sortie d'espèces de la caisse ouverte (dépense, avance) — motif obligatoire."}
      icon={isIn ? ArrowDownToLine : ArrowUpFromLine}
    >
      <Flash notice={notice} error={error} />
      {receipt && notice && (
        <p style={{ margin: "0 0 12px" }}>
          <PdfPreviewButton key={receipt} defaultOpen url={receipt} title={isIn ? "Bon d'encaissement" : "Bon de décaissement"} label="Aperçu / Imprimer le bon" className="btn btn-primary btn-sm" />
        </p>
      )}
      {props.capital && (
        <p className="card" style={{ margin: "0 0 14px", padding: "12px 16px", fontSize: 13 }}>
          {props.capital.capital > 0 ? (<>
            Capital social : <b className="num">{amount(props.capital.capital)} FCFA</b> · apporté : <b className="num">{amount(props.capital.paid)}</b> · reste : <b className="num">{amount(props.capital.remaining)}</b>
            {props.canCreate && props.capital.remaining > 0 && (props.openSessions.length > 0 ? (
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }}
                onClick={() => { setChosen("101"); setReason("Apport en capital"); setAmountV(String(props.capital!.remaining)); }}>
                Apporter en caisse
              </button>
            ) : <span> — <Link href="/caisses" style={{ color: "var(--accent-strong)" }}>ouvrez une caisse</Link> pour l&apos;apporter.</span>)}
          </>) : (<>
            Capital social non renseigné. <Link href="/administration/parametrage" style={{ color: "var(--accent-strong)" }}>Saisissez-le dans le paramétrage de la société</Link> pour pouvoir l&apos;apporter en caisse.
          </>)}
        </p>
      )}
      {isIn && <EncaissementTabs active="recette" />}
      {props.transfer && (
        <nav aria-label="Type de sortie de caisse" className="cash-tabs">
          <Link aria-current={props.showTransfer ? undefined : "page"} href="/caisses/decaissement">Dépense</Link>
          <Link aria-current={props.showTransfer ? "page" : undefined} href="/caisses/decaissement?type=versement">
            Transfert de fonds (coffre / caisse){props.pendingTransfers ? ` · ${props.pendingTransfers} à vérifier` : ""}
          </Link>
        </nav>
      )}
      {props.showTransfer ? props.transfer : (<>
      {refunds.length > 0 && (
        <section className="card" style={{ marginBottom: 14 }}>
          <header className="card-head"><div><h2>Retours comptoir à rembourser</h2><p>{refunds.length} avoir(s) validé(s) : rendez l&apos;argent à l&apos;acheteur.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Avoir</th><th>Facture</th><th>Acheteur</th><th>Date</th><th className="num">À rendre</th><th /></tr></thead>
              <tbody>
                {refunds.map((r) => (
                  <tr key={r.id}>
                    <td className="cell-strong num"><Link href={`/documents/${r.id}`}>{r.reference}</Link></td>
                    <td className="cell-muted num">{r.invoiceReference ?? "—"}</td>
                    <td>{r.buyer}</td>
                    <td className="cell-muted">{dateFr(r.date)}</td>
                    <td className="num cell-strong">{amount(r.amount)}</td>
                    <td style={{ textAlign: "right" }}>
                      {props.canCreate && <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => refund(r)}>Rembourser</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {props.openSessions.length > 0 && openForm && (
        <div style={{ marginBottom: 14 }}>
          <button type="button" className="btn btn-secondary btn-sm" aria-expanded={openingOther} onClick={() => setOpeningOther((v) => !v)}>
            {openingOther ? "Masquer l'ouverture" : "Ouvrir une autre caisse"}
          </button>
          {openingOther && <div style={{ marginTop: 10, maxWidth: 520 }}>{openForm}</div>}
        </div>
      )}
      {props.openSessions.length === 0 ? openForm ? (
        <div style={{ maxWidth: 520 }}>
          <p style={{ margin: "0 0 10px", color: "var(--muted)" }}>Aucune caisse ouverte. Ouvrez-en une pour enregistrer des mouvements.</p>
          {openForm}
        </div>
      ) : (
        <section className="card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          Aucune caisse ouverte. <Link href="/caisses" style={{ color: "var(--accent-strong)" }}>Ouvrez une session de caisse</Link> pour enregistrer des mouvements.
        </section>
      ) : (
        <>
        {!isIn && (
          <section className="dc-summary" aria-label="Situation de la caisse">
            <div><small>Caisse</small><b>{session?.register ?? "À choisir"}</b><span>{session ? `${session.agency} · ouverte le ${dateFr(session.openedAt)}` : "Sélectionnez la caisse dans le formulaire"}</span></div>
            <div><small>Solde disponible</small><b className="num">{session ? amount(session.theoretical) : "—"}</b><span>FCFA</span></div>
            <div><small>Décaissé sur la session</small><b className="num">{session ? amount(spent) : "—"}</b><span>{session ? `${moves.length} opération(s)` : "FCFA"}</span></div>
            <div className={after < 0 ? "is-short" : undefined}><small>Solde après opération</small><b className="num">{session ? amount(after) : "—"}</b><span>{after < 0 ? "Solde insuffisant" : "FCFA"}</span></div>
          </section>
        )}
        <div className={props.canCreate ? "win-split" : undefined}>
          {props.canCreate && (
            <form className="card win-form" onSubmit={submit}>
              <header className="card-head"><div><h2>{isIn ? "Nouvel encaissement" : "Nouveau décaissement"}</h2><p>Mouvement tracé dans la session de caisse.</p></div></header>
              <div className="card-body">
                {isIn && (
                  <CashFlowVisual
                    from={{ icon: UserRound, label: "Déposant", name: partyName.trim() || "À saisir" }}
                    to={{ icon: Wallet, label: "Caisse", name: session?.register ?? "—" }}
                    value={Number(amountV)}
                  />
                )}
                <div className="form-grid-2">
                  {(props.openSessions.length > 1 || props.mustChoose) && (
                    <label className="field" style={{ gridColumn: "1 / -1" }}><span>Caisse</span>
                      <select style={fieldInput} value={session?.id ?? ""} onChange={(e) => setSessionId(e.target.value)}>
                        {props.mustChoose && <option value="">— Choisir —</option>}
                        {props.openSessions.map((s) => <option key={s.id} value={s.id}>{s.register} — {s.agency}</option>)}
                      </select>
                    </label>
                  )}
                  {!isIn && <h3 className="dc-step">Opération</h3>}
                  <label className={isIn ? "field" : "field dc-amount"}><span>Montant (FCFA) *</span>
                    <input style={fieldInput} type="number" min={0} step="any" value={amountV} onChange={(e) => setAmountV(e.target.value)} autoFocus />
                  </label>
                  <label className="field"><span>Motif{isIn ? "" : " *"}</span>
                    <input style={fieldInput} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={isIn ? "Apport, prestation, recette diverse…" : "Carburant, loyer, électricité, taxi…"} />
                  </label>
                  <>
                    {!isIn && <h3 className="dc-step">Bénéficiaire</h3>}
                    <label className="field"><span>{isIn ? "Nom et prénom du déposant *" : "Nom et prénom du bénéficiaire *"}</span>
                      <input style={fieldInput} value={partyName} onChange={(e) => setPartyName(e.target.value)} />
                    </label>
                    <label className="field"><span>Numéro de téléphone</span>
                      <input style={fieldInput} type="tel" value={partyPhone} onChange={(e) => setPartyPhone(e.target.value)} />
                    </label>
                  </>
                  {!isIn && <h3 className="dc-step">Imputation comptable</h3>}
                  <div className="field" style={{ gridColumn: "1 / -1" }}><span>Compte SYSCOHADA *</span>
                    <AccountSelect accounts={props.accounts} value={code} onChange={setChosen} />
                    {!chosen && reason.trim() && !elsewhere && <small style={{ color: account ? "var(--green)" : "var(--red)" }}>{account ? "Détecté d'après le motif ; changez-le dans la liste si besoin." : "Motif non reconnu : choisissez le compte dans la liste."}</small>}
                  </div>
                </div>
                {!isIn && account && !elsewhere && (
                  <table className="dc-entry" aria-label="Écriture comptable">
                    <thead><tr><th>Compte</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
                    <tbody>
                      <tr><td>{account.code} — {account.label}</td><td className="num">{amount(Number(amountV) || 0)}</td><td /></tr>
                      <tr><td>{session ? `${session.register} — ${session.agency}` : "Caisse"}</td><td /><td className="num">{amount(Number(amountV) || 0)}</td></tr>
                    </tbody>
                  </table>
                )}
                {(elsewhere || (isIn && account)) && (
                  <p role="status" style={{ margin: "0 0 6px", fontSize: 12.5, fontWeight: 600, color: elsewhere ? "var(--red)" : "var(--green)" }}>
                    {elsewhere ?? `Écriture : débit caisse / crédit ${account!.code} ${account!.label}`}
                  </p>
                )}
                {isIn && session && <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>Solde actuel de {session.register} : <b className="num">{amount(session.theoretical)} FCFA</b></p>}
              </div>
              <footer className="win-form-foot">
                <button type="submit" className={isIn ? "btn btn-primary" : "btn btn-primary dc-submit"} disabled={pending}>
                  {pending ? <><Spinner size={13} /> Enregistrement…</> : isIn ? "Enregistrer l'encaissement" : Number(amountV) > 0 ? `Décaisser ${amount(Number(amountV))} FCFA` : "Enregistrer le décaissement"}
                </button>
              </footer>
            </form>
          )}
          <section className="card">
            <header className="card-head"><div><h2>{isIn ? "Encaissements" : "Décaissements"} de la session</h2><p>{session ? `${session.register} — ouverte le ${dateFr(session.openedAt)}` : ""}</p></div></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Date et heure</th><th>Motif</th>{isIn && <th>Compte</th>}<th>{isIn ? "Déposant" : "Bénéficiaire"}</th>{isIn && <th>Effectué par</th>}<th className="num">Montant</th><th>Pièce</th></tr></thead>
                <tbody>
                  {moves.map((m) => (
                    <tr key={m.id}>
                      <td className="cell-muted">{dateFr(m.time)} {time(m.time)}</td>
                      <td>{m.reason ?? m.reference ?? "—"}{!isIn && m.account && <div className="dc-sub">{m.account}</div>}{props.isAdmin && m.reference?.startsWith("Cpte ") && <div><EditName kind="cashMovement" id={m.id}>Modifier / supprimer</EditName></div>}</td>
                      {isIn && <td className="cell-muted">{m.account || "—"}</td>}
                      <td>{m.party || "—"}{!isIn && m.by && <div className="dc-sub">Saisi par {m.by}</div>}</td>
                      {isIn && <td>{m.by || "—"}</td>}
                      <td className="num cell-strong" style={{ color: isIn ? "var(--green)" : "var(--red)" }}>{isIn ? "+" : "−"}{amount(m.amount)}</td>
                      <td><PdfPreviewButton url={`/api/pieces/${m.id}/pdf?source=mouvement`} title={isIn ? "Bon d'encaissement" : "Bon de décaissement"} label="Aperçu" className="btn btn-secondary btn-sm" /></td>
                    </tr>
                  ))}
                  {moves.length === 0 && <tr><td colSpan={isIn ? 7 : 5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement.</td></tr>}
                </tbody>
                {!isIn && moves.length > 0 && <tfoot><tr className="dc-total"><td colSpan={3}>Total de la session</td><td className="num">{amount(spent)}</td><td /></tr></tfoot>}
              </table>
            </div>
          </section>
        </div>
        </>
      )}
      </>)}
    </Window>
  );
}
