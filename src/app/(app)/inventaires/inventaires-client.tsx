"use client";

import { askConfirm } from "@/lib/dialogs";
import { EntryHint } from "@/components/entry-hint";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft, Check, CheckCircle2, ClipboardList, FileUp, Plus, Printer, RotateCcw, Save, ScanLine, XCircle,
} from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, fcfa } from "@/lib/format";
import {
  addInventoryLineAction, cancelInventoryAction, createInventoryAction, importCountsAction,
  saveCountsAction, validateInventoryAction,
} from "./actions";

interface InvRow {
  id: string; reference: string; status: string; statusLabel: string;
  agency: string; note: string | null; lines: number; createdAt: string; validatedAt: string | null;
}
interface InvLine {
  id: string; sku: string; name: string; barcode: string | null; category: string; cost: number;
  theoretical: number; counted: number; isCounted: boolean;
}
interface Detail {
  id: string; reference: string; status: string; statusLabel: string; agency: string;
  note: string | null; createdAt: string; validatedAt: string | null; lines: InvLine[];
}
interface Option { id: string; label: string }
interface Agency { id: string; code: string; name: string }

const STATUS_TONE: Record<string, string> = { DRAFT: "amber", COUNTED: "blue", VALIDATED: "green", CANCELLED: "gray" };
type Filter = "all" | "todo" | "done" | "gaps";

export function InventairesClient(props: {
  companyName: string;
  inventories: InvRow[];
  detail: Detail | null;
  addable: (Option & { barcode: string | null })[];
  categories: Option[];
  agencies: Agency[];
  defaultAgencyId: string;
  showCost: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canValidate: boolean;
  canCancel: boolean;
}) {
  return props.detail ? <InventoryDetail {...props} detail={props.detail} /> : <InventoryList {...props} />;
}

// ─── Liste + création ───────────────────────────────────────────────────────

