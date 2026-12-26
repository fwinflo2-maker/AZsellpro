"use client";

import { confirmBelowCost } from "@/lib/below-cost-confirm";
import { isBelowCost } from "@/lib/item-rules";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Printer, Save, Tags, Undo2 } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { updatePricesAction } from "../stocks/actions";
import type { ItemOption } from "../stocks/types";
import { EditName } from "@/components/record-editor";

type Draft = { salePrice: string; purchasePrice: string };

export function PrixWindow(props: { items: ItemOption[]; canEdit: boolean; canSeeCost: boolean; initialSearch?: string }) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [search, setSearch] = useState(props.initialSearch ?? "");
  const [category, setCategory] = useState("");
  const [percent, setPercent] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const categories = useMemo(() => [...new Set(props.items.map((i) => i.categoryName).filter(Boolean))].sort(), [props.items]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return props.items.filter((i) =>
      (!category || i.categoryName === category) &&
      (!q || i.rawName.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q)));
  }, [props.items, search, category]);

  const value = (i: ItemOption): Draft => drafts[i.id] ?? { salePrice: String(i.salePrice), purchasePrice: String(i.purchasePrice) };
  const isChanged = (i: ItemOption) => {
    const d = drafts[i.id];
    if (!d) return false;
    return Number(d.salePrice) !== i.salePrice || (props.canSeeCost && Number(d.purchasePrice) !== i.purchasePrice);
  };
  const changed = props.items.filter(isChanged);

  function setField(i: ItemOption, k: keyof Draft, v: string) {
    setDrafts((d) => ({ ...d, [i.id]: { ...value(i), [k]: v } }));
  }

  function applyPercent(field: keyof Draft) {
    const p = Number(percent);
    if (!Number.isFinite(p) || p === 0) return setError("Saisissez un pourcentage (ex : 5 ou -10).");
    setError(null);
    setDrafts((d) => {
      const next = { ...d };
      for (const i of filtered) {
        const base = next[i.id] ?? value(i);
        next[i.id] = { ...base, [field]: String(Math.round((Number(base[field]) || 0) * (1 + p / 100))) };
      }
      return next;
    });
  }

  const belowCost = props.canSeeCost ? props.items.filter((i) => isBelowCost(i.salePrice, i.purchasePrice)) : [];

  function save() {
    setError(null);
    setNotice(null);
    const payload = changed.map((i) => ({
      id: i.id,
      salePrice: Number(value(i).salePrice),
      purchasePrice: props.canSeeCost ? Number(value(i).purchasePrice) : undefined,
    }));
    if (payload.some((p) => !(p.salePrice >= 0) || (p.purchasePrice != null && !(p.purchasePrice >= 0)))) return setError("Un prix saisi est invalide.");
    startTransition(async () => {
      if (!(await confirmBelowCost({ items: payload }))) return;
      const res = await updatePricesAction(payload);
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`${payload.length} prix mis à jour.`);
      setDrafts({});
      router.refresh();
    });
  }

  return (
    <Window
      domain="stocks"
      eyebrow="Stock"
      title="Mise à jour des prix"
      subtitle="Modifiez les prix directement dans le tableau, puis enregistrez en une fois."
      icon={Tags}
      actions={<Link className="btn btn-secondary btn-sm" href="/stocks/rapports/liste-prix-vente"><Printer size={14} /> Imprimer la liste de prix</Link>}
    >
      <Flash notice={notice} error={error} />
      {belowCost.length > 0 && (
        <Flash notice={null} error={`${belowCost.length} article(s) avec un prix d'achat supérieur ou égal au prix de vente : ${belowCost.slice(0, 5).map((i) => i.rawName).join(", ")}${belowCost.length > 5 ? "…" : ""}. Vérifiez leurs prix.`} />
      )}

      <section className="card">
        <header className="card-head">
          <div>
            <h2>Tarifs</h2>
            <p>{filtered.length} article(s) affiché(s){changed.length ? ` · ${changed.length} modification(s) en attente` : ""}.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select aria-label="Catégorie" style={{ ...fieldInput, width: "auto", padding: "6px 10px", fontSize: 12 }} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">Toutes catégories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input aria-label="Rechercher" style={{ ...fieldInput, width: 180, padding: "7px 10px", fontSize: 12 }} placeholder="SKU / article…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </header>

        {props.canEdit && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "0 22px 12px" }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Variation sur les articles affichés :</span>
            <input aria-label="Pourcentage" style={{ ...fieldInput, width: 90, padding: "6px 10px" }} type="number" step="any" placeholder="+5 %" value={percent} onChange={(e) => setPercent(e.target.value)} />
            <button className="btn btn-secondary btn-sm" onClick={() => applyPercent("salePrice")}>Appliquer au prix de vente</button>
            {props.canSeeCost && <button className="btn btn-secondary btn-sm" onClick={() => applyPercent("purchasePrice")}>Appliquer au prix d&apos;achat</button>}
          </div>
        )}

        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>SKU</th><th>Article</th><th>Catégorie</th>
                {props.canSeeCost && <th className="num" style={{ width: 150 }}>Prix d&apos;achat HT</th>}
                <th className="num" style={{ width: 150 }}>Prix de vente HT</th>
                {props.canSeeCost && <th className="num">Marge</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) => {
                const v = value(i);
                const sp = Number(v.salePrice);
                const pp = Number(v.purchasePrice);
                const margin = props.canSeeCost && sp > 0 ? ((sp - pp) / sp) * 100 : null;
                return (
                  <tr key={i.id} className={isChanged(i) ? "is-selected" : undefined}>
                    <td className="cell-muted num">{i.sku}</td>
                    <td className="cell-strong"><EditName kind="item" id={i.id}>{i.rawName}</EditName></td>
                    <td className="cell-muted">{i.categoryName || "—"}</td>
                    {props.canSeeCost && (
                      <td className="num">
                        {props.canEdit
                          ? <input aria-label={`Prix d'achat ${i.rawName}`} style={{ ...fieldInput, textAlign: "right", padding: "6px 8px" }} type="number" min={0} step="any" value={v.purchasePrice} onChange={(e) => setField(i, "purchasePrice", e.target.value)} />
                          : amount(i.purchasePrice)}
                      </td>
                    )}
                    <td className="num">
                      {props.canEdit
                        ? <input aria-label={`Prix de vente ${i.rawName}`} style={{ ...fieldInput, textAlign: "right", padding: "6px 8px" }} type="number" min={0} step="any" value={v.salePrice} onChange={(e) => setField(i, "salePrice", e.target.value)} />
                        : amount(i.salePrice)}
                    </td>
                    {props.canSeeCost && (
                      <td className="num" style={{ color: margin != null && margin < 0 ? "var(--red)" : undefined }}>{margin != null ? `${margin.toFixed(1)} %` : "—"}</td>
                    )}
                  </tr>
                );
              })}
              {filtered.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun article.</td></tr>}
            </tbody>
          </table>
        </div>

        {props.canEdit && (
          <footer className="win-form-foot">
            <button className="btn btn-secondary" disabled={!changed.length || pending} onClick={() => setDrafts({})}><Undo2 size={14} /> Annuler les changements</button>
            <button className="btn btn-primary" disabled={!changed.length || pending} onClick={save}>
              {pending ? <><Spinner size={13} /> Enregistrement…</> : <><Save size={14} /> Enregistrer {changed.length || ""} modification(s)</>}
            </button>
          </footer>
        )}
      </section>
    </Window>
  );
}
