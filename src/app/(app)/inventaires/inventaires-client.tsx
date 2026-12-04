"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardList, Save, CheckCircle2, XCircle, Plus } from "lucide-react";
import { createInventoryAction, saveCountsAction, validateInventoryAction, cancelInventoryAction } from "./actions";
import { Spinner } from "@/components/spinner";

interface InvRow {
  id: string; reference: string; status: string; statusLabel: string;
  agency: string; note: string | null; lines: number; createdAt: string;
}
interface InvLine { id: string; sku: string; name: string; theoretical: number; counted: number }
interface Detail {
  id: string; reference: string; status: string; statusLabel: string;
  agency: string; note: string | null; validatedAt: string | null; lines: InvLine[];
}
interface Agency { id: string; code: string; name: string }

const STATUS_TONE: Record<string, string> = {
  DRAFT: "amber", COUNTED: "blue", VALIDATED: "green", CANCELLED: "gray",
};

export function InventairesClient(props: {
  inventories: InvRow[];
  detail: Detail | null;
  agencies: Agency[];
  defaultAgencyId: string;
  canCreate: boolean;
  canEdit: boolean;
  canValidate: boolean;
  canCancel: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [agencyId, setAgencyId] = useState(props.defaultAgencyId);
  const [note, setNote] = useState("");
  const [counts, setCounts] = useState<Record<string, string>>({});

  const editable = props.detail && (props.detail.status === "DRAFT" || props.detail.status === "COUNTED");

  function create() {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await createInventoryAction({ agencyId: agencyId || null, note: note || undefined });
      if (res.ok && res.id) {
        setNotice(`Inventaire ${res.id ? "" : ""}créé — saisissez les quantités comptées.`);
        router.push(`/inventaires?id=${res.id}`);
        router.refresh();
      } else setError(res.error ?? "Erreur.");
    });
  }

  function save() {
    if (!props.detail) return;
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await saveCountsAction({
        inventoryId: props.detail!.id,
        counts: props.detail!.lines.map((l) => ({
          lineId: l.id,
          countedQty: counts[l.id] !== undefined ? Number(counts[l.id]) : l.counted,
        })),
      });
      if (res.ok) { setNotice("Quantités enregistrées."); router.refresh(); }
      else setError(res.error ?? "Erreur.");
    });
  }

  function act(fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await fn();
      if (res.ok) { setNotice(msg); router.refresh(); }
      else setError(res.error ?? "Erreur.");
    });
  }

  const variance = props.detail
    ? props.detail.lines.reduce((s, l) => {
        const c = counts[l.id] !== undefined ? Number(counts[l.id]) : l.counted;
        return s + (c - l.theoretical);
      }, 0)
    : 0;

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Stocks</span>
          <h1>Inventaires physiques</h1>
          <p>Comptage des quantités réelles — les écarts ajustent le stock à la validation.</p>
        </div>
      </header>

      {notice && <p style={{ padding: "10px 14px", borderRadius: 10, background: "var(--green-soft, #ecfdf5)", color: "var(--green)", fontSize: 13 }}>{notice}</p>}
      {error && <p className="form-error">{error}</p>}

      {props.canCreate && (
        <article className="card" style={{ padding: 16 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Agence</span>
              <select value={agencyId} onChange={(e) => setAgencyId(e.target.value)}
                style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit" }}>
                {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, flex: 1, minWidth: 200 }}>
              <span style={{ color: "var(--muted)" }}>Note (optionnel)</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Inventaire annuel…"
                style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit" }} />
            </label>
            <button className="btn btn-primary" onClick={create} disabled={pending || !agencyId}>
              {pending ? <Spinner size={15} /> : <Plus size={15} />} Nouvel inventaire
            </button>
          </div>
        </article>
      )}

      {props.detail ? (
        <article className="card">
          <header className="card-head">
            <div>
              <h2>{props.detail.reference} — {props.detail.agency}</h2>
              <p>{props.detail.lines.length} ligne(s) · statut <span className={`pill ${STATUS_TONE[props.detail.status] ?? "gray"}`}><i />{props.detail.statusLabel}</span>
                {props.detail.validatedAt && ` · validé le ${props.detail.validatedAt}`}</p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {editable && props.canEdit && (
                <button className="btn btn-secondary btn-sm" onClick={save} disabled={pending}>{pending ? <Spinner size={13} /> : <Save size={14} />} Enregistrer le comptage</button>
              )}
              {editable && props.canValidate && (
                <button className="btn btn-primary btn-sm" onClick={() => act(() => validateInventoryAction(props.detail!.id), "Inventaire validé — écarts intégrés au stock.")} disabled={pending}>
                  {pending ? <Spinner size={13} /> : <CheckCircle2 size={14} />} Valider & ajuster le stock
                </button>
              )}
              {props.detail.status !== "VALIDATED" && props.detail.status !== "CANCELLED" && props.canCancel && (
                <button className="btn btn-secondary btn-sm" onClick={() => act(() => cancelInventoryAction(props.detail!.id), "Inventaire annulé.")} disabled={pending}>
                  {pending ? <Spinner size={13} /> : <XCircle size={14} />} Annuler
                </button>
              )}
              <button className="btn btn-secondary btn-sm" onClick={() => router.push("/inventaires")}>Fermer</button>
            </div>
          </header>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead>
                <tr><th>SKU</th><th>Article</th><th className="num">Théorique</th><th className="num">Compté</th><th className="num">Écart</th></tr>
              </thead>
              <tbody>
                {props.detail.lines.map((l) => {
                  const counted = counts[l.id] !== undefined ? Number(counts[l.id]) : l.counted;
                  const diff = counted - l.theoretical;
                  return (
                    <tr key={l.id}>
                      <td className="cell-muted num" style={{ fontSize: 12 }}>{l.sku}</td>
                      <td className="cell-strong" style={{ fontSize: 12.5 }}>{l.name}</td>
                      <td className="num">{l.theoretical}</td>
                      <td className="num">
                        {editable && props.canEdit ? (
                          <input type="number" min={0} step="0.001" value={counts[l.id] ?? String(l.counted)}
                            onChange={(e) => setCounts((c) => ({ ...c, [l.id]: e.target.value }))}
                            style={{ width: 90, padding: "5px 8px", borderRadius: 7, border: "1px solid var(--line)", font: "inherit", textAlign: "right" }} />
                        ) : l.counted}
                      </td>
                      <td className="num cell-strong" style={{ color: diff === 0 ? "var(--muted)" : diff > 0 ? "var(--green)" : "var(--red)" }}>
                        {diff > 0 ? "+" : ""}{diff}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4} style={{ textAlign: "right", fontWeight: 600, padding: "10px 12px" }}>Écart total</td>
                  <td className="num" style={{ fontWeight: 700, color: variance === 0 ? "var(--muted)" : variance > 0 ? "var(--green)" : "var(--red)", padding: "10px 12px" }}>
                    {variance > 0 ? "+" : ""}{variance}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </article>
      ) : (
        <article className="card">
          <header className="card-head"><div><h2>Historique des inventaires</h2><p>{props.inventories.length} inventaire(s)</p></div></header>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Agence</th><th>Statut</th><th className="num">Lignes</th><th>Date</th><th>Note</th><th></th></tr></thead>
              <tbody>
                {props.inventories.map((i) => (
                  <tr key={i.id}>
                    <td className="cell-strong num">{i.reference}</td>
                    <td className="cell-muted">{i.agency}</td>
                    <td><span className={`pill ${STATUS_TONE[i.status] ?? "gray"}`}><i />{i.statusLabel}</span></td>
                    <td className="num">{i.lines}</td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{i.createdAt}</td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{i.note ?? "—"}</td>
                    <td><button className="btn btn-sm btn-secondary" onClick={() => router.push(`/inventaires?id=${i.id}`)}>Ouvrir</button></td>
                  </tr>
                ))}
                {props.inventories.length === 0 && (
                  <tr><td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                    <ClipboardList size={22} style={{ display: "block", margin: "0 auto 8px", opacity: 0.4 }} />
                    Aucun inventaire — créez le premier pour lancer un comptage.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </article>
      )}
    </div>
  );
}
