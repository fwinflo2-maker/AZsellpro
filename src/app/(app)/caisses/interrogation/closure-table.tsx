"use client";

// Contrôle de caisse : montant théorique (calculé), montant physique (compté)
// et écart, qui vaut 0 quand la caisse est cohérente.

import { useState } from "react";
import Link from "next/link";
import { amount } from "@/lib/format";
import type { CashClosure } from "./data";

const round = (v: number) => Math.round(v * 100) / 100;

function Verdict({ gap }: { gap: number | null }) {
  if (gap === null) return <span className="pill gray">À compter</span>;
  if (Math.abs(gap) < 0.005) return <span className="pill green">Cohérent</span>;
  return <span className="pill red">{gap < 0 ? "Manquant" : "Excédent"}</span>;
}

const gapClass = (gap: number | null) => (gap !== null && Math.abs(gap) >= 0.005 ? "bc-num bc-neg" : "bc-num");

export function ClosureTable({ closures, canCount, showAgency }: {
  closures: CashClosure[];
  /** La période va jusqu'à aujourd'hui : une caisse ouverte peut être comptée. */
  canCount: boolean;
  showAgency: boolean;
}) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const rows = closures.map((c) => {
    const raw = typed[c.id]?.trim() ?? "";
    const counted = c.closedAt ? c.counted : raw && Number.isFinite(Number(raw)) ? Number(raw) : null;
    const gap = c.closedAt ? c.gap : counted === null ? null : round(counted - c.theoretical);
    return { ...c, value: counted, difference: gap };
  });
  const done = rows.filter((r) => r.difference !== null);
  const total = (pick: (r: (typeof rows)[number]) => number) => round(done.reduce((s, r) => s + pick(r), 0));
  const pending = rows.length - done.length;
  const totalGap = done.length ? total((r) => r.difference!) : null;
  // Un manquant et un excédent ne se compensent pas : chaque caisse doit être juste.
  const balanced = done.every((r) => Math.abs(r.difference!) < 0.005);

  return (
    <section className="card rpt-sheet bc-sheet">
      <header className="card-head">
        <div>
          <h2>Contrôle de caisse : théorique et physique</h2>
          <p>
            Écart = physique − théorique, il doit être de 0. Théorique d&apos;une session clôturée : avant son versement de clôture.
            {canCount && rows.some((r) => !r.closedAt) && <> Le comptage saisi ici sert au contrôle ; il s&apos;enregistre à la <Link href="/caisses">clôture de la caisse</Link>.</>}
          </p>
        </div>
      </header>
      <div className="bc-scroll">
        <table className="bc-grid">
          <thead>
            <tr>
              <th className="bc-label">Caisse</th>
              <th>Caissière</th>
              <th>Ouverture</th>
              <th>Clôture</th>
              <th className="bc-num">Théorique</th>
              <th className="bc-num">Physique (compté)</th>
              <th className="bc-num">Écart</th>
              <th>Résultat</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="bc-line">
                <td className="bc-label">{r.register}{showAgency && <small>{r.agency}</small>}</td>
                <td>{r.cashier}</td>
                <td>{r.openedAt}</td>
                <td>{r.closedAt ?? <span className="bc-faint">Ouverte</span>}</td>
                <td className="bc-num">{amount(r.theoretical)}</td>
                <td className="bc-num">
                  {r.closedAt ? (r.value === null ? "—" : amount(r.value)) : canCount ? (
                    <input className="bc-count" type="number" inputMode="decimal" min={0} step="any" placeholder="Montant compté"
                      aria-label={`Montant compté — ${r.register}`} value={typed[r.id] ?? ""} onChange={(e) => setTyped((v) => ({ ...v, [r.id]: e.target.value }))} />
                  ) : <span className="bc-faint">Non compté</span>}
                </td>
                <td className={gapClass(r.difference)}>{r.difference === null ? "—" : amount(r.difference)}</td>
                <td><Verdict gap={r.difference} /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="bc-empty">Aucune session de caisse sur la période.</td></tr>}
          </tbody>
          {done.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={4}>Total des caisses comptées{pending > 0 && <span>{pending} caisse(s) à compter</span>}</td>
                <td className="bc-num">{amount(total((r) => r.theoretical))}</td>
                <td className="bc-num">{amount(total((r) => r.value ?? 0))}</td>
                <td className={gapClass(totalGap)}>{amount(totalGap ?? 0)}</td>
                <td>{balanced ? "Cohérent" : "À vérifier"}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}
