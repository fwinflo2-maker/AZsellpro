"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BellRing, FileText, Mail, MessageCircle } from "lucide-react";
import { Window, Flash, Stat, StatRow, fieldInput } from "@/components/window";
import { amount, dateFr } from "@/lib/format";
import { recordDunningAction } from "./actions";

interface Row {
  customerId: string; code: string; name: string; phone: string | null; email: string | null;
  overdue: number; notDue: number; maxLate: number; count: number; suggested: number;
  last: { date: string; level: number; channel: string; by: string | null } | null;
  historyCount: number;
  texts: string[]; // niveaux 1, 2, 3
}

const LEVELS = ["", "Rappel amiable", "Relance", "Mise en demeure"];
const TONE = ["", "blue", "amber", "red"];

/** Numéro international pour wa.me (préfixe pays conservé s'il est saisi). */
function waNumber(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, "").replace(/^\+/, "").replace(/^00/, "");
  return digits.length >= 8 ? digits : null;
}

export function RelancesWindow({ rows, canRecord }: { rows: Row[]; canRecord: boolean }) {
  const router = useRouter();
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const total = rows.reduce((s, r) => s + r.overdue, 0);
  const byLevel = [1, 2, 3].map((l) => rows.filter((r) => r.suggested === l).length);

  function record(r: Row, level: number, channel: string) {
    if (!canRecord) return;
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await recordDunningAction(r.customerId, level, channel);
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`${LEVELS[level]} enregistré(e) pour ${r.name} (${channel}).`);
      router.refresh();
    });
  }

  return (
    <Window domain="ventes" eyebrow="Recouvrement" title="Relances clients"
      subtitle="Factures échues par client, niveau de relance proposé selon le retard et l'historique : rappel, relance, mise en demeure."
      icon={BellRing}
      actions={<Link className="btn btn-secondary btn-sm" href="/balance-agee?type=clients">Balance âgée</Link>}>
      <Flash notice={notice} error={error} />
      <StatRow>
        <Stat label="Montant échu" value={`${amount(total)} F`} tone="red" hint={`${rows.length} client(s)`} />
        <Stat label="Rappels à envoyer" value={byLevel[0]} />
        <Stat label="Relances" value={byLevel[1]} tone={byLevel[1] ? "amber" : undefined} />
        <Stat label="Mises en demeure" value={byLevel[2]} tone={byLevel[2] ? "red" : undefined} />
      </StatRow>

      <section className="card">
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Client</th><th className="num">Échu</th><th className="num">Non échu</th><th className="num">Retard max</th><th>Dernière relance</th><th>Niveau</th><th>Envoyer</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const level = levels[r.customerId] ?? r.suggested;
                const text = r.texts[level - 1];
                const wa = waNumber(r.phone);
                return (
                  <tr key={r.customerId}>
                    <td className="cell-strong">
                      <Link href={`/releve-tiers?type=clients&id=${r.customerId}`}>{r.name}</Link>
                      <div className="cell-muted" style={{ fontSize: 11 }}>{r.code}{r.phone ? ` · ${r.phone}` : ""} · {r.count} facture(s)</div>
                    </td>
                    <td className="num cell-strong" style={{ color: "var(--red)" }}>{amount(r.overdue)}</td>
                    <td className="num cell-muted">{r.notDue ? amount(r.notDue) : ""}</td>
                    <td className="num">{r.maxLate} j</td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>
                      {r.last ? <>{dateFr(new Date(r.last.date))} · {LEVELS[r.last.level]} ({r.last.channel})</> : "Jamais"}
                    </td>
                    <td>
                      <select style={{ ...fieldInput, padding: "4px 6px" }} value={level} onChange={(e) => setLevels((s) => ({ ...s, [r.customerId]: Number(e.target.value) }))}>
                        {[1, 2, 3].map((l) => <option key={l} value={l}>{LEVELS[l]}</option>)}
                      </select>
                      {level === r.suggested && <span className={`pill ${TONE[level]}`} style={{ marginTop: 4, display: "inline-flex" }}><i />proposé</span>}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <a className="btn btn-secondary btn-sm" href={`/api/relances/${r.customerId}/pdf?niveau=${level}`} target="_blank" rel="noreferrer" title="Lettre PDF"
                        onClick={() => record(r, level, "lettre")}><FileText size={13} /></a>{" "}
                      {wa && <a className="btn btn-secondary btn-sm" href={`https://wa.me/${wa}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" title="WhatsApp"
                        onClick={() => record(r, level, "WhatsApp")}><MessageCircle size={13} /></a>}{" "}
                      {r.email && <a className="btn btn-secondary btn-sm" href={`mailto:${r.email}?subject=${encodeURIComponent(LEVELS[level])}&body=${encodeURIComponent(text)}`} title="E-mail"
                        onClick={() => record(r, level, "e-mail")}><Mail size={13} /></a>}{" "}
                      {canRecord && <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => record(r, level, "téléphone")} title="Relance faite par téléphone">Tél.</button>}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune facture échue. 🎉</td></tr>}
            </tbody>
          </table>
        </div>
        <p style={{ margin: 0, padding: "8px 14px", fontSize: 11.5, color: "var(--muted)" }}>
          Chaque envoi est enregistré dans l&apos;historique du client. Le niveau proposé augmente si la dernière relance date de plus de 8 jours sans règlement.
        </p>
      </section>
    </Window>
  );
}
