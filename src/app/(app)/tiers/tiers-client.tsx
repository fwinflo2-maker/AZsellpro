"use client";

import { useState, useTransition, type CSSProperties } from "react";
import { Pencil, Plus, Power, X } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { amount } from "@/lib/format";
import { saveTiersAction, toggleTiersAction } from "./actions";
import { Spinner } from "@/components/spinner";

interface CustomerRow {
  id: string; code: string; name: string; type: string;
  phone: string | null; email: string | null; address: string | null;
  creditLimit: number; paymentTermsDays: number; isActive: boolean;
  docs: number; payments: number;
}
interface SupplierRow {
  id: string; code: string; name: string;
  phone: string | null; email: string | null; address: string | null;
  paymentTermsDays: number; isActive: boolean;
  invoices: number; orders: number; payments: number;
}

const inputStyle: CSSProperties = {
  width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

interface FormState {
  id?: string; kind: "customer" | "supplier"; code: string; name: string;
  type: string; phone: string; email: string; address: string;
  creditLimit: number; paymentTermsDays: number;
}

const EMPTY: FormState = { kind: "customer", code: "", name: "", type: "CUSTOMER", phone: "", email: "", address: "", creditLimit: 0, paymentTermsDays: 30 };

function TiersForm({ initial, onClose }: { initial: FormState; onClose: () => void }) {
  const [f, setF] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (k: keyof FormState, v: string | number) => setF((s) => ({ ...s, [k]: v }));

  function submit() {
    setError(null);
    startTransition(async () => {
      const res = await saveTiersAction({
        id: f.id, kind: f.kind, code: f.code, name: f.name, type: f.type,
        phone: f.phone || undefined, email: f.email || undefined, address: f.address || undefined,
        creditLimit: f.creditLimit, paymentTermsDays: f.paymentTermsDays,
      });
      if (res.ok) onClose(); else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div><h3>{f.id ? "Modifier la fiche" : "Nouvelle fiche"}</h3><p>{f.kind === "customer" ? "Client / prospect" : "Fournisseur"}</p></div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>
        <div className="modal-body">
          <div className="form-grid-2">
            <label className="field"><span>Code <small style={{ color: "var(--faint)" }}>(auto si vide)</small></span><input style={inputStyle} value={f.code} onChange={(e) => set("code", e.target.value)} placeholder="CL-0001" /></label>
            <label className="field"><span>Nom / Raison sociale</span><input style={inputStyle} value={f.name} onChange={(e) => set("name", e.target.value)} /></label>
            {f.kind === "customer" && (
              <label className="field"><span>Type</span>
                <select style={inputStyle} value={f.type} onChange={(e) => set("type", e.target.value)}>
                  <option value="CUSTOMER">Client</option>
                  <option value="PROSPECT">Prospect</option>
                </select>
              </label>
            )}
            <label className="field"><span>Téléphone</span><input style={inputStyle} value={f.phone} onChange={(e) => set("phone", e.target.value)} /></label>
            <label className="field"><span>Email</span><input style={inputStyle} type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></label>
            <label className="field"><span>Conditions de règlement (jours)</span><input style={inputStyle} type="number" min={0} value={f.paymentTermsDays} onChange={(e) => set("paymentTermsDays", Number(e.target.value))} /></label>
            {f.kind === "customer" && (
              <label className="field"><span>Plafond de crédit (FCFA)</span><input style={inputStyle} type="number" min={0} value={f.creditLimit} onChange={(e) => set("creditLimit", Number(e.target.value))} /></label>
            )}
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Adresse</span><input style={inputStyle} value={f.address} onChange={(e) => set("address", e.target.value)} /></label>
          </div>
          {error && <p className="form-error">{error}</p>}
        </div>
        <footer className="modal-foot">
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}</button>
        </footer>
      </div>
    </div>
  );
}

export function TiersClient(props: {
  customers: CustomerRow[];
  suppliers: SupplierRow[];
  canCreate: boolean;
  canEdit: boolean;
}) {
  const [tab, setTab] = useState<"customers" | "suppliers">("customers");
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const q = query.trim().toLowerCase();
  const customers = props.customers.filter((c) => !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q));
  const suppliers = props.suppliers.filter((s) => !q || s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q));

  function toggle(kind: "customer" | "supplier", id: string, isActive: boolean) {
    setError(null);
    startTransition(async () => {
      const res = await toggleTiersAction(kind, id, isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  return (
    <ModulePage moduleKey="tiers">
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Clients & fournisseurs</h2>
            <p>Fiches tiers, plafonds de crédit, conditions de règlement.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input style={{ ...inputStyle, width: 220 }} placeholder="Rechercher…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <nav className="seg" aria-label="Types de tiers">
              <button className={tab === "customers" ? "is-active" : undefined} aria-pressed={tab === "customers"} onClick={() => setTab("customers")}>Clients ({props.customers.length})</button>
              <button className={tab === "suppliers" ? "is-active" : undefined} aria-pressed={tab === "suppliers"} onClick={() => setTab("suppliers")}>Fournisseurs ({props.suppliers.length})</button>
            </nav>
            {props.canCreate && (
              <button className="btn btn-primary btn-sm" onClick={() => setForm({ ...EMPTY, kind: tab === "customers" ? "customer" : "supplier" })}>
                <Plus size={14} /> Nouveau
              </button>
            )}
          </div>
        </header>

        {tab === "customers" && (
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead><tr><th>Code</th><th>Nom</th><th>Type</th><th>Contact</th><th className="num">Plafond crédit</th><th className="num">Docs</th><th>Statut</th><th /></tr></thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id} style={{ opacity: c.isActive ? 1 : 0.55 }}>
                    <td className="cell-strong num">{c.code}</td>
                    <td className="cell-strong">{c.name}</td>
                    <td><span className={`pill ${c.type === "PROSPECT" ? "amber" : "blue"}`}><i />{c.type === "PROSPECT" ? "Prospect" : "Client"}</span></td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{c.phone ?? c.email ?? "—"}</td>
                    <td className="num">{amount(c.creditLimit)}</td>
                    <td className="num cell-muted">{c.docs} doc · {c.payments} pay.</td>
                    <td><span className={`pill ${c.isActive ? "green" : "gray"}`}><i />{c.isActive ? "Actif" : "Inactif"}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {props.canEdit && (
                        <button className="icon-btn" title="Modifier" onClick={() => setForm({
                          id: c.id, kind: "customer", code: c.code, name: c.name, type: c.type,
                          phone: c.phone ?? "", email: c.email ?? "", address: c.address ?? "",
                          creditLimit: c.creditLimit, paymentTermsDays: c.paymentTermsDays,
                        })}><Pencil size={14} /></button>
                      )}
                      {props.canEdit && (
                        <button className="icon-btn" title={c.isActive ? "Désactiver" : "Réactiver"}
                          onClick={() => toggle("customer", c.id, !c.isActive)}><Power size={14} /></button>
                      )}
                    </td>
                  </tr>
                ))}
                {customers.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun client.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {tab === "suppliers" && (
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead><tr><th>Code</th><th>Nom</th><th>Contact</th><th className="num">Commandes</th><th className="num">Factures</th><th className="num">Paiements</th><th>Statut</th><th /></tr></thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.id} style={{ opacity: s.isActive ? 1 : 0.55 }}>
                    <td className="cell-strong num">{s.code}</td>
                    <td className="cell-strong">{s.name}</td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{s.phone ?? s.email ?? "—"}</td>
                    <td className="num">{s.orders}</td>
                    <td className="num">{s.invoices}</td>
                    <td className="num cell-muted">{s.payments}</td>
                    <td><span className={`pill ${s.isActive ? "green" : "gray"}`}><i />{s.isActive ? "Actif" : "Inactif"}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {props.canEdit && (
                        <button className="icon-btn" title="Modifier" onClick={() => setForm({
                          id: s.id, kind: "supplier", code: s.code, name: s.name, type: "SUPPLIER",
                          phone: s.phone ?? "", email: s.email ?? "", address: s.address ?? "",
                          creditLimit: 0, paymentTermsDays: s.paymentTermsDays,
                        })}><Pencil size={14} /></button>
                      )}
                      {props.canEdit && (
                        <button className="icon-btn" title={s.isActive ? "Désactiver" : "Réactiver"}
                          onClick={() => toggle("supplier", s.id, !s.isActive)}><Power size={14} /></button>
                      )}
                    </td>
                  </tr>
                ))}
                {suppliers.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun fournisseur.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {form && <TiersForm initial={form} onClose={() => setForm(null)} />}
    </ModulePage>
  );
}
