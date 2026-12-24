// Brouillard de caisse à l'écran, comme dans un ERP de trésorerie : bandeau
// « solde initial + recettes − dépenses = solde final », puis une grille dense
// à une ligne par opération, en-têtes et totaux toujours visibles.

import { Fragment } from "react";
import Link from "next/link";
import { FileText, Pencil } from "lucide-react";
import { EditName } from "@/components/record-editor";
import { byDay, centralisation } from "@/lib/cash-ledger-view";
import { amountInWords } from "@/lib/document-helpers";
import { amount, dateFr } from "@/lib/format";
import type { CashLedger } from "./data";
import { ClosureTable } from "./closure-table";

type Account = CashLedger["cash"];

const weekday = new Intl.DateTimeFormat("fr-FR", { weekday: "long", timeZone: "UTC" });
/** « 24/12/2026 » → « Jeudi 24/12/2026 ». */
function dayLabel(day: string) {
  const [d, m, y] = day.split("/").map(Number);
  const name = weekday.format(new Date(Date.UTC(y, m - 1, d)));
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${day}`;
}

const tone = (value: number) => (value < 0 ? "bc-num bc-neg" : "bc-num");

export function LedgerView({
  cash: ledger, from, to, agencyLabel, registerLabel, showRegister, showAgency, filtered, isAdmin, canReadLedger, canCount,
}: {
  cash: CashLedger;
  from: string;
  to: string;
  agencyLabel: string;
  /** Caisse choisie, vide pour toutes les caisses. */
  registerLabel: string;
  showRegister: boolean;
  showAgency: boolean;
  /** Un filtre « sens » ou « compte » masque des opérations. */
  filtered: boolean;
  isAdmin: boolean;
  canReadLedger: boolean;
  /** La période va jusqu'à aujourd'hui. */
  canCount: boolean;
}) {
  const days = byDay(ledger.rows, ledger.totalCount - ledger.rows.length + 1);
  const central = centralisation(ledger.cash, ledger.byAccount, ledger.totalIn, ledger.totalOut);
  const receipts = ledger.rows.filter((r) => r.direction === "IN").length;
  // N°, heure, pièce, libellé, [caisse], débit, crédit, recettes, dépenses, solde, actions.
  const columns = showRegister ? 11 : 10;
  const before = columns - 4;

  const code = (account: Account) => {
    if (!account) return <span className="bc-faint" title="Non comptabilisé">—</span>;
    return canReadLedger && account.id
      ? <Link href={`/comptabilite/grand-livre?compte=${account.id}`} title={`${account.code} — ${account.label} (ouvrir le grand livre)`}>{account.code}</Link>
      : <span title={`${account.code} — ${account.label}`}>{account.code}</span>;
  };
  const accountName = (account: Account) =>
    !account ? <span className="bc-faint">Non comptabilisé</span>
      : <>{code(account)} <span>{account.label}</span></>;

  return (
    <div className="rpt-main bc">
      <ClosureTable closures={ledger.closures} canCount={canCount} showAgency={showAgency} />

      <section className="card rpt-sheet bc-sheet">
        <header className="bc-head">
          <dl>
            <div><dt>Caisse</dt><dd>{registerLabel || "Toutes les caisses"}</dd></div>
            <div><dt>Agence</dt><dd>{agencyLabel}</dd></div>
            <div><dt>Période</dt><dd>du {dateFr(from)} au {dateFr(to)}</dd></div>
            <div><dt>Compte</dt><dd>{ledger.cash ? `${ledger.cash.code} — ${ledger.cash.label}` : "571"}</dd></div>
            <div><dt>Devise</dt><dd>FCFA (XOF)</dd></div>
          </dl>
          <div className="bc-balance">
            <p><small>Solde initial</small><b className={tone(ledger.opening)}>{amount(ledger.opening)}</b></p>
            <i aria-hidden>+</i>
            <p><small>Recettes</small><b className="bc-num bc-in">{amount(ledger.totalIn)}</b>{ledger.transferIn > 0 && <em>dont virements internes : {amount(ledger.transferIn)}</em>}</p>
            <i aria-hidden>−</i>
            <p><small>Dépenses</small><b className="bc-num bc-out">{amount(ledger.totalOut)}</b>{ledger.transferOut > 0 && <em>dont virements internes : {amount(ledger.transferOut)}</em>}</p>
            <i aria-hidden>=</i>
            <p className="bc-final"><small>Solde final</small><b className={tone(ledger.closing)}>{amount(ledger.closing)}</b></p>
          </div>
        </header>

        {ledger.truncated && <p className="rpt-note">Affichage limité aux 5 000 opérations les plus récentes : réduisez la période ou sélectionnez une caisse.</p>}
        {filtered && <p className="rpt-note">Filtre actif : seules les opérations retenues sont listées ; le solde progressif tient compte de toutes les opérations.</p>}

        <div className="bc-scroll">
          <table className="bc-grid">
            <thead>
              <tr>
                <th className="bc-num">N°</th>
                <th>Heure</th>
                <th>N° pièce</th>
                <th className="bc-label">Libellé</th>
                {showRegister && <th>Caisse</th>}
                <th title="Compte débité">Débit</th>
                <th title="Compte crédité">Crédit</th>
                <th className="bc-num">Recettes</th>
                <th className="bc-num">Dépenses</th>
                <th className="bc-num">Solde</th>
                <th className="bc-actions no-print"><span className="bc-sr">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr className="bc-carry">
                <td colSpan={before + 2}>Report à nouveau au {dateFr(from)}</td>
                <td className={tone(ledger.opening)}>{amount(ledger.opening)}</td>
                <td className="no-print" />
              </tr>
              {days.map((group) => {
                const first = group.rows[0];
                const start = first.balanceAfter - (first.direction === "IN" ? first.amount : -first.amount);
                return (
                  <Fragment key={group.day}>
                    <tr className="bc-day">
                      <td colSpan={columns}>
                        {dayLabel(group.day)}
                        {!filtered && <span>Solde à l&apos;ouverture : {amount(start)}</span>}
                      </td>
                    </tr>
                    {group.rows.map((row) => {
                      const detail = [row.party && `Bénéficiaire : ${row.party}`, row.operator !== "—" && `Saisi par ${row.operator}`].filter(Boolean).join(" · ");
                      return (
                        <tr key={row.id} className={row.transfer ? "bc-line bc-transfer" : "bc-line"}>
                          <td className="bc-num bc-faint">{row.n}</td>
                          <td className="bc-faint">{row.time}</td>
                          <td>{row.reference}</td>
                          <td className="bc-label">
                            {row.reason}
                            {row.transfer && <span className="bc-tag">Virement {row.transfer}</span>}
                            {detail && <small>{detail}</small>}
                          </td>
                          {showRegister && <td title={showAgency ? row.agency : undefined}>{row.register}{showAgency && <small>{row.agency}</small>}</td>}
                          <td>{code(row.direction === "IN" ? ledger.cash : row.account)}</td>
                          <td>{code(row.direction === "IN" ? row.account : ledger.cash)}</td>
                          <td className="bc-num bc-in">{row.direction === "IN" ? amount(row.amount) : ""}</td>
                          <td className="bc-num bc-out">{row.direction === "OUT" ? amount(row.amount) : ""}</td>
                          <td className={`${tone(row.balanceAfter)} bc-running`}>{amount(row.balanceAfter)}</td>
                          <td className="bc-actions no-print">
                            {row.movementId && (
                              <>
                                <a href={`/api/pieces/${row.movementId}/pdf?source=mouvement`} title="Imprimer le bon de caisse"><FileText size={14} aria-label="Bon de caisse" /></a>
                                {isAdmin && <EditName kind="cashMovement" id={row.movementId}><Pencil size={14} aria-label="Modifier ou supprimer" /></EditName>}
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {days.length > 1 && (
                      <tr className="bc-daytotal">
                        <td colSpan={before}>Total du {group.day}</td>
                        <td className="bc-num">{amount(group.in)}</td>
                        <td className="bc-num">{amount(group.out)}</td>
                        <td className={tone(group.balance)}>{filtered ? "" : amount(group.balance)}</td>
                        <td className="no-print" />
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {ledger.rows.length === 0 && <tr><td colSpan={columns} className="bc-empty">Aucune opération pour ces critères.</td></tr>}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={before}>
                  Totaux de la période
                  <span>{ledger.totalCount.toLocaleString("fr-FR")} opération(s){!ledger.truncated && ` · ${receipts} recette(s) · ${ledger.rows.length - receipts} dépense(s)`}</span>
                </td>
                <td className="bc-num bc-in">{amount(ledger.totalIn)}</td>
                <td className="bc-num bc-out">{amount(ledger.totalOut)}</td>
                <td className={tone(ledger.closing)}>{amount(ledger.closing)}</td>
                <td className="no-print" />
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="bc-words">Arrêté le présent brouillard de caisse à un solde de <b>{amountInWords(ledger.closing)}</b> ({amount(ledger.closing)} FCFA).</p>
      </section>

      <section className="card rpt-sheet bc-sheet">
        <header className="card-head"><div><h2>Centralisation comptable</h2><p>Écriture de la période au journal de caisse, à rapprocher du grand livre. Les mouvements de caisse à caisse s&apos;annulent et n&apos;y figurent pas.</p></div></header>
        <div className="bc-scroll">
          <table className="bc-grid bc-central">
            <thead><tr><th>Compte SYSCOHADA</th><th className="bc-num">Débit</th><th className="bc-num">Crédit</th></tr></thead>
            <tbody>
              {central.lines.map((line, index) => (
                <tr key={index} className="bc-line">
                  <td>{accountName(line.account)}</td>
                  <td className="bc-num">{line.debit ? amount(line.debit) : ""}</td>
                  <td className="bc-num">{line.credit ? amount(line.credit) : ""}</td>
                </tr>
              ))}
              {central.lines.length === 0 && <tr><td colSpan={3} className="bc-empty">Aucune opération sur la période.</td></tr>}
            </tbody>
            {central.lines.length > 0 && (
              <tfoot><tr><td>Totaux</td><td className="bc-num">{amount(central.debit)}</td><td className="bc-num">{amount(central.credit)}</td></tr></tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
