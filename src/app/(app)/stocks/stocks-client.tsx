"use client";

import { useMemo, useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Package,
  PackageCheck,
  Pencil,
  Plus,
  Send,
  SlidersHorizontal,
  Trash2,
  Truck,
  X,
  XCircle,
} from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { Spinner } from "@/components/spinner";
import { amount, dateFr, fcfa } from "@/lib/format";
import {
  createTransferAction,
  validateTransferAction,
  shipTransferAction,
  receiveTransferAction,
  cancelTransferAction,
  adjustStockAction,
  upsertItemAction,
} from "./actions";

interface Level {
  id: string;
  itemId: string;
  agencyId: string;
  item: string;
  sku: string;
  agency: string;
  agencyCode: string;
  quantity: number;
  minStock: number;
  salePrice: number;
  purchasePrice: number;
}

interface TransferLine {
  id: string;
  itemId: string;
  item: string;
  quantity: number;
  received: number;
}

interface Transfer {
  id: string;
  reference: string;
  status: string;
  statusLabel: string;
  source: string;
  sourceCode: string;
  target: string;
  targetCode: string;
  sourceId: string;
  targetId: string;
  note: string | null;
  requestedBy: string | null;
  lines: TransferLine[];
}

interface Movement {
  id: string;
  date: string;
  item: string;
  sku: string;
  agencyCode: string;
  direction: string;
  quantity: number;
  reason: string;
  reasonLabel: string;
  reference: string | null;
}

interface AgencyCol {
  id: string;
  name: string;
  code: string;
}

interface ItemOption {
  id: string;
  name: string;
  rawName: string;
  sku: string;
  barcode: string | null;
  categoryName: string;
  type: "PRODUCT" | "SERVICE";
  purchasePrice: number;
  salePrice: number;
  minStock: number;
}

const TRANSFER_PILL: Record<string, string> = {
  DRAFT: "gray",
  REQUESTED: "amber",
  VALIDATED: "violet",
  SHIPPED: "blue",
  RECEIVED: "green",
  CANCELLED: "red",
};

const STEPS = ["Demandé", "Validé", "Expédié", "Réception à confirmer"] as const;
const STEP_INDEX: Record<string, number> = {
  DRAFT: -1,
  REQUESTED: 0,
  VALIDATED: 1,
  SHIPPED: 2,
  RECEIVED: 3,
};

const PAGE_SIZE = 12;

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid var(--line)",
  background: "var(--surface)",
  font: "inherit",
  fontSize: 13,
  color: "var(--ink)",
};

function statusOf(total: number, minStock: number): [string, string] {
  if (total <= 0) return ["Rupture", "red"];
  if (total <= minStock) return ["Sous le seuil", "amber"];
  return ["Disponible", "green"];
}