function InventoryList(props: Parameters<typeof InventairesClient>[0]) {
  const router = useRouter();
  const [agencyId, setAgencyId] = useState(props.defaultAgencyId);
  const [categoryId, setCategoryId] = useState("");
  const [includeZero, setIncludeZero] = useState(true);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const running = props.inventories.filter((i) => i.status === "DRAFT" || i.status === "COUNTED");

  function create() {
    setError(null);
    startTransition(async () => {
      const res = await createInventoryAction({ agencyId: agencyId || null, note, categoryId: categoryId || null, includeZero });
      if (res.ok && res.id) router.push(`/inventaires?id=${res.id}`);
      else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <Window domain="stocks" eyebrow="Stock" title="Inventaires physiques" icon={ClipboardList}
      subtitle="Comptez les quantités réelles en rayon : les écarts corrigent le stock à la validation.">
      <Flash error={error} />
      {running.length > 0 && (
        <p className="win-notice">
          Inventaire en cours : {running.map((r, i) => (
            <span key={r.id}>{i > 0 && ", "}<Link href={`/inventaires?id=${r.id}`} style={{ fontWeight: 600 }}>{r.reference} ({r.agency})</Link></span>
          ))} — cliquez pour reprendre le comptage.
        </p>
      )}
      <div className={props.canCreate ? "win-split" : undefined}>
        {props.canCreate && (
          <div className="card win-form">
            <header className="card-head"><div><h2>Nouvel inventaire</h2><p>Le stock théorique est figé au moment de la création.</p></div></header>
            <div className="card-body">
              <div className="form-grid-2">
                {props.agencies.length > 1 && (
                  <label className="field"><span>Agence / dépôt</span>
                    <select style={fieldInput} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                      {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                    </select>
                  </label>
                )}
                <label className="field"><span>Périmètre</span>
                  <select style={fieldInput} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                    <option value="">Tout le stock (inventaire complet)</option>
                    {props.categories.map((c) => <option key={c.id} value={c.id}>Catégorie : {c.label}</option>)}
                  </select>
                </label>
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Libellé / note</span>
                  <input style={fieldInput} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Inventaire annuel au 31/12, comptage tournant rayon boissons…" />
                </label>
                <label className="field-check" style={{ gridColumn: "1 / -1", display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" checked={includeZero} onChange={(e) => setIncludeZero(e.target.checked)} />
                  Inclure les articles à stock nul (permet de retrouver de la marchandise non enregistrée)
                </label>
              </div>
              <ol className="inv-steps">
                <li><b>Créer</b> l&apos;inventaire puis <b>imprimer la fiche de comptage</b> pour les équipes.</li>
                <li><b>Saisir</b> les quantités comptées : au clavier, à la douchette (code-barres) ou en important un fichier CSV / Excel.</li>
                <li><b>Contrôler</b> les écarts (filtre « Écarts ») et recompter si besoin.</li>
                <li><b>Valider</b> : le stock est corrigé et un PV d&apos;inventaire est imprimable.</li>
              </ol>
            </div>
            <footer className="win-form-foot">
              <button className="btn btn-primary" onClick={create} disabled={pending || !agencyId}>
                {pending ? <><Spinner size={13} /> Création…</> : <><Plus size={14} /> Créer l&apos;inventaire</>}
              </button>
            </footer>
          </div>
        )}

        <section className="card">
          <header className="card-head"><div><h2>Historique</h2><p>{props.inventories.length} inventaire(s) — cliquer pour ouvrir.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Agence</th><th>Statut</th><th className="num">Articles</th><th>Date</th></tr></thead>
              <tbody>
                {props.inventories.map((i) => (
                  <tr key={i.id} className="is-clickable" onClick={() => router.push(`/inventaires?id=${i.id}`)}>
                    <td><div className="cell-strong mono">{i.reference}</div>{i.note && <div className="cell-muted" style={{ fontSize: 11 }}>{i.note}</div>}</td>
                    <td className="cell-muted">{i.agency}</td>
                    <td><span className={`pill ${STATUS_TONE[i.status] ?? "gray"}`}><i />{i.statusLabel}</span></td>
                    <td className="num">{i.lines}</td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{i.validatedAt ? `validé le ${i.validatedAt}` : i.createdAt}</td>
                  </tr>
                ))}
                {props.inventories.length === 0 && (
                  <tr><td colSpan={5} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun inventaire — créez le premier pour lancer un comptage.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}

// ─── Comptage d'un inventaire ───────────────────────────────────────────────

function InventoryDetail(props: Parameters<typeof InventairesClient>[0] & { detail: Detail }) {
  const router = useRouter();
  const d = props.detail;
  const open = d.status === "DRAFT" || d.status === "COUNTED";
  const editable = open && props.canEdit;

  const [edits, setEdits] = useState<Record<string, string>>({});
  const [uncount, setUncount] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>(open ? "all" : "gaps");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [scanPlusOne, setScanPlusOne] = useState(false);
  const [blind, setBlind] = useState(false);
  const [addId, setAddId] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [uncountedMode, setUncountedMode] = useState<"keep" | "zero">("keep");
  const [printMode, setPrintMode] = useState<"fiche" | "pv">("fiche");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const fileRef = useRef<HTMLInputElement>(null);

  const dirty = Object.keys(edits).length > 0 || uncount.size > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Quantité retenue pour une ligne (null = pas encore comptée). */
  const valueOf = (l: InvLine): number | null => {
    if (edits[l.id] !== undefined && edits[l.id].trim() !== "") return Number(edits[l.id].replace(",", "."));
    if (uncount.has(l.id)) return null;
    return l.isCounted || !open ? l.counted : null;
  };

  const rows = useMemo(() => d.lines.map((l) => {
    const v = valueOf(l);
    const diff = v == null ? 0 : v - l.theoretical;
    return { ...l, value: v, diff };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [d.lines, edits, uncount, open]);

  const stats = useMemo(() => {
    let counted = 0, gaps = 0, plus = 0, minus = 0, valueCounted = 0, valueTheo = 0;
    for (const r of rows) {
      if (r.value != null) counted++;
      if (Math.abs(r.diff) >= 0.0005) {
        gaps++;
        if (r.diff > 0) plus += r.diff * r.cost; else minus += -r.diff * r.cost;
      }
      valueTheo += r.theoretical * r.cost;
      valueCounted += (r.value ?? r.theoretical) * r.cost;
    }
    return { counted, gaps, plus, minus, valueCounted, valueTheo };
  }, [rows]);

  const categories = useMemo(() => [...new Set(d.lines.map((l) => l.category))], [d.lines]);
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) =>
    (!category || r.category === category)
    && (filter === "all" || (filter === "todo" ? r.value == null : filter === "done" ? r.value != null : Math.abs(r.diff) >= 0.0005))
    && (!q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q) || (r.barcode ?? "").toLowerCase().includes(q)));

  function setQty(id: string, v: string) {
    setEdits((e) => ({ ...e, [id]: v }));
    setUncount((s) => { if (!s.has(id)) return s; const n = new Set(s); n.delete(id); return n; });
  }

  function resetLine(l: InvLine) {
    setEdits((e) => { const n = { ...e }; delete n[l.id]; return n; });
    if (l.isCounted) setUncount((s) => new Set(s).add(l.id));
  }

  /** Douchette / recherche : Entrée sur un code exact → ligne ciblée. */
  function onScan(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const code = search.trim().toLowerCase();
    if (!code) return;
    const hit = d.lines.find((l) => (l.barcode ?? "").toLowerCase() === code || l.sku.toLowerCase() === code);
    if (!hit) { setError(`Code « ${search.trim()} » introuvable dans cet inventaire${props.addable.some((a) => (a.barcode ?? "").toLowerCase() === code) ? " — utilisez « Ajouter un article »" : ""}.`); return; }
    setError(null);
    if (scanPlusOne && editable) {
      const current = valueOf(hit) ?? 0;
      setQty(hit.id, String(current + 1));
      setNotice(`${hit.name} : ${current + 1}`);
      setSearch("");
    } else {
      setSearch("");
      setFilter("all");
      setCategory("");
      requestAnimationFrame(() => { const el = inputs.current.get(hit.id); el?.focus(); el?.select(); });
    }
  }

  function payload() {
    const counts: { lineId: string; countedQty: number }[] = [];
    for (const [lineId, v] of Object.entries(edits)) {
      if (v.trim() === "") continue;
      const n = Number(v.replace(",", "."));
      if (!Number.isFinite(n) || n < 0) throw new Error("Une quantité saisie est invalide (nombre positif attendu).");
      counts.push({ lineId, countedQty: n });
    }
    return counts;
  }

  function run(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, ok: string, after?: () => void) {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.message ?? ok);
      after?.();
      router.refresh();
    });
  }

  function save() {
    let counts;
    try { counts = payload(); } catch (e) { return setError((e as Error).message); }
    run(() => saveCountsAction({ inventoryId: d.id, counts, uncount: [...uncount] }), "Comptage enregistré.", () => { setEdits({}); setUncount(new Set()); });
  }

  function validate() {
    let counts;
    try { counts = payload(); } catch (e) { return setError((e as Error).message); }
    run(() => validateInventoryAction({ inventoryId: d.id, counts, uncounted: uncountedMode }), "Inventaire validé.", () => { setEdits({}); setConfirming(false); });
  }

  function addLine() {
    if (!addId) return;
    run(() => addInventoryLineAction(d.id, addId), "Article ajouté à l'inventaire.", () => setAddId(""));
  }

  async function importFile(file: File) {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const format = /\.xlsx$/i.test(file.name) ? "excel" : "csv";
    run(() => importCountsAction({ inventoryId: d.id, fileName: file.name, format, data: btoa(bin) }), "Comptage importé.");
  }

  function print(mode: "fiche" | "pv") {
    setPrintMode(mode);
    requestAnimationFrame(() => window.print());
  }

  const pct = d.lines.length ? Math.round((stats.counted / d.lines.length) * 100) : 0;
  const notCounted = d.lines.length - stats.counted;

  return (
    <Window domain="stocks" eyebrow={`Inventaire · ${d.agency}`} title={d.reference} icon={ClipboardList}
      subtitle={`${d.note ? d.note + " · " : ""}créé le ${d.createdAt}${d.validatedAt ? ` · validé le ${d.validatedAt}` : ""}`}
      actions={
        <>
          <span className={`pill ${STATUS_TONE[d.status] ?? "gray"}`}><i />{d.statusLabel}</span>
          <button className="btn btn-secondary btn-sm" onClick={() => print("fiche")}><Printer size={14} /> Fiche de comptage</button>
          {d.status === "VALIDATED" && <button className="btn btn-secondary btn-sm" onClick={() => print("pv")}><Printer size={14} /> PV d&apos;inventaire</button>}
          <button className="btn btn-secondary btn-sm" onClick={async () => { if (!dirty || await askConfirm("Des quantités ne sont pas enregistrées. Quitter quand même ?")) router.push("/inventaires"); }}>
            <ArrowLeft size={14} /> Liste
          </button>
        </>
      }>
      <div className="no-print" style={{ display: "contents" }}>
        <Flash notice={notice} error={error} />

        <section className="inv-stats">
          <article className="card">
            <small>Avancement</small>
            <b className="num">{stats.counted} / {d.lines.length}</b>
            <div className="inv-bar"><i style={{ width: `${pct}%` }} /></div>
            <em>{notCounted > 0 ? `${notCounted} article(s) à compter` : "Tout est compté"}</em>
          </article>
          <article className="card">
            <small>Écarts</small>
            <b className="num" style={{ color: stats.gaps ? "var(--red)" : undefined }}>{stats.gaps}</b>
            <em>article(s) différent(s) du théorique</em>
          </article>
          {props.showCost && (
            <>
              <article className="card">
                <small>Écart en valeur (coût d&apos;achat)</small>
                <b className="num" style={{ color: stats.plus - stats.minus < 0 ? "var(--red)" : stats.plus - stats.minus > 0 ? "var(--green)" : undefined }}>
                  {stats.plus - stats.minus > 0 ? "+" : ""}{fcfa(stats.plus - stats.minus)}
                </b>
                <em>+{fcfa(stats.plus)} / −{fcfa(stats.minus)}</em>
              </article>
              <article className="card">
                <small>Valeur du stock compté</small>
                <b className="num">{fcfa(stats.valueCounted)}</b>
                <em>théorique : {fcfa(stats.valueTheo)}</em>
              </article>
            </>
          )}
        </section>

        <section className="card">
          <div className="inv-toolbar">
            <label className="inv-scan">
              <ScanLine size={15} />
              <input aria-label="Rechercher ou scanner" placeholder="Scanner un code-barres ou rechercher (nom, code)…" value={search}
                onChange={(e) => setSearch(e.target.value)} onKeyDown={onScan} autoFocus={open} />
            </label>
            {editable && (
              <label className="inv-check"><input type="checkbox" checked={scanPlusOne} onChange={(e) => setScanPlusOne(e.target.checked)} /> +1 à chaque scan</label>
            )}
            <div className="seg">
              {([["all", "Tous"], ["todo", `À compter (${notCounted})`], ["done", "Comptés"], ["gaps", `Écarts (${stats.gaps})`]] as const).map(([k, l]) => (
                <button key={k} type="button" className={filter === k ? "is-on" : ""} onClick={() => setFilter(k)}>{l}</button>
              ))}
            </div>
            {categories.length > 1 && (
              <select aria-label="Catégorie" style={{ ...fieldInput, width: "auto" }} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Toutes les catégories</option>
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
            {open && <label className="inv-check" title="Masque le stock théorique pour ne pas influencer le compteur"><input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} /> Comptage à l&apos;aveugle</label>}
          </div>

          <div className="table-wrap">
            <table className="tbl inv-table">
              <thead>
                <tr>
                  <th>Code</th><th>Article</th>
                  {!blind && <th className="num">Théorique</th>}
                  <th className="num">Compté</th>
                  {!blind && <th className="num">Écart</th>}
                  {!blind && props.showCost && <th className="num">Écart FCFA</th>}
                  {editable && <th />}
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => {
                  const head = !category && (i === 0 || shown[i - 1].category !== r.category);
                  const gap = Math.abs(r.diff) >= 0.0005;
                  return [
                    head && <tr key={`c-${r.category}`} className="inv-cat"><td colSpan={7}>{r.category}</td></tr>,
                    <tr key={r.id} className={r.value == null ? "inv-todo" : ""}>
                      <td className="cell-muted mono" style={{ fontSize: 11.5 }}>{r.sku}{r.barcode && <div style={{ fontSize: 10.5 }}>{r.barcode}</div>}</td>
                      <td className="cell-strong" style={{ fontSize: 12.5 }}>{r.name}</td>
                      {!blind && <td className="num">{amount(r.theoretical)}</td>}
                      <td className="num">
                        {editable ? (
                          <input ref={(el) => { if (el) inputs.current.set(r.id, el); else inputs.current.delete(r.id); }}
                            className="inv-qty" inputMode="decimal" placeholder="—"
                            value={edits[r.id] ?? (r.value != null ? String(r.value) : "")}
                            onChange={(e) => setQty(r.id, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                              e.preventDefault();
                              const i = shown.findIndex((x) => x.id === r.id);
                              const next = shown[i + (e.key === "ArrowUp" ? -1 : 1)];
                              if (next) { const el = inputs.current.get(next.id); el?.focus(); el?.select(); }
                            }} />
                        ) : r.value != null ? amount(r.value) : "—"}
                      </td>
                      {!blind && (
                        <td className="num cell-strong" style={{ color: !gap ? "var(--muted)" : r.diff > 0 ? "var(--green)" : "var(--red)" }}>
                          {r.value == null ? "" : `${r.diff > 0 ? "+" : ""}${amount(r.diff)}`}
                        </td>
                      )}
                      {!blind && props.showCost && (
                        <td className="num" style={{ color: !gap ? "var(--muted)" : r.diff > 0 ? "var(--green)" : "var(--red)", fontSize: 12 }}>
                          {gap ? amount(r.diff * r.cost) : ""}
                        </td>
                      )}
                      {editable && (
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          {r.value == null && (
                            <button type="button" className="icon-btn" title="Quantité conforme au théorique" aria-label="Conforme" onClick={() => setQty(r.id, String(r.theoretical))}><Check size={14} /></button>
                          )}
                          {r.value != null && (
                            <button type="button" className="icon-btn" title="Remettre « à compter »" aria-label="Remettre à compter" onClick={() => resetLine(r)}><RotateCcw size={13} /></button>
                          )}
                        </td>
                      )}
                    </tr>,
                  ];
                })}
                {shown.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun article pour ce filtre.</td></tr>}
              </tbody>
            </table>
          </div>

          {open && (
            <footer className="inv-foot">
              {editable && (
                <div className="inv-foot-tools">
                  <input list="inv-addable" aria-label="Ajouter un article" style={{ ...fieldInput, width: 260 }} placeholder="Ajouter un article absent de la liste…"
                    onChange={(e) => setAddId(props.addable.find((a) => a.label === e.target.value)?.id ?? "")} />
                  <datalist id="inv-addable">{props.addable.map((a) => <option key={a.id} value={a.label} />)}</datalist>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={!addId || pending} onClick={addLine}><Plus size={14} /> Ajouter</button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => fileRef.current?.click()} title="Colonnes : code (ou code_barre) ; quantite">
                    <FileUp size={14} /> Importer un comptage
                  </button>
                  <input ref={fileRef} type="file" accept=".csv,.txt,.xlsx" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importFile(f); }} />
                </div>
              )}
              <div className="inv-foot-main">
                {dirty && <span className="cell-muted" style={{ fontSize: 12 }}>Modifications non enregistrées</span>}
                {props.canCancel && (
                  <button type="button" className="btn btn-secondary btn-sm" disabled={pending}
                    onClick={async () => { if (await askConfirm(`Annuler l'inventaire ${d.reference} ? Le stock ne sera pas modifié.`)) run(() => cancelInventoryAction(d.id), "Inventaire annulé."); }}>
                    <XCircle size={14} /> Annuler l&apos;inventaire
                  </button>
                )}
                {editable && (
                  <button type="button" className="btn btn-secondary" disabled={pending || !dirty} onClick={save}>
                    {pending ? <Spinner size={13} /> : <Save size={14} />} Enregistrer le comptage
                  </button>
                )}
                {props.canValidate && (
                  <button type="button" className="btn btn-primary" disabled={pending} onClick={() => setConfirming(true)}>
                    <CheckCircle2 size={14} /> Valider l&apos;inventaire…
                  </button>
                )}
              </div>
            </footer>
          )}
        </section>

        {confirming && open && (
          <section className="card inv-confirm">
            <header className="card-head"><div><h2>Valider {d.reference} et corriger le stock</h2><p>Opération définitive : le stock de {d.agency} sera ajusté.</p></div></header>
            <div className="card-body">
              <ul>
                <li><b>{stats.counted}</b> article(s) compté(s) sur {d.lines.length}, <b>{stats.gaps}</b> écart(s){props.showCost ? <> pour <b>{fcfa(stats.plus - stats.minus)}</b></> : null}.</li>
                {dirty && <li>La saisie en cours sera enregistrée automatiquement.</li>}
              </ul>
              {notCounted > 0 && (
                <fieldset className="inv-uncounted">
                  <legend>{notCounted} article(s) non compté(s) :</legend>
                  <label><input type="radio" checked={uncountedMode === "keep"} onChange={() => setUncountedMode("keep")} /> Conserver leur stock théorique (aucun écart) — inventaire partiel</label>
                  <label><input type="radio" checked={uncountedMode === "zero"} onChange={() => setUncountedMode("zero")} /> Les mettre à 0 (non trouvés en rayon)</label>
                </fieldset>
              )}
            </div>
<EntryHint debit="311 Marchandises (excédent) ou 6031 (manquant)" credit="6031 Variation de stock (excédent) ou 311 (manquant)" />
            <footer className="win-form-foot">
              <button type="button" className="btn btn-secondary" onClick={() => setConfirming(false)}>Revenir au comptage</button>
              <button type="button" className="btn btn-primary" disabled={pending} onClick={validate}>
                {pending ? <><Spinner size={13} /> Validation…</> : <><CheckCircle2 size={14} /> Confirmer la validation</>}
              </button>
            </footer>
          </section>
        )}
      </div>

      {/* ── Impression : fiche de comptage vierge ou PV d'inventaire ── */}
      <div className="print-only inv-print">
        <h1>{printMode === "fiche" ? "Fiche de comptage" : "Procès-verbal d'inventaire"} — {d.reference}</h1>
        <p>{props.companyName} · {d.agency} · créé le {d.createdAt}{d.validatedAt ? ` · validé le ${d.validatedAt}` : ""}{d.note ? ` · ${d.note}` : ""}</p>
        <table>
          <thead>
            <tr>
              <th>Code</th><th>Article</th><th>Code-barres</th>
              {printMode === "pv" && <th>Théorique</th>}
              <th>{printMode === "fiche" ? "Quantité comptée" : "Compté"}</th>
              {printMode === "pv" && <th>Écart</th>}
              {printMode === "pv" && props.showCost && <th>Écart FCFA</th>}
            </tr>
          </thead>
          <tbody>
            {rows.filter((r) => !category || r.category === category).map((r, i, arr) => [
              (i === 0 || arr[i - 1].category !== r.category) && <tr key={`p-${r.category}`} className="inv-cat"><td colSpan={7}>{r.category}</td></tr>,
              <tr key={`p-${r.id}`}>
                <td>{r.sku}</td><td>{r.name}</td><td>{r.barcode ?? ""}</td>
                {printMode === "pv" && <td className="num">{amount(r.theoretical)}</td>}
                <td className="num">{printMode === "fiche" ? "" : amount(r.value ?? r.counted)}</td>
                {printMode === "pv" && <td className="num">{Math.abs(r.diff) >= 0.0005 ? `${r.diff > 0 ? "+" : ""}${amount(r.diff)}` : ""}</td>}
                {printMode === "pv" && props.showCost && <td className="num">{Math.abs(r.diff) >= 0.0005 ? amount(r.diff * r.cost) : ""}</td>}
              </tr>,
            ])}
          </tbody>
        </table>
        {printMode === "pv" && (
          <p><b>{stats.gaps}</b> écart(s){props.showCost ? ` — valeur nette ${fcfa(stats.plus - stats.minus)} (excédents ${fcfa(stats.plus)}, manquants ${fcfa(stats.minus)}) — stock compté ${fcfa(stats.valueCounted)}` : ""}.</p>
        )}
        <div className="inv-sign"><div>Compté par :</div><div>Contrôlé par :</div><div>Visa responsable :</div></div>
      </div>
    </Window>
  );
}
