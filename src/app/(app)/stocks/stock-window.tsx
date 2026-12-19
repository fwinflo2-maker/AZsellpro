"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Tags, Boxes, ChevronLeft, ChevronRight, Pencil, Plus, SlidersHorizontal } from "lucide-react";
import { Window, Stat, StatRow, fieldInput } from "@/components/window";
import { amount, dateFr, fcfa } from "@/lib/format";
import type { AgencyCol, ItemOption, Movement } from "./types";

const PAGE_SIZE = 15;

function statusOf(total: number, minStock: number): [string, string] {
  if (total <= 0) return ["Rupture", "red"];
  if (total <= minStock) return ["Sous le seuil", "amber"];
  return ["Disponible", "green"];
}

export function StockWindow(props: {
  items: ItemOption[];
  levels: { itemId: string; agencyId: string; quantity: number }[];
  agencies: AgencyCol[];
  canEdit: boolean;
  canCreate: boolean;
  canSeeCost: boolean;
  activeTransfers: number;
  movements: Movement[];
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortKey, setSortKey] = useState("name");
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [page, setPage] = useState(0);

  const rows = useMemo(() => {
    const qty = new Map<string, Record<string, number>>();
    for (const l of props.levels) {
      const r = qty.get(l.itemId) ?? {};
      r[l.agencyId] = (r[l.agencyId] ?? 0) + l.quantity;
      qty.set(l.itemId, r);
    }
    return props.items.map((i) => {
      const q = qty.get(i.id) ?? {};
      const total = Object.values(q).reduce((s, v) => s + v, 0);
      return { item: i, qty: q, total };
    });
  }, [props.items, props.levels]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows;
    if (q) list = list.filter((r) => r.item.rawName.toLowerCase().includes(q) || r.item.sku.toLowerCase().includes(q));
    if (statusFilter !== "ALL") list = list.filter((r) => statusOf(r.total, r.item.minStock)[0] === statusFilter);
    const val = (r: (typeof rows)[number]): string | number =>
      sortKey === "sku" ? r.item.sku
        : sortKey === "total" ? r.total
          : sortKey.startsWith("ag:") ? (r.qty[sortKey.slice(3)] ?? 0)
            : r.item.rawName.toLowerCase();
    return [...list].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      return va < vb ? -sortDir : va > vb ? sortDir : 0;
    });
  }, [rows, search, statusFilter, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const stockValue = rows.reduce((s, r) => s + r.total * r.item.purchasePrice, 0);
  const alerts = rows.filter((r) => statusOf(r.total, r.item.minStock)[0] !== "Disponible").length;
  const ruptures = rows.filter((r) => r.total <= 0).length;

  const byAgency = props.agencies.map((a) => {
    const q = rows.reduce((s, r) => s + (r.qty[a.id] ?? 0), 0);
    const v = rows.reduce((s, r) => s + (r.qty[a.id] ?? 0) * r.item.purchasePrice, 0);
    return { ...a, q, v };
  });
  const maxQ = Math.max(1, ...byAgency.map((a) => a.q));

  function toggleSort(key: string) {
    if (sortKey === key) setSortDir((d) => (d === 1 ? -1 : 1));
    else { setSortKey(key); setSortDir(1); }
    setPage(0);
  }
  const mark = (key: string) => (sortKey === key ? (sortDir === 1 ? " ▲" : " ▼") : "");
  const sortBtn = (key: string, label: string) => (
    <button className="btn btn-ghost btn-sm" style={{ padding: 0, minHeight: 0 }} onClick={() => toggleSort(key)}>{label}{mark(key)}</button>
  );

  return (
    <Window domain="stocks" eyebrow="Stock" title="Stock" subtitle="Quantités disponibles par agence, alertes de seuil et derniers mouvements." icon={Boxes}
      actions={(props.canEdit || props.canCreate) ? (
        <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {props.canCreate && <Link className="btn btn-secondary btn-sm" href="/articles"><Plus size={14} /> Nouvel article</Link>}
          {props.canEdit && <Link className="btn btn-primary btn-sm" href="/ajustements"><SlidersHorizontal size={14} /> Modifier le stock</Link>}
        </span>
      ) : undefined}>
      <StatRow>
        <Stat label="Valeur du stock" value={props.canSeeCost ? fcfa(Math.round(stockValue)) : "—"} hint={props.canSeeCost ? "au coût d'achat" : "accès restreint"} />
        <Stat label="Articles sous le seuil" value={alerts} hint={`dont ${ruptures} en rupture`} tone={alerts ? "amber" : "green"} />
        <Stat label="Références suivies" value={rows.length} hint="produits stockés actifs" />
        <Stat label="Transferts en cours" value={props.activeTransfers} hint="voir la fenêtre Transferts" tone="accent" />
      </StatRow>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 18 }}>
        <section className="card" style={{ flex: "999 1 560px", minWidth: 0 }}>
          <header className="card-head">
            <div>
              <h2>Niveaux de stock</h2>
              <p>{props.canEdit ? "Cliquer sur un article pour modifier son stock ; cliquer sur un en-tête pour trier." : "Cliquer sur un en-tête pour trier."}</p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <select aria-label="Filtrer par statut" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
                style={{ ...fieldInput, width: "auto", padding: "6px 10px", fontSize: 12 }}>
                <option value="ALL">Tous les statuts</option>
                <option value="Disponible">Disponible</option>
                <option value="Sous le seuil">Sous le seuil</option>
                <option value="Rupture">Rupture</option>
              </select>
              <input aria-label="Rechercher" style={{ ...fieldInput, width: 190, padding: "7px 10px", fontSize: 12 }} placeholder="SKU / article…"
                value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            </div>
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  {props.canEdit && <th style={{ width: 1 }}>Actions</th>}
                  <th>{sortBtn("sku", "SKU")}</th>
                  <th>{sortBtn("name", "Article")}</th>
                  {props.agencies.map((a) => <th key={a.id} className="num" title={a.name}>{sortBtn(`ag:${a.id}`, a.code)}</th>)}
                  <th className="num">{sortBtn("total", "Total")}</th>
                  <th className="num">Seuil</th>
                  {props.canSeeCost && <th className="num">Valeur</th>}
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r) => {
                  const [st, pill] = statusOf(r.total, r.item.minStock);
                  return (
                    <tr key={r.item.id} className={props.canEdit ? "is-clickable" : undefined}
                      title={props.canEdit ? `Modifier le stock de ${r.item.rawName}` : undefined}
                      onClick={props.canEdit ? (e) => { if (!(e.target as HTMLElement).closest("a,button")) router.push(`/ajustements?article=${r.item.id}`); } : undefined}>
                      {props.canEdit && (
                        <td style={{ whiteSpace: "nowrap" }}>
                          <span style={{ display: "inline-flex", gap: 4 }}>
                          <Link className="icon-btn" href={`/ajustements?article=${r.item.id}`} title={`Modifier le stock de ${r.item.rawName}`} aria-label={`Modifier le stock de ${r.item.rawName}`}>
                            <SlidersHorizontal size={13} />
                          </Link>
                          <Link className="icon-btn" href={`/prix?article=${r.item.id}`} title={`Modifier les prix de ${r.item.rawName}`} aria-label={`Modifier les prix de ${r.item.rawName}`}>
                            <Tags size={13} />
                          </Link>
                          <Link className="icon-btn" href={`/articles?id=${r.item.id}`} title={`Modifier la fiche ${r.item.rawName}`} aria-label={`Modifier la fiche ${r.item.rawName}`}>
                            <Pencil size={13} />
                          </Link>
                          </span>
                        </td>
                      )}
                      <td className="cell-muted num">{r.item.sku}</td>
                      <td className="cell-strong">{r.item.rawName}</td>
                      {props.agencies.map((a) => {
                        const q = r.qty[a.id] ?? 0;
                        return <td key={a.id} className="num" style={{ color: q <= 0 ? "var(--faint)" : undefined }}>{q > 0 ? amount(q) : "—"}</td>;
                      })}
                      <td className="num cell-strong">{amount(r.total)}</td>
                      <td className="num cell-muted">{amount(r.item.minStock)}</td>
                      {props.canSeeCost && <td className="num">{amount(Math.round(r.total * r.item.purchasePrice))}</td>}
                      <td><span className={`pill ${pill}`}><i />{st}</span></td>
                    </tr>
                  );
                })}
                {pageRows.length === 0 && (
                  <tr><td colSpan={5 + props.agencies.length + (props.canSeeCost ? 1 : 0) + (props.canEdit ? 1 : 0)} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                    {props.items.length === 0
                      ? <>Aucun article en stock.{props.canCreate && <> <Link href="/articles">Créer un article</Link>.</>}</>
                      : "Aucun article — ajustez la recherche ou le filtre."}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="tbl-foot">
            <span>{filtered.length} référence(s) · page {safePage + 1}/{pageCount}</span>
            <span style={{ display: "flex", gap: 6 }}>
              <button className="btn btn-secondary btn-sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}><ChevronLeft size={13} /> Préc.</button>
              <button className="btn btn-secondary btn-sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>Suiv. <ChevronRight size={13} /></button>
            </span>
          </div>
        </section>

        <section className="card" style={{ flex: "1 1 260px", minWidth: 0 }}>
          <header className="card-head"><div><h2>Stock par agence</h2><p>Quantités{props.canSeeCost ? " et valeur" : ""}.</p></div></header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {byAgency.map((a) => (
              <div key={a.id}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                  <b>{a.code} — {a.name}</b>
                  <span className="num cell-muted">{amount(a.q)} u.{props.canSeeCost ? ` · ${fcfa(Math.round(a.v))}` : ""}</span>
                </div>
                <div className="meter"><i style={{ width: `${(a.q / maxQ) * 100}%` }} /></div>
              </div>
            ))}
            {byAgency.length === 0 && <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>Aucune agence dans le périmètre.</p>}
          </div>
        </section>
      </div>

      <section className="card">
        <header className="card-head"><div><h2>Derniers mouvements</h2><p>Entrées, sorties, ajustements et transferts.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Article</th><th>Agence</th><th>Type</th><th className="num">Quantité</th><th>Référence</th><th>Client / fournisseur</th></tr></thead>
            <tbody>
              {props.movements.map((m) => (
                <tr key={m.id}>
                  <td className="cell-muted">{dateFr(m.date)}</td>
                  <td className="cell-strong">{m.item} <span className="cell-muted num">{m.sku}</span></td>
                  <td className="cell-muted">{m.agencyCode}</td>
                  <td><span className={`pill ${m.direction === "IN" ? "green" : m.reason === "adjustment" ? "amber" : "blue"}`}><i />{m.direction === "IN" ? "Entrée" : "Sortie"} · {m.reasonLabel}</span></td>
                  <td className="num cell-strong">{amount(m.quantity)}</td>
                  <td className="cell-muted">{m.reference ?? "—"}</td>
                  <td>{m.party ?? "—"}</td>
                </tr>
              ))}
              {props.movements.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement enregistré.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