export function StocksClient(props: {
  levels: Level[];
  transfers: Transfer[];
  items: ItemOption[];
  agencies: AgencyCol[];
  stockAgencies: AgencyCol[];
  sourceAgencies: AgencyCol[];
  defaultAgencyId: string;
  canChooseAgency: boolean;
  canCreate: boolean;
  canValidate: boolean;
  canEdit: boolean;
  canCancel: boolean;
  /** Droit spécial VOIR_PRIX_ACHAT / VOIR_MARGES — sinon prix d'achat et valorisation masqués. */
  canSeeCost: boolean;
  myAgencyIds: string[];
  movements: Movement[];
  nextInventory: {
    reference: string;
    agencyCode: string;
    statusLabel: string;
    createdAt: string;
  } | null;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortKey, setSortKey] = useState<string>("name");
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [page, setPage] = useState(0);
  const [showTransfer, setShowTransfer] = useState(false);
  const [showAdjust, setShowAdjust] = useState(false);
  const [editItem, setEditItem] = useState<ItemOption | "NEW" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // ─── Pivot articles × agences ──────────────────────────────────────────
  const itemById = useMemo(() => new Map(props.items.map((i) => [i.id, i])), [props.items]);

  const rows = useMemo(() => {
    const map = new Map<
      string,
      {
        itemId: string;
        sku: string;
        name: string;
        minStock: number;
        purchasePrice: number;
        qty: Record<string, number>;
        total: number;
      }
    >();
    for (const it of props.items) {
      map.set(it.id, {
        itemId: it.id,
        sku: it.sku,
        name: it.rawName,
        minStock: it.minStock,
        purchasePrice: it.purchasePrice,
        qty: {},
        total: 0,
      });
    }
    for (const l of props.levels) {
      let r = map.get(l.itemId);
      if (!r) {
        r = {
          itemId: l.itemId,
          sku: l.sku,
          name: l.item,
          minStock: l.minStock,
          purchasePrice: l.purchasePrice,
          qty: {},
          total: 0,
        };
        map.set(l.itemId, r);
      }
      r.qty[l.agencyId] = (r.qty[l.agencyId] ?? 0) + l.quantity;
      r.total += l.quantity;
    }
    return [...map.values()];
  }, [props.levels, props.items]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows;
    if (q) {
      list = list.filter(
        (r) => r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q),
      );
    }
    if (statusFilter !== "ALL") {
      list = list.filter((r) => statusOf(r.total, r.minStock)[0] === statusFilter);
    }
    const dir = sortDir;
    list = [...list].sort((a, b) => {
      let va: string | number;
      let vb: string | number;
      if (sortKey === "name") {
        va = a.name.toLowerCase();
        vb = b.name.toLowerCase();
      } else if (sortKey === "sku") {
        va = a.sku;
        vb = b.sku;
      } else if (sortKey === "total") {
        va = a.total;
        vb = b.total;
      } else if (sortKey.startsWith("ag:")) {
        const id = sortKey.slice(3);
        va = a.qty[id] ?? 0;
        vb = b.qty[id] ?? 0;
      } else {
        va = a.name.toLowerCase();
        vb = b.name.toLowerCase();
      }
      return va < vb ? -dir : va > vb ? dir : 0;
    });
    return list;
  }, [rows, search, statusFilter, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filteredRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  // ─── KPIs ─────────────────────────────────────────────────────────────
  const stockValue = props.levels.reduce((s, l) => s + l.quantity * l.purchasePrice, 0);
  const sousSeuilItems = rows.filter((r) => {
    const [st] = statusOf(r.total, r.minStock);
    return st === "Sous le seuil" || st === "Rupture";
  }).length;
  const transfersEnCours = props.transfers.filter(
    (t) => !["RECEIVED", "CANCELLED"].includes(t.status),
  ).length;

  // ─── Stock par agence ─────────────────────────────────────────────────
  const stockByAgency = useMemo(() => {
    return props.stockAgencies.map((a) => {
      const qty = props.levels
        .filter((l) => l.agencyId === a.id)
        .reduce((s, l) => s + l.quantity, 0);
      const value = props.levels
        .filter((l) => l.agencyId === a.id)
        .reduce((s, l) => s + l.quantity * l.purchasePrice, 0);
      return { ...a, qty, value };
    });
  }, [props.stockAgencies, props.levels]);
  const maxAgencyQty = Math.max(1, ...stockByAgency.map((a) => a.qty));

  const activeTransfers = props.transfers.filter(
    (t) => !["RECEIVED", "CANCELLED"].includes(t.status),
  );

  const inMyScope = (t: Transfer) =>
    props.myAgencyIds.includes(t.sourceId) || props.myAgencyIds.includes(t.targetId);

  function run(id: string, action: (id: string) => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    setNotice(null);
    setPendingId(id);
    startTransition(async () => {
      const res = await action(id);
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else setNotice("Opération enregistrée.");
    });
  }

  function toggleSort(key: string) {
    if (sortKey === key) setSortDir((d) => (d === 1 ? -1 : 1));
    else {
      setSortKey(key);
      setSortDir(1);
    }
    setPage(0);
  }

  const sortMark = (key: string) => (sortKey === key ? (sortDir === 1 ? " ▲" : " ▼") : "");

  return (
    <ModulePage moduleKey="stocks">
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      {notice && <p style={{ margin: "0 0 12px", color: "var(--green)", fontSize: 12.5 }}>{notice}</p>}

      {/* ─── KPIs ─────────────────────────────────────────────── */}
      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", marginBottom: 4 }}>
        <article className="card" style={{ padding: 16 }}>
          <small style={{ color: "var(--muted)" }}>Valeur du stock</small>
          <b className="num" style={{ fontSize: 20, display: "block" }}>{props.canSeeCost ? fcfa(Math.round(stockValue)) : "—"}</b>
          <small style={{ color: "var(--faint)", fontSize: 10.5 }}>{props.canSeeCost ? "au coût d'achat" : "accès restreint"}</small>
        </article>
        <article className="card" style={{ padding: 16 }}>
          <small style={{ color: "var(--muted)" }}>Articles sous le seuil</small>
          <b className="num" style={{ fontSize: 20, display: "block", color: "var(--amber, #b45309)" }}>{sousSeuilItems}</b>
          <small style={{ color: "var(--faint)", fontSize: 10.5 }}>sur {rows.length} références</small>
        </article>
        <article className="card" style={{ padding: 16 }}>
          <small style={{ color: "var(--muted)" }}>Transferts en cours</small>
          <b className="num" style={{ fontSize: 20, display: "block", color: "var(--accent, #4f46e5)" }}>{transfersEnCours}</b>
          <small style={{ color: "var(--faint)", fontSize: 10.5 }}>non terminés</small>
        </article>
        <article className="card" style={{ padding: 16 }}>
          <small style={{ color: "var(--muted)" }}>Prochain inventaire</small>
          <b style={{ fontSize: 15, display: "block", fontWeight: 700 }}>
            {props.nextInventory ? props.nextInventory.reference : "Non planifié"}
          </b>
          <small style={{ color: "var(--faint)", fontSize: 10.5 }}>
            {props.nextInventory
              ? `${props.nextInventory.agencyCode ? `${props.nextInventory.agencyCode} · ` : ""}${props.nextInventory.statusLabel} — ${dateFr(props.nextInventory.createdAt)}`
              : "Aucun inventaire ouvert"}
          </small>
        </article>
      </section>

      {/* ─── Actions ──────────────────────────────────────────── */}
      <section className="card" style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <b style={{ fontSize: 13 }}>Actions stock</b>
        <Link href="/inventaires" className="btn btn-secondary btn-sm">
          <ClipboardList size={14} /> Inventaire
        </Link>
        {props.canEdit && (
          <button className="btn btn-secondary btn-sm" onClick={() => setShowAdjust(true)}>
            <SlidersHorizontal size={14} /> Ajustement
          </button>
        )}
        {props.canCreate && (
          <button className="btn btn-secondary btn-sm" onClick={() => setEditItem("NEW")}>
            <Package size={14} /> Nouvel article
          </button>
        )}
        {props.canCreate && (
          <button className="btn btn-primary btn-sm" onClick={() => setShowTransfer(true)}>
            <Plus size={14} /> Nouveau transfert
          </button>
        )}
        <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--faint)" }}>
          Niveaux par agence · valorisation au coût d&apos;achat
        </span>
      </section>

      <div
        className="grid"
        style={{ gridTemplateColumns: "minmax(0, 1fr) 320px", alignItems: "start", gap: 20 }}
      >
        {/* ─── Tableau pivot articles ────────────────────────── */}
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Articles en stock</h2>
              <p>Quantités par agence — cliquer sur un en-tête pour trier.</p>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select
                aria-label="Filtrer par statut"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(0);
                }}
                style={{ ...inputStyle, width: "auto", padding: "6px 10px", fontSize: 12 }}
              >
                <option value="ALL">Tous les statuts</option>
                <option value="Disponible">Disponible</option>
                <option value="Sous le seuil">Sous le seuil</option>
                <option value="Rupture">Rupture</option>
              </select>
              <input
                style={{ ...inputStyle, width: 200, padding: "7px 10px", fontSize: 12 }}
                placeholder="Rechercher SKU / article…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
              />
            </div>
          </header>

          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 0 }} onClick={() => toggleSort("sku")}>
                      SKU{sortMark("sku")}
                    </button>
                  </th>
                  <th>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 0 }} onClick={() => toggleSort("name")}>
                      Article{sortMark("name")}
                    </button>
                  </th>
                  {props.stockAgencies.map((a) => (
                    <th key={a.id} className="num" title={a.name}>
                      <button
                        className="btn btn-ghost btn-sm"
                        style={{ padding: 0 }}
                        onClick={() => toggleSort(`ag:${a.id}`)}
                      >
                        {a.code}{sortMark(`ag:${a.id}`)}
                      </button>
                    </th>
                  ))}
                  <th className="num">
                    <button className="btn btn-ghost btn-sm" style={{ padding: 0 }} onClick={() => toggleSort("total")}>
                      Total{sortMark("total")}
                    </button>
                  </th>
                  <th className="num">Seuil</th>
                  {props.canSeeCost && <th className="num">Valeur</th>}
                  <th>Statut</th>
                  {props.canEdit && <th />}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r) => {
                  const [st, pill] = statusOf(r.total, r.minStock);
                  const itemObj = itemById.get(r.itemId);
                  return (
                    <tr key={r.itemId}>
                      <td className="cell-muted num">{r.sku}</td>
                      <td className="cell-strong">{r.name}</td>
                      {props.stockAgencies.map((a) => {
                        const q = r.qty[a.id] ?? 0;
                        return (
                          <td key={a.id} className="num" style={{ color: q <= 0 ? "var(--faint)" : "var(--ink)" }}>
                            {q > 0 ? amount(q) : "—"}
                          </td>
                        );
                      })}
                      <td className="num cell-strong">{amount(r.total)}</td>
                      <td className="num cell-muted">{amount(r.minStock)}</td>
                      {props.canSeeCost && <td className="num">{amount(Math.round(r.total * r.purchasePrice))}</td>}
                      <td><span className={`pill ${pill}`}><i />{st}</span></td>
                      {props.canEdit && (
                        <td style={{ textAlign: "right" }}>
                          {itemObj && (
                            <button
                              className="icon-btn"
                              title={`Modifier ${r.name}`}
                              aria-label={`Modifier ${r.name}`}
                              onClick={() => setEditItem(itemObj)}
                            >
                              <Pencil size={13} />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {pageRows.length === 0 && (
                  <tr>
                    <td colSpan={5 + props.stockAgencies.length + (props.canSeeCost ? 1 : 0) + (props.canEdit ? 1 : 0)} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                      Aucun article — ajustez la recherche ou le filtre.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="tbl-foot">
            <span>
              {filteredRows.length} référence(s) · page {safePage + 1}/{pageCount}
            </span>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button className="btn btn-secondary btn-sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                <ChevronLeft size={13} /> Préc.
              </button>
              <button className="btn btn-secondary btn-sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
                Suiv. <ChevronRight size={13} />
              </button>
            </span>
          </div>
        </section>

        {/* ─── Colonne droite ─────────────────────────────────── */}
        <div style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }}>
          {/* Transferts en cours — timeline */}
          <section className="card">
            <header className="card-head">
              <div>
                <h2>Transfert en cours</h2>
                <p>{activeTransfers.length} transfert(s) en cours</p>
              </div>
              <Truck size={16} style={{ color: "var(--faint)" }} />
            </header>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {activeTransfers.length === 0 && (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                  Aucun transfert en cours — les demandes apparaîtront ici avec leur avancement.
                </p>
              )}
              {activeTransfers.map((t) => {
                const step = STEP_INDEX[t.status] ?? 0;
                const canAct =
                  (t.status === "REQUESTED" && props.canValidate && inMyScope(t)) ||
                  (t.status === "VALIDATED" && props.canEdit && props.myAgencyIds.includes(t.sourceId)) ||
                  (t.status === "SHIPPED" && props.canEdit && props.myAgencyIds.includes(t.targetId));
                return (
                  <div
                    key={t.id}
                    style={{ padding: "12px 14px", border: "1px solid var(--line-2)", borderRadius: 12, background: "var(--surface-2)" }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8 }}>
                      <div>
                        <b className="num" style={{ fontSize: 13 }}>{t.reference}</b>
                        <span style={{ marginLeft: 8, fontSize: 11.5, color: "var(--muted)" }}>
                          {t.source} <ArrowRight size={11} style={{ display: "inline", verticalAlign: -1 }} /> {t.target}
                        </span>
                      </div>
                      <span className={`pill ${TRANSFER_PILL[t.status] ?? "gray"}`}><i />{t.statusLabel}</span>
                    </div>

                    {/* Timeline */}
                    <div style={{ display: "flex", marginBottom: 10 }}>
                      {STEPS.map((label, i) => {
                        const done = i < step || t.status === "RECEIVED";
                        const current = i === step && t.status !== "RECEIVED";
                        return (
                          <div key={label} style={{ flex: 1, textAlign: "center", position: "relative" }}>
                            {i > 0 && (
                              <span
                                style={{
                                  position: "absolute",
                                  top: 7,
                                  right: "50%",
                                  width: "100%",
                                  height: 2,
                                  background: done || current ? "var(--accent, #4f46e5)" : "var(--line)",
                                }}
                              />
                            )}
                            <span
                              style={{
                                position: "relative",
                                zIndex: 1,
                                display: "inline-grid",
                                placeItems: "center",
                                width: 16,
                                height: 16,
                                borderRadius: "50%",
                                background: done ? "var(--accent, #4f46e5)" : current ? "var(--accent, #4f46e5)" : "var(--surface-3, #e3e8f3)",
                                color: "#fff",
                                fontSize: 9,
                              }}
                            >
                              {done ? "✓" : i + 1}
                            </span>
                            <div style={{ fontSize: 9.5, color: current || done ? "var(--ink-2)" : "var(--faint)", marginTop: 4, lineHeight: 1.2 }}>
                              {label}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <small className="cell-muted" style={{ display: "block", marginBottom: 8 }}>
                      {t.lines.length} ligne(s) · {t.lines.map((l) => `${l.item} ×${l.received}/${l.quantity}`).join(", ")}
                    </small>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {t.status === "REQUESTED" && props.canValidate && inMyScope(t) && (
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === t.id}
                          onClick={() => run(t.id, validateTransferAction)}>
                          {pendingId === t.id ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Valider
                        </button>
                      )}
                      {t.status === "VALIDATED" && props.canEdit && props.myAgencyIds.includes(t.sourceId) && (
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === t.id}
                          onClick={() => run(t.id, shipTransferAction)}>
                          {pendingId === t.id ? <Spinner size={13} /> : <Send size={13} />} Expédier
                        </button>
                      )}
                      {t.status === "SHIPPED" && props.canEdit && props.myAgencyIds.includes(t.targetId) && (
                        <button className="btn btn-primary btn-sm" disabled={pendingId === t.id}
                          onClick={() => run(t.id, receiveTransferAction)}>
                          {pendingId === t.id ? <Spinner size={13} /> : <PackageCheck size={13} />} Confirmer la réception
                        </button>
                      )}
                      {(["DRAFT", "REQUESTED", "VALIDATED"] as string[]).includes(t.status) && props.canCancel && inMyScope(t) && (
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === t.id}
                          onClick={() => run(t.id, cancelTransferAction)}>
                          {pendingId === t.id ? <Spinner size={13} /> : <XCircle size={13} />} Annuler
                        </button>
                      )}
                      {!canAct && t.status === "SHIPPED" && (
                        <span style={{ fontSize: 11, color: "var(--muted)", alignSelf: "center" }}>
                          En transit — réception à confirmer par {t.target}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Stock par agence */}
          <section className="card">
            <header className="card-head">
              <div>
                <h2>Stock par agence</h2>
                <p>Quantités et valeur totales.</p>
              </div>
            </header>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {stockByAgency.map((a) => (
                <div key={a.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                    <b>{a.code} — {a.name}</b>
                    <span className="num cell-muted">
                      {amount(a.qty)} u.{props.canSeeCost ? ` · ${fcfa(Math.round(a.value))}` : ""}
                    </span>
                  </div>
                  <div className="meter">
                    <i style={{ width: `${(a.qty / maxAgencyQty) * 100}%` }} />
                  </div>
                </div>
              ))}
              {stockByAgency.length === 0 && (
                <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>Aucune agence dans le périmètre.</p>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* ─── Derniers mouvements ─────────────────────────────── */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Derniers mouvements</h2>
            <p>Entrées, sorties, ajustements et transferts de stock.</p>
          </div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Date</th><th>Article</th><th>Agence</th><th>Type</th>
                <th className="num">Quantité</th><th>Motif / référence</th>
              </tr>
            </thead>
            <tbody>
              {props.movements.slice(0, 15).map((m) => (
                <tr key={m.id}>
                  <td className="cell-muted">{dateFr(m.date)}</td>
                  <td className="cell-strong">{m.item} <span className="cell-muted num">{m.sku}</span></td>
                  <td className="cell-muted">{m.agencyCode}</td>
                  <td>
                    <span className={`pill ${m.direction === "IN" ? "green" : m.reason === "adjustment" ? "amber" : "blue"}`}>
                      <i />
                      {m.direction === "IN" ? "Entrée" : "Sortie"} · {m.reasonLabel}
                    </span>
                  </td>
                  <td className="num cell-strong">{amount(m.quantity)}</td>
                  <td className="cell-muted">{m.reference ?? "—"}</td>
                </tr>
              ))}
              {props.movements.length === 0 && (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement enregistré.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ─── Panneau latéral : nouveau transfert ──────────────── */}
      {showTransfer && (
        <TransferPanel
          sourceAgencies={props.sourceAgencies}
          allAgencies={props.agencies}
          defaultAgencyId={props.defaultAgencyId}
          items={props.items}
          onClose={() => setShowTransfer(false)}
        />
      )}

      {/* ─── Modale : ajustement ──────────────────────────────── */}
      {showAdjust && (
        <AdjustModal
          agencies={props.myAgencyIds.length > 1 ? props.stockAgencies : props.stockAgencies.slice(0, 1)}
          defaultAgencyId={props.defaultAgencyId}
          items={props.items}
          onClose={() => setShowAdjust(false)}
          onDone={(msg) => {
            setShowAdjust(false);
            setNotice(msg);
          }}
        />
      )}

      {/* ─── Modale : création / édition article ─────────────── */}
      {editItem && (
        <ItemModal
          item={editItem === "NEW" ? null : editItem}
          agencies={props.stockAgencies}
          defaultAgencyId={props.defaultAgencyId}
          canSeeCost={props.canSeeCost}
          onClose={() => setEditItem(null)}
          onDone={(msg) => {
            setEditItem(null);
            setNotice(msg);
          }}
        />
      )}
    </ModulePage>
  );
}

// ─── Panneau latéral : nouveau transfert ─────────────────────────────────────

function TransferPanel({ sourceAgencies, allAgencies, defaultAgencyId, items, onClose }: {
  sourceAgencies: AgencyCol[];
  allAgencies: AgencyCol[];
  defaultAgencyId: string;
  items: ItemOption[];
  onClose: () => void;
}) {
  const [sourceId, setSourceId] = useState(defaultAgencyId);
  const [targetId, setTargetId] = useState(allAgencies.find((a) => a.id !== defaultAgencyId)?.id ?? "");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<{ key: number; itemId: string; quantity: number }[]>([{ key: 1, itemId: "", quantity: 1 }]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nextKey = useMemo(() => Math.max(0, ...lines.map((l) => l.key)) + 1, [lines]);

  function submit() {
    setError(null);
    const payload = lines.filter((l) => l.itemId && l.quantity > 0).map((l) => ({ itemId: l.itemId, quantity: l.quantity }));
    if (!sourceId || !targetId) return setError("Sélectionnez la source et la destination.");
    if (sourceId === targetId) return setError("Source et destination identiques.");
    if (!payload.length) return setError("Ajoutez au moins une ligne.");
    startTransition(async () => {
      const res = await createTransferAction({ sourceId, targetId, note: note || undefined, lines: payload });
      if (res.ok) onClose(); else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: "rgb(10 18 40 / 35%)",
        display: "flex",
        justifyContent: "flex-end",
      }}
      onClick={onClose}
    >
      <aside
        style={{
          width: 460,
          maxWidth: "94vw",
          height: "100%",
          background: "var(--surface)",
          boxShadow: "-16px 0 48px rgb(15 30 70 / 18%)",
          display: "flex",
          flexDirection: "column",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px", borderBottom: "1px solid var(--line)" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>Nouveau transfert</h3>
            <p style={{ margin: "2px 0 0", fontSize: 11.5, color: "var(--muted)" }}>Demande de mouvement de stock entre agences.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>
        <div style={{ flex: 1, overflowY: "auto", padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="form-grid-2">
            <label className="field"><span>Agence source</span>
              <select style={inputStyle} value={sourceId} onChange={(e) => { setSourceId(e.target.value); if (targetId === e.target.value) setTargetId(""); }}>
                {sourceAgencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Agence destinataire</span>
              <select style={inputStyle} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                <option value="">— Destination —</option>
                {allAgencies.filter((a) => a.id !== sourceId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Motif / note</span>
              <input style={inputStyle} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Réapprovisionnement, renvoi, etc." />
            </label>
          </div>

          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th style={{ width: "60%" }}>Article</th><th className="num" style={{ width: 110 }}>Quantité</th><th style={{ width: 36 }} /></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key}>
                    <td>
                      <select style={inputStyle} value={l.itemId} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, itemId: e.target.value } : x))}>
                        <option value="">— Article —</option>
                        {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                      </select>
                    </td>
                    <td><input style={inputStyle} type="number" min={0} step="any" value={l.quantity}
                      onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, quantity: Number(e.target.value) } : x))} /></td>
                    <td><button className="icon-btn" disabled={lines.length === 1}
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Supprimer"><Trash2 size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => setLines((ls) => [...ls, { key: nextKey, itemId: "", quantity: 1 }])}>
            <Plus size={14} /> Ajouter une ligne
          </button>
          {error && <p className="form-error">{error}</p>}
        </div>
        <footer style={{ display: "flex", gap: 8, justifyContent: "flex-end", padding: "14px 20px", borderTop: "1px solid var(--line)" }}>
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending}>{pending ? <><Spinner size={13} /> Création…</> : "Créer la demande"}</button>
        </footer>
      </aside>
    </div>
  );
}

// ─── Modale : ajustement manuel ──────────────────────────────────────────────

function AdjustModal({ agencies, defaultAgencyId, items, onClose, onDone }: {
  agencies: AgencyCol[];
  defaultAgencyId: string;
  items: ItemOption[];
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [agencyId, setAgencyId] = useState(defaultAgencyId || agencies[0]?.id || "");
  const [itemId, setItemId] = useState("");
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    const q = Number(qty);
    if (!itemId) return setError("Sélectionnez un article.");
    if (!(q > 0)) return setError("Saisissez une quantité positive.");
    if (!reason.trim()) return setError("Le motif est obligatoire.");
    const delta = direction === "IN" ? q : -q;
    startTransition(async () => {
      const res = await adjustStockAction({ agencyId, itemId, delta, reason: reason.trim() });
      if (res.ok) onDone(`Ajustement enregistré (${delta > 0 ? "+" : ""}${delta}).`);
      else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div><h3>Ajustement de stock</h3><p>Correction manuelle d&apos;un niveau — tracée dans les mouvements.</p></div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>
        <div className="modal-body">
          <div className="form-grid-2">
            <label className="field"><span>Agence</span>
              <select style={inputStyle} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                {agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Article</span>
              <select style={inputStyle} value={itemId} onChange={(e) => setItemId(e.target.value)}>
                <option value="">— Article —</option>
                {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Sens</span>
              <select style={inputStyle} value={direction} onChange={(e) => setDirection(e.target.value as "IN" | "OUT")}>
                <option value="IN">Entrée (+)</option>
                <option value="OUT">Sortie (−)</option>
              </select>
            </label>
            <label className="field"><span>Quantité</span>
              <input style={inputStyle} type="number" min={0} step="any" value={qty} onChange={(e) => setQty(e.target.value)} />
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Motif</span>
              <input style={inputStyle} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Casse, don, régularisation, etc." />
            </label>
          </div>
          {error && <p className="form-error">{error}</p>}
        </div>
        <footer className="modal-foot">
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer l'ajustement"}</button>
        </footer>
      </div>
    </div>
  );
}

// ─── Modale : création / édition d'article ───────────────────────────────────

function ItemModal({ item, agencies, defaultAgencyId, canSeeCost, onClose, onDone }: {
  item: ItemOption | null;
  agencies: AgencyCol[];
  defaultAgencyId: string;
  canSeeCost: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [sku, setSku] = useState(item?.sku ?? "");
  const [name, setName] = useState(item?.rawName ?? "");
  const [barcode, setBarcode] = useState(item?.barcode ?? "");
  const [categoryName, setCategoryName] = useState(item?.categoryName ?? "");
  const [type, setType] = useState<"PRODUCT" | "SERVICE">(item?.type ?? "PRODUCT");
  const [purchasePrice, setPurchasePrice] = useState(String(item?.purchasePrice ?? 0));
  const [salePrice, setSalePrice] = useState(String(item?.salePrice ?? 0));
  const [minStock, setMinStock] = useState(String(item?.minStock ?? 0));
  const [agencyId, setAgencyId] = useState(defaultAgencyId || agencies[0]?.id || "");
  const [initialQty, setInitialQty] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    if (!name.trim()) return setError("Le nom de l'article est obligatoire.");
    const sp = Number(salePrice);
    const pp = Number(purchasePrice);
    if (!(sp >= 0) || !(pp >= 0)) return setError("Prix invalide.");
    startTransition(async () => {
      const res = await upsertItemAction({
        id: item?.id,
        sku: sku.trim() || undefined,
        name: name.trim(),
        barcode: barcode.trim() || null,
        categoryName: categoryName.trim() || null,
        type,
        purchasePrice: pp,
        salePrice: sp,
        minStock: Number(minStock) || 0,
        agencyId,
        initialQty: item ? undefined : Number(initialQty) || 0,
      });
      if (res.ok) {
        onDone(item ? `Article ${res.reference ?? sku} mis à jour.` : `Article ${res.reference ?? ""} créé.`);
      } else {
        setError(res.error ?? "Erreur.");
      }
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div>
            <h3>{item ? `Modifier ${item.sku}` : "Nouvel article"}</h3>
            <p>{item ? "Mise à jour du catalogue et des tarifs." : "Référencement au catalogue (SKU généré si laissé vide)."}</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>
        <div className="modal-body">
          <div className="form-grid-2">
            <label className="field">
              <span>Désignation</span>
              <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex : Ramette A4 80g" />
            </label>
            <label className="field">
              <span>SKU (auto si vide)</span>
              <input style={inputStyle} value={sku} onChange={(e) => setSku(e.target.value)} placeholder="Ex : ART-00001" />
            </label>
            <label className="field">
              <span>Code-barres (EAN / scan)</span>
              <input style={inputStyle} value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="Optionnel" />
            </label>
            <label className="field">
              <span>Catégorie</span>
              <input style={inputStyle} value={categoryName} onChange={(e) => setCategoryName(e.target.value)} placeholder="Ex : Bureautique" />
            </label>
            <label className="field">
              <span>Type</span>
              <select style={inputStyle} value={type} onChange={(e) => setType(e.target.value as "PRODUCT" | "SERVICE")}>
                <option value="PRODUCT">Produit stocké</option>
                <option value="SERVICE">Prestation / Service</option>
              </select>
            </label>
            <label className="field">
              <span>Seuil d&apos;alerte stock</span>
              <input style={inputStyle} type="number" min={0} step="any" value={minStock} onChange={(e) => setMinStock(e.target.value)} />
            </label>
            {(canSeeCost || !item) && (
              <label className="field">
                <span>Prix d&apos;achat HT (FCFA)</span>
                <input style={inputStyle} type="number" min={0} step="any" value={purchasePrice} onChange={(e) => setPurchasePrice(e.target.value)} />
              </label>
            )}
            <label className="field">
              <span>Prix de vente HT (FCFA)</span>
              <input style={inputStyle} type="number" min={0} step="any" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} />
            </label>
            {!item && agencies.length > 0 && (
              <>
                <label className="field">
                  <span>Agence de stock initial</span>
                  <select style={inputStyle} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                    {agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Stock initial</span>
                  <input style={inputStyle} type="number" min={0} step="any" value={initialQty} onChange={(e) => setInitialQty(e.target.value)} />
                </label>
              </>
            )}
          </div>
          {error && <p className="form-error">{error}</p>}
        </div>
        <footer className="modal-foot">
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending}>
            {pending ? <><Spinner size={13} /> Enregistrement…</> : item ? "Enregistrer" : "Créer l'article"}
          </button>
        </footer>
      </div>
    </div>
  );
}

