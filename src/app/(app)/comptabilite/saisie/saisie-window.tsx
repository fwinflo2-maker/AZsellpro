"use client";

import { allowedCounterpart, suggestAccount } from "@/lib/expense-accounts";
import { useMemo, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { NotebookPen, Plus, Save, Trash2 } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { postManualEntryAction } from "./actions";

type Party = { id: string; code: string; name: string };
interface Line { accountCode: string; partyId: string; debit: string; credit: string }

const CLIENT = ["411", "412", "413", "414", "416", "418", "419"];
const SUPPLIER = ["401", "402", "408", "409"];
const kindOf = (code: string): "customer" | "supplier" | null =>
  CLIENT.some((p) => code.startsWith(p)) ? "customer" : SUPPLIER.some((p) => code.startsWith(p)) ? "supplier" : null;
const emptyLine = (): Line => ({ accountCode: "", partyId: "", debit: "", credit: "" });
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function SaisieWindow(props: {
  canCreate: boolean;
  journals: { code: string; label: string }[];
  accounts: { code: string; label: string }[];
  customers: Party[];
  suppliers: Party[];
  fiscalYear: { label: string; start: string; end: string } | null;
  recent: { id: string; date: string; reference: string | null; label: string; journal: string; total: number }[];
}) {
  const router = useRouter();
  const [journal, setJournal] = useState(props.journals.find((j) => j.code === "OD")?.code ?? props.journals[0]?.code ?? "");
  const [date, setDate] = useState(todayIso);
  const [reference, setReference] = useState("");
  const [label, setLabel] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine(), emptyLine()]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const accountLabel = useMemo(() => new Map(props.accounts.map((a) => [a.code, a.label])), [props.accounts]);

  const totD = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totC = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const gap = Math.round((totD - totC) * 100) / 100;

  // Proposition d'après le libellé, placée sur la première ligne encore sans compte.
  const suggested = suggestAccount(label, true, props.accounts.filter((a) => allowedCounterpart(a.code, true)));
  const free = lines.findIndex((l) => !l.accountCode.trim());

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  /** Ligne suivante pré-remplie avec le montant qui équilibre la pièce (comme Sage). */
  function addLine() {
    setLines((ls) => [...ls, gap > 0 ? { ...emptyLine(), credit: String(gap) } : gap < 0 ? { ...emptyLine(), debit: String(-gap) } : emptyLine()]);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    if (!label.trim()) return setError("Saisissez le libellé de la pièce.");
    if (Math.abs(gap) > 0.005) return setError(`Pièce déséquilibrée : écart ${amount(Math.abs(gap))} F.`);
    for (const l of lines) {
      const k = kindOf(l.accountCode.trim());
      if (k && !l.partyId && (Number(l.debit) || Number(l.credit))) return setError(`Compte ${l.accountCode} : choisissez le ${k === "customer" ? "client" : "fournisseur"}.`);
    }
    startTransition(async () => {
      const res = await postManualEntryAction({
        journalCode: journal, entryDate: date, reference: reference.trim() || undefined, label: label.trim(),
        lines: lines.map((l) => {
          const k = kindOf(l.accountCode.trim());
          return { accountCode: l.accountCode.trim(), partyKind: k, partyId: k ? l.partyId || null : null, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 };
        }),
      });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`Pièce ${res.reference} enregistrée (${amount(totD)} F).`);
      setReference(""); setLabel(""); setLines([emptyLine(), emptyLine()]);
      router.refresh();
    });
  }

  return (
    <Window domain="comptabilite" eyebrow="Comptabilité · SYSCOHADA" title="Saisie d'écritures"
      subtitle="Saisie par pièce : opérations diverses, régularisations, reprises de soldes. Les comptes de tiers exigent le client ou le fournisseur."
      icon={NotebookPen}
      actions={<Link className="btn btn-secondary btn-sm" href="/comptabilite/journal">Journal des écritures</Link>}>
      <Flash notice={notice} error={error} />
      {!props.fiscalYear && <p className="form-error" style={{ margin: 0 }}>Aucun exercice ouvert : créez-le dans Paramétrage → Comptabilité avant de saisir.</p>}
      <datalist id="saisie-accounts">
        {props.accounts.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
      </datalist>
      <form className="card" onSubmit={submit}>
        <div className="card-body" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <label className="field" style={{ margin: 0, flex: "0 0 200px" }}><span>Journal</span>
            <select style={fieldInput} value={journal} onChange={(e) => setJournal(e.target.value)}>
              {props.journals.map((j) => <option key={j.code} value={j.code}>{j.code} — {j.label}</option>)}
            </select>
          </label>
          <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>Date</span>
            <input style={fieldInput} type="date" value={date} min={props.fiscalYear?.start} max={props.fiscalYear?.end} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>N° de pièce</span>
            <input style={fieldInput} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Automatique" />
          </label>
          <label className="field" style={{ margin: 0, flex: "1 1 260px" }}><span>Libellé *</span>
            <input style={fieldInput} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex. Reprise solde client, régularisation…" />
          </label>
        </div>
        {suggested && free >= 0 && !lines.some((l) => l.accountCode.trim() === suggested) && (
          <p style={{ margin: 0, padding: "0 16px 8px", fontSize: 12.5, color: "var(--muted)" }}>
            Compte proposé d&apos;après le libellé : <b>{suggested} {accountLabel.get(suggested)}</b>{" "}
            <button type="button" className="link-btn" onClick={() => setLine(free, { accountCode: suggested, partyId: "" })}>Utiliser</button>
          </p>
        )}
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th style={{ width: 130 }}>Compte</th><th>Intitulé / tiers</th><th className="num" style={{ width: 150 }}>Débit</th><th className="num" style={{ width: 150 }}>Crédit</th><th style={{ width: 40 }} /></tr></thead>
            <tbody>
              {lines.map((l, i) => {
                const code = l.accountCode.trim();
                const k = kindOf(code);
                const parties = k === "customer" ? props.customers : k === "supplier" ? props.suppliers : [];
                return (
                  <tr key={i}>
                    <td><input style={fieldInput} list="saisie-accounts" value={l.accountCode} onChange={(e) => setLine(i, { accountCode: e.target.value, partyId: "" })} placeholder="Compte" /></td>
                    <td>
                      <div style={{ fontSize: 12, color: accountLabel.has(code) ? "var(--muted)" : "var(--red)" }}>{code ? accountLabel.get(code) ?? "Compte inconnu" : ""}</div>
                      {k && (
                        <select style={{ ...fieldInput, marginTop: 4 }} value={l.partyId} onChange={(e) => setLine(i, { partyId: e.target.value })}>
                          <option value="">— {k === "customer" ? "Client" : "Fournisseur"} —</option>
                          {parties.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
                        </select>
                      )}
                    </td>
                    <td><input style={{ ...fieldInput, textAlign: "right" }} type="number" min={0} step="0.01" value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} /></td>
                    <td><input style={{ ...fieldInput, textAlign: "right" }} type="number" min={0} step="0.01" value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} /></td>
                    <td>{lines.length > 2 && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label="Supprimer la ligne"><Trash2 size={13} /></button>}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="cell-strong">
                <td colSpan={2}>Totaux {Math.abs(gap) > 0.005 ? <span style={{ color: "var(--red)", marginLeft: 8 }}>écart {amount(Math.abs(gap))} {gap > 0 ? "au débit" : "au crédit"}</span> : totD > 0 ? <span style={{ color: "var(--green)", marginLeft: 8 }}>pièce équilibrée</span> : null}</td>
                <td className="num">{amount(totD)}</td><td className="num">{amount(totC)}</td><td />
              </tr>
            </tfoot>
          </table>
        </div>
        <footer className="win-form-foot">
          <button type="button" className="btn btn-secondary" onClick={addLine}><Plus size={14} /> Ligne</button>
          {props.canCreate && <button type="submit" className="btn btn-primary" disabled={pending || !props.fiscalYear}>{pending ? <Spinner /> : <Save size={14} />} Enregistrer la pièce</button>}
        </footer>
      </form>

      <section className="card">
        <header className="card-head"><div><h2>Dernières saisies manuelles</h2><p>Une erreur se corrige par extourne depuis le journal des écritures.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Jnl</th><th>Pièce</th><th>Libellé</th><th className="num">Montant</th></tr></thead>
            <tbody>
              {props.recent.map((r) => (
                <tr key={r.id}><td>{dateFr(new Date(r.date))}</td><td className="cell-muted">{r.journal}</td><td className="cell-muted num">{r.reference ?? ""}</td><td>{r.label}</td><td className="num">{amount(r.total)}</td></tr>
              ))}
              {props.recent.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune saisie manuelle.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
