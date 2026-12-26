"use client";

import { confirmBelowCost } from "@/lib/below-cost-confirm";
import { DeleteButton } from "@/components/delete-button";
import { useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Download, Package, Plus, Save } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { upsertItemAction } from "../stocks/actions";
import type { AgencyCol, ItemOption } from "../stocks/types";
import { Popup } from "@/components/popup";

interface FormState {
  name: string;
  sku: string;
  barcode: string;
  categoryName: string;
  type: "PRODUCT" | "SERVICE";
  purchasePrice: string;
  salePrice: string;
  minStock: string;
  agencyId: string;
  initialQty: string;
  taxRateId: string;
  /** Taux libre quand taxRateId === CUSTOM_TAX. */
  customRate: string;
  applyTaxToCategory: boolean;
}

const CUSTOM_TAX = "__custom";
const EXEMPT_TAX = "__exempt";

const LIST_LIMIT = 60;

export function ArticlesWindow(props: {
  items: ItemOption[];
  /** Toutes les catégories de l'entreprise (y compris sans article). */
  categoryNames?: string[];
  stock: Record<string, number>;
  agencies: AgencyCol[];
  defaultAgencyId: string;
  canCreate: boolean;
  canEdit: boolean;
  canSeeCost: boolean;
  initialEditId: string | null;
  /** Taxes TVA paramétrées (Paramétrage → Référentiels). */
  taxOptions?: { id: string; label: string; rate: number }[];
  defaultTaxLabel?: string;
  defaultTaxRate?: number;
}) {
  const router = useRouter();
  const empty = (): FormState => ({
    name: "", sku: "", barcode: "", categoryName: "", type: "PRODUCT",
    purchasePrice: "", salePrice: "", minStock: "0",
    agencyId: props.defaultAgencyId || props.agencies[0]?.id || "", initialQty: "0", taxRateId: "",
    customRate: "", applyTaxToCategory: false,
  });
  const fromItem = (i: ItemOption): FormState => ({
    name: i.rawName, sku: i.sku, barcode: i.barcode ?? "", categoryName: i.categoryName, type: i.type,
    purchasePrice: String(i.purchasePrice), salePrice: String(i.salePrice), minStock: String(i.minStock),
    agencyId: "", initialQty: "0", taxRateId: i.taxRateId ?? "",
    customRate: "", applyTaxToCategory: false,
  });

  const initialEdit = props.canEdit && props.initialEditId ? props.items.find((i) => i.id === props.initialEditId) ?? null : null;
  const [editing, setEditing] = useState<ItemOption | null>(initialEdit);
  const [f, setF] = useState<FormState>(initialEdit ? fromItem(initialEdit) : empty());
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nameRef = useRef<HTMLInputElement>(null);

  const rateById = useMemo(() => new Map((props.taxOptions ?? []).map((t) => [t.id, t.rate])), [props.taxOptions]);
  const rateLabel = (taxRateId: string | null) => {
    const r = taxRateId ? rateById.get(taxRateId) : props.defaultTaxRate ?? 18;
    if (r == null) return "—";
    return r === 0 ? "Exo." : `${String(r).replace(".", ",")} %`;
  };

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const showForm = editing ? props.canEdit : props.canCreate;

  const categories = useMemo(
    () => [...new Set([...(props.categoryNames ?? []), ...props.items.map((i) => i.categoryName).filter(Boolean)])].sort((a, b) => a.localeCompare(b, "fr")),
    [props.items, props.categoryNames],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return props.items;
    return props.items.filter((i) =>
      i.rawName.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q) ||
      (i.barcode ?? "").toLowerCase().includes(q) || i.categoryName.toLowerCase().includes(q));
  }, [props.items, search]);

  function startNew() {
    setEditing(null);
    setF(empty());
    setError(null);
    window.history.replaceState(window.history.state, "", "/articles");
    requestAnimationFrame(() => nameRef.current?.focus());
  }

  function startEdit(item: ItemOption) {
    if (!props.canEdit) return;
    setEditing(item);
    setF(fromItem(item));
    setError(null);
    setNotice(null);
    window.history.replaceState(window.history.state, "", `/articles?id=${item.id}`);
    requestAnimationFrame(() => nameRef.current?.focus());
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!f.name.trim()) {
      setError("La désignation est obligatoire.");
      nameRef.current?.focus();
      return;
    }
    const sp = Number(f.salePrice || 0);
    const pp = Number(f.purchasePrice || 0);
    if (!(sp >= 0) || !(pp >= 0)) return setError("Prix invalide.");
    let customVatRate: number | null = null;
    if (f.taxRateId === EXEMPT_TAX) customVatRate = 0;
    else if (f.taxRateId === CUSTOM_TAX) {
      const r = Number(String(f.customRate).replace(",", "."));
      if (f.customRate.trim() === "" || !(r >= 0) || r > 100) return setError("Saisissez un taux de TVA entre 0 et 100 %.");
      customVatRate = r;
    }
    const wasEditing = editing;
    startTransition(async () => {
      const cost = props.canSeeCost || !wasEditing ? pp : undefined;
      if (!(await confirmBelowCost({ items: [{ id: wasEditing?.id, name: f.name.trim(), salePrice: sp, purchasePrice: cost }] }))) return;
      const res = await upsertItemAction({
        id: wasEditing?.id,
        sku: f.sku.trim() || undefined,
        name: f.name.trim(),
        barcode: f.barcode.trim() || null,
        categoryName: f.categoryName.trim() || null,
        type: f.type,
        purchasePrice: pp,
        salePrice: sp,
        minStock: Number(f.minStock) || 0,
        agencyId: f.agencyId || undefined,
        initialQty: wasEditing ? undefined : Number(f.initialQty) || 0,
        taxRateId: customVatRate != null ? undefined : (f.taxRateId || null),
        customVatRate,
        applyTaxToCategory: Boolean(wasEditing && f.applyTaxToCategory && f.categoryName.trim()),
      });
      if (!res.ok) {
        setError(res.error ?? "Erreur.");
        return;
      }
      if (wasEditing) {
        setNotice(`Article ${res.reference ?? wasEditing.sku} mis à jour.`);
      } else {
        setNotice(`Article ${res.reference ?? ""} « ${f.name.trim()} » créé. Vous pouvez saisir le suivant.`);
        setF(empty());
        requestAnimationFrame(() => nameRef.current?.focus());
      }
      router.refresh();
    });
  }

  const margin = props.canSeeCost && Number(f.salePrice) > 0 && Number(f.purchasePrice) > 0
    ? ((Number(f.salePrice) - Number(f.purchasePrice)) / Number(f.salePrice)) * 100
    : null;

  const formElement = (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head">
              <div>
                <h2>{editing ? `Modifier ${editing.sku}` : "Nouvel article"}</h2>
                <p>{editing ? "Les modifications s'appliquent à toutes les agences." : "Seule la désignation est obligatoire — le code SKU est généré si vide."}</p>
              </div>
            </header>
            {editing && (notice || error) && <div className="popup-flash"><Flash notice={notice} error={error} /></div>}
            <div className="card-body">
              <div className="form-grid-2">
                <label className="field" style={{ gridColumn: "1 / -1" }}>
                  <span>Désignation *</span>
                  <input ref={nameRef} autoFocus style={fieldInput} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Ex : Ramette A4 80g" />
                </label>
                <label className="field">
                  <span>Prix de vente HT (FCFA)</span>
                  <input style={fieldInput} type="number" min={0} step="any" value={f.salePrice} onChange={(e) => set("salePrice", e.target.value)} placeholder="0" />
                </label>
                {(props.canSeeCost || !editing) && (
                  <label className="field">
                    <span>Prix d&apos;achat HT (FCFA)</span>
                    <input style={fieldInput} type="number" min={0} step="any" value={f.purchasePrice} onChange={(e) => set("purchasePrice", e.target.value)} placeholder="0" />
                  </label>
                )}
                <label className="field">
                  <span style={{ display: "flex", justifyContent: "space-between" }}>Catégorie <Link href="/categories" style={{ fontWeight: 600 }}>Gérer les catégories</Link></span>
                  <input style={fieldInput} list="article-categories" value={f.categoryName} onChange={(e) => set("categoryName", e.target.value)} placeholder="Ex : Bureautique" />
                  <datalist id="article-categories">
                    {categories.map((c) => <option key={c} value={c} />)}
                  </datalist>
                </label>
                <label className="field">
                  <span>Taxe (TVA)</span>
                  <select style={fieldInput} value={f.taxRateId} onChange={(e) => set("taxRateId", e.target.value)}>
                    <option value="">TVA par défaut ({props.defaultTaxLabel ?? "18 %"})</option>
                    {(props.taxOptions ?? []).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                    {!(props.taxOptions ?? []).some((t) => t.rate === 0) && <option value={EXEMPT_TAX}>Exonéré de TVA (0 %)</option>}
                    <option value={CUSTOM_TAX}>Autre taux…</option>
                  </select>
                </label>
                {f.taxRateId === CUSTOM_TAX && (
                  <label className="field">
                    <span>Taux de TVA (%)</span>
                    <input style={fieldInput} type="number" min={0} max={100} step="0.01" value={f.customRate} onChange={(e) => set("customRate", e.target.value)} placeholder="Ex : 10 (taux réduit)" autoFocus />
                  </label>
                )}
                {editing && f.categoryName.trim() && (
                  <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8, gridColumn: "1 / -1" }}>
                    <input type="checkbox" checked={f.applyTaxToCategory} onChange={(e) => set("applyTaxToCategory", e.target.checked)} />
                    <span>Appliquer cette TVA à tous les articles de la catégorie « {f.categoryName.trim()} »</span>
                  </label>
                )}
                <label className="field">
                  <span>Type</span>
                  <select style={fieldInput} value={f.type} onChange={(e) => set("type", e.target.value as FormState["type"])}>
                    <option value="PRODUCT">Produit stocké</option>
                    <option value="SERVICE">Prestation / Service</option>
                  </select>
                </label>
                <label className="field">
                  <span>Code SKU (auto si vide)</span>
                  <input style={fieldInput} value={f.sku} onChange={(e) => set("sku", e.target.value)} placeholder="Ex : ART-00001" />
                </label>
                <label className="field">
                  <span>Code-barres (EAN / scan)</span>
                  <input style={fieldInput} value={f.barcode} onChange={(e) => set("barcode", e.target.value)} placeholder="Optionnel" />
                </label>
                {f.type === "PRODUCT" && (
                  <label className="field">
                    <span>Seuil d&apos;alerte stock</span>
                    <input style={fieldInput} type="number" min={0} step="any" value={f.minStock} onChange={(e) => set("minStock", e.target.value)} />
                  </label>
                )}
                {!editing && f.type === "PRODUCT" && props.agencies.length > 0 && (
                  <>
                    <label className="field">
                      <span>Stock initial</span>
                      <input style={fieldInput} type="number" min={0} step="any" value={f.initialQty} onChange={(e) => set("initialQty", e.target.value)} />
                    </label>
                    {props.agencies.length > 1 && (
                      <label className="field">
                        <span>Agence du stock initial</span>
                        <select style={fieldInput} value={f.agencyId} onChange={(e) => set("agencyId", e.target.value)}>
                          {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      </label>
                    )}
                  </>
                )}
              </div>
              {margin != null && (
                <p style={{ margin: 0, fontSize: 12, color: margin < 0 ? "var(--red)" : "var(--muted)" }}>
                  Marge sur prix de vente : <b className="num">{margin.toFixed(1)} %</b>
                </p>
              )}
            </div>
            <footer className="win-form-foot">
              {editing && <button type="button" className="btn btn-secondary" onClick={startNew}>Annuler</button>}
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : editing ? <><Save size={14} /> Enregistrer</> : <><Plus size={14} /> Créer l&apos;article</>}
              </button>
            </footer>
          </form>
  );
  const editForm = editing ? <Popup label="Modifier l'article" onClose={startNew}>{formElement}</Popup> : formElement;

  return (
    <Window
      domain="stocks"
      eyebrow="Stock"
      title="Articles"
      subtitle="Création et modification des fiches articles du catalogue."
      icon={Package}
      actions={
        <>
          <details className="io-menu">
            <summary className="btn btn-secondary btn-sm"><Download size={14} /> Exporter</summary>
            <div>
              {([["csv", "CSV (Excel, LibreOffice)"], ["excel", "Excel (.xlsx)"], ["sage", "Sage Saari / Sage 100 (.txt)"]] as const).map(([f, l]) => (
                <a key={f} href={`/api/exports/articles?format=${f}`} download>{l}</a>
              ))}
            </div>
          </details>
          {editing && props.canCreate && <button className="btn btn-primary btn-sm" onClick={startNew}><Plus size={14} /> Nouvel article</button>}
        </>
      }
    >
      <Flash notice={notice} error={error} />

      <div className={props.canCreate ? "win-split" : undefined}>
        {editing && props.canCreate && <div aria-hidden />}
        {showForm && editForm}

        <section className="card">
          <header className="card-head">
            <div>
              <h2>Catalogue</h2>
              <p>{props.items.length} article(s){props.canEdit ? " — cliquer sur une ligne pour la modifier" : ""}.</p>
            </div>
            <input
              aria-label="Rechercher un article"
              style={{ ...fieldInput, width: 200, padding: "7px 10px", fontSize: 12 }}
              placeholder="Rechercher…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr><th>SKU</th><th>Désignation</th><th className="num">PV HT</th><th className="num">TVA</th><th className="num">Stock</th>{props.canEdit && <th />}</tr>
              </thead>
              <tbody>
                {filtered.slice(0, LIST_LIMIT).map((i) => (
                  <tr
                    key={i.id}
                    className={`${props.canEdit ? "is-clickable" : ""} ${editing?.id === i.id ? "is-selected" : ""}`}
                    onClick={() => startEdit(i)}
                  >
                    <td className="cell-muted num">{i.sku}</td>
                    <td className="cell-strong">
                      {i.rawName}
                      {i.categoryName && <div className="cell-muted" style={{ fontSize: 11 }}>{i.categoryName}</div>}
                    </td>
                    <td className="num">{amount(i.salePrice)}</td>
                    <td className="num cell-muted">{rateLabel(i.taxRateId)}</td>
                    <td className="num">{i.type === "SERVICE" ? "—" : amount(props.stock[i.id] ?? 0)}</td>
                    {props.canEdit && <td style={{ textAlign: "right" }}><DeleteButton kind="item" id={i.id} name={i.rawName} /></td>}
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun article.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {filtered.length > LIST_LIMIT && (
            <div className="tbl-foot"><span>{LIST_LIMIT} premiers sur {filtered.length} — affinez la recherche.</span></div>
          )}
        </section>
      </div>
    </Window>
  );
}
