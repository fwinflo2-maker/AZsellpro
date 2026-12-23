"use client";

import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Save, SlidersHorizontal } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { adjustStockAction } from "../stocks/actions";
import type { AgencyCol, ItemOption } from "../stocks/types";
import { ComboSelect } from "@/components/combo-select";
import { PdfPreviewButton } from "@/components/pdf-preview-button";

interface Row { id: string; date: string; item: string; sku: string; agencyCode: string; direction: string; quantity: number; reference: string | null }

export function AjustementsWindow(props: {
  items: ItemOption[];
  agencies: AgencyCol[];
  defaultAgencyId: string;
  /** Quantité actuelle par « agence:article ». */
  levels: Record<string, number>;
  canEdit: boolean;
  /** Agence choisie dans le bandeau : ne pas en changer automatiquement. */
  lockedAgency?: boolean;
  /** Article présélectionné (lien « Modifier le stock » depuis la fenêtre Stock). */
  defaultItemId?: string;
  history: Row[];
}) {
  const router = useRouter();
  // Agence où se trouve l'article : en vue « Toutes agences », on évite de
  // proposer une agence vide quand l'article n'est stocké qu'ailleurs.
  const agencyFor = (id: string, fallback: string) => {
    if (!id || props.levels[`${fallback}:${id}`]) return fallback;
    const holders = props.agencies.filter((a) => (props.levels[`${a.id}:${id}`] ?? 0) !== 0);
    return holders.length === 1 ? holders[0].id : fallback;
  };
  const [itemId, setItemId] = useState(props.defaultItemId ?? "");
  const [agencyId, setAgencyId] = useState(() => {
    const base = props.defaultAgencyId || props.agencies[0]?.id || "";
    return props.lockedAgency ? base : agencyFor(props.defaultItemId ?? "", base);
  });
  function chooseItem(id: string) {
    setItemId(id);
    if (!props.lockedAgency) setAgencyId((cur) => agencyFor(id, cur));
  }
  const [direction, setDirection] = useState<"IN" | "OUT" | "SET">("SET");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const current = itemId ? props.levels[`${agencyId}:${itemId}`] ?? 0 : null;
  const q = Number(qty);
  const after = current != null && (direction === "SET" ? qty.trim() !== "" && q >= 0 : q > 0) ? (direction === "SET" ? q : current + (direction === "IN" ? q : -q)) : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!itemId) return setError("Choisissez un article.");
    if (direction === "SET" ? !(qty.trim() !== "" && q >= 0) : !(q > 0)) return setError(direction === "SET" ? "Saisissez la nouvelle quantité en stock (0 ou plus)." : "Saisissez une quantité positive.");
    if (!reason.trim()) return setError("Le motif est obligatoire.");
    const delta = direction === "SET" ? Math.round((q - (current ?? 0)) * 1000) / 1000 : direction === "IN" ? q : -q;
    if (delta === 0) return setError("La quantité saisie est égale au stock actuel : aucun ajustement nécessaire.");
    startTransition(async () => {
      const res = await adjustStockAction({ agencyId, itemId, delta, reason: reason.trim() });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.pending ? "Ajustement soumis au circuit de validation." : `Ajustement enregistré (${delta > 0 ? "+" : ""}${amount(delta)}).`);
      setQty("");
      setReason("");
      router.refresh();
    });
  }

  return (
    <Window domain="stocks" eyebrow="Stock" title="Modifier le stock (ajustements)" subtitle="Fixez directement la quantité en stock d'un article ou corrigez-la par une entrée / sortie (casse, perte, régularisation) — chaque modification est tracée dans les mouvements." icon={SlidersHorizontal}>
      <Flash notice={notice} error={error} />
      <div className={props.canEdit ? "win-split" : undefined}>
        {props.canEdit && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Modifier le stock d&apos;un article</h2><p>« Fixer le stock » remplace la quantité par celle comptée ; entrée (+) / sortie (−) corrige d&apos;un écart. Motif obligatoire.</p></div></header>
            <div className="card-body">
              <div className="form-grid-2">
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Article *</span>
                  <ComboSelect style={fieldInput} value={itemId} onChange={(e) => chooseItem(e.target.value)}>
                    <option value="">— Choisir un article ({props.items.length}) —</option>
                    {props.items.map((i) => <option key={i.id} value={i.id} data-search={i.barcode}>{i.name}</option>)}
                  </ComboSelect>
                </label>
                {props.agencies.length > 1 && (
                  <label className="field"><span>Agence</span>
                    <select style={fieldInput} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                      {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </label>
                )}
                <label className="field"><span>Opération</span>
                  <select style={fieldInput} value={direction} onChange={(e) => setDirection(e.target.value as "IN" | "OUT" | "SET")}>
                    <option value="SET">Fixer le stock à (quantité comptée)</option>
                    <option value="IN">Entrée (+)</option>
                    <option value="OUT">Sortie (−)</option>
                  </select>
                </label>
                <label className="field"><span>{direction === "SET" ? "Nouvelle quantité en stock" : "Quantité"}</span>
                  <input style={fieldInput} type="number" min={0} step="any" value={qty} onChange={(e) => setQty(e.target.value)} />
                </label>
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Motif *</span>
                  <input style={fieldInput} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Casse, don, perte, régularisation…" />
                </label>
              </div>
              {current != null && (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                  Stock actuel : <b className="num">{amount(current)}</b>
                  {after != null && <> → après ajustement : <b className="num" style={{ color: after < 0 ? "var(--red)" : "var(--ink)" }}>{amount(after)}</b></>}
                </p>
              )}
            </div>
<EntryHint debit="311 Marchandises (entrée) ou 6031 (sortie)" credit="6031 Variation de stock (entrée) ou 311 (sortie)" />
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : <><Save size={14} /> Enregistrer l&apos;ajustement</>}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head"><div><h2>Derniers ajustements</h2><p>{props.history.length} opération(s) récente(s).</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Article</th><th>Agence</th><th className="num">Quantité</th><th>Bon</th></tr></thead>
              <tbody>
                {props.history.map((m) => (
                  <tr key={m.id}>
                    <td className="cell-muted">{dateFr(m.date)}</td>
                    <td className="cell-strong">{m.item} <span className="cell-muted num">{m.sku}</span></td>
                    <td className="cell-muted">{m.agencyCode}</td>
                    <td className="num cell-strong" style={{ color: m.direction === "IN" ? "var(--green)" : "var(--red)" }}>{m.direction === "IN" ? "+" : "−"}{amount(m.quantity)}</td>
                    <td><PdfPreviewButton url={`/api/stock/mouvements/${m.id}/pdf`} title={`Bon d'ajustement — ${m.item}`} label="Aperçu" className="btn btn-secondary btn-sm" /></td>
                  </tr>
                ))}
                {props.history.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun ajustement.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}
