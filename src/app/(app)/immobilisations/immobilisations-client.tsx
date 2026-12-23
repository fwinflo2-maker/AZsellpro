"use client";

import { EntryHint } from "@/components/entry-hint";
import { DeleteButton } from "@/components/delete-button";
import { useState, useTransition } from "react";
import { CalendarClock, Plus } from "lucide-react";
import { amount } from "@/lib/format";
import { createAssetAction, runDepreciationAction, toggleAssetAction } from "./actions";
import { Spinner } from "@/components/spinner";
import { EditRow } from "@/components/record-editor";

interface Asset {
  id: string; code: string; label: string; category: string | null;
  acquisitionDate: string; acquisitionCost: number; usefulLifeMonths: number;
  residualValue: number; method: string; agencyCode: string; isActive: boolean;
  depreciated: number; netValue: number; monthly: number; monthsDone: number;
}
interface Agency { id: string; code: string; name: string }

const CATEGORIES = [
  { value: "", label: "Autres matériels (248)" },
  { value: "MOBILIER", label: "Mobilier de bureau (2444)" },
  { value: "MATERIEL", label: "Matériel & outillage (241)" },
  { value: "VEHICULE", label: "Matériel de transport (245)" },
  { value: "CONSTRUCTION", label: "Bâtiments (231)" },
  { value: "INFORMATIQUE", label: "Matériel informatique (2442)" },
  { value: "LOGICIEL", label: "Logiciels et sites internet (213)" },
];

const FUNDINGS = [
  { value: "FOURNISSEUR", label: "Fournisseur d'investissement — à payer (481)" },
  { value: "BANQUE", label: "Payé par banque (521)" },
  { value: "CAISSE", label: "Payé en espèces (571)" },
  { value: "APPORT", label: "Apport en nature au capital (101)" },
];

export function ImmobilisationsClient(props: {
  assets: Asset[];
  totalCost: number;
  totalNet: number;
  agencies: Agency[];
  canCreate: boolean;
  canEdit: boolean;
}) {
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState("");
  const [acqDate, setAcqDate] = useState(new Date().toISOString().slice(0, 10));
  const [cost, setCost] = useState("");
  const [life, setLife] = useState("60");
  const [residual, setResidual] = useState("0");
  const [agencyId, setAgencyId] = useState("");
  const [funding, setFunding] = useState("FOURNISSEUR");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await createAssetAction({
        code: code || undefined, label, category: category || undefined, acquisitionDate: acqDate,
        acquisitionCost: Number(cost), usefulLifeMonths: Number(life),
        residualValue: Number(residual) || 0, agencyId: agencyId || null, funding,
      });
      if (res.ok) {
        setShowForm(false); setNotice("Immobilisation créée — écriture d'acquisition comptabilisée.");
        setCode(""); setLabel(""); setCategory(""); setCost(""); setLife("60"); setResidual("0");
      } else setError(res.error ?? "Erreur.");
    });
  }

  function runDepreciation(assetId?: string) {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await runDepreciationAction(assetId);
      if (res.ok) setNotice("Amortissements du mois traités (déjà passés ignorés automatiquement).");
      else setError(res.error ?? "Erreur.");
    });
  }

  function toggle(a: Asset) {
    startTransition(async () => { await toggleAssetAction(a.id, !a.isActive); });
  }

  const inputStyle = { padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", width: "100%" } as const;

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Comptabilité · SYSCOHADA</span>
          <h1>Immobilisations</h1>
          <p>Fiches d&apos;immobilisations et amortissements linéaires — écritures 681/28 automatiques.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {props.canCreate && (
            <button className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
              <Plus size={15} /> Nouvelle immobilisation
            </button>
          )}
          {props.canEdit && (
            <button className="btn btn-secondary" onClick={() => runDepreciation()} disabled={pending}>
              {pending ? <Spinner size={15} /> : <CalendarClock size={15} />} {pending ? "Amortissement…" : "Amortir le mois"}
            </button>
          )}
        </div>
      </header>

      {notice && <p style={{ padding: "10px 14px", borderRadius: 10, background: "var(--green-soft, #ecfdf5)", color: "var(--green)", fontSize: 13 }}>{notice}</p>}
      {error && <p className="form-error">{error}</p>}

      {showForm && (
        <form onSubmit={submit} className="card" style={{ padding: 20 }}>
          <h2 style={{ marginTop: 0, fontSize: 16 }}>Nouvelle immobilisation</h2>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Code <small style={{ color: "var(--faint)" }}>(auto si vide)</small></span>
              <input value={code} onChange={(e) => setCode(e.target.value)} style={inputStyle} placeholder="IMM-2026-00001" />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Libellé *</span>
              <input required value={label} onChange={(e) => setLabel(e.target.value)} style={inputStyle} placeholder="Véhicule Toyota Hilux" />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Catégorie</span>
              <select value={category} onChange={(e) => setCategory(e.target.value)} style={inputStyle}>
                {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Date d&apos;acquisition *</span>
              <input required type="date" value={acqDate} onChange={(e) => setAcqDate(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Coût d&apos;acquisition (FCFA) *</span>
              <input required type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Durée (mois) *</span>
              <input required type="number" min={1} value={life} onChange={(e) => setLife(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Valeur résiduelle</span>
              <input type="number" min={0} step="0.01" value={residual} onChange={(e) => setResidual(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Financement (contrepartie)</span>
              <select value={funding} onChange={(e) => setFunding(e.target.value)} style={inputStyle}>
                {FUNDINGS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span style={{ color: "var(--muted)" }}>Agence</span>
              <select value={agencyId} onChange={(e) => setAgencyId(e.target.value)} style={inputStyle}>
                <option value="">Agence courante</option>
                {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
              </select>
            </label>
          </div>
          <EntryHint
            debit={({ LOGICIEL: "213 Logiciels", CONSTRUCTION: "231 Bâtiments", VEHICULE: "245 Matériel de transport", INFORMATIQUE: "2442 Matériel informatique", MOBILIER: "2444 Mobilier", MATERIEL: "241 Matériel et outillage" } as Record<string, string>)[category] ?? "248 Autres matériels"}
            credit={({ BANQUE: "521 Banque", CAISSE: "571 Caisse", APPORT: "101 Capital" } as Record<string, string>)[funding] ?? "481 Fournisseurs d'investissements"}
            note="Chaque amortissement : débit 681 · crédit 28." />
          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Créer"}</button>
            <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Annuler</button>
          </div>
        </form>
      )}

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <article className="card" style={{ padding: "16px 18px" }}>
          <small style={{ color: "var(--muted)", fontSize: 11.5 }}>Coût d&apos;acquisition</small>
          <div className="num" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{amount(props.totalCost)} FCFA</div>
        </article>
        <article className="card" style={{ padding: "16px 18px" }}>
          <small style={{ color: "var(--muted)", fontSize: 11.5 }}>Valeur nette comptable</small>
          <div className="num" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{amount(props.totalNet)} FCFA</div>
        </article>
        <article className="card" style={{ padding: "16px 18px" }}>
          <small style={{ color: "var(--muted)", fontSize: 11.5 }}>Immobilisations</small>
          <div className="num" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{props.assets.length}</div>
        </article>
      </section>

      <article className="card">
        <header className="card-head"><div><h2>Fiches immobilisations</h2><p>{props.assets.length} fiche(s)</p></div></header>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead>
              <tr><th>Code</th><th>Désignation</th><th>Agence</th><th>Acquisition</th><th className="num">Coût</th><th className="num">Amorti</th><th className="num">VNC</th><th className="num">Mensualité</th><th>État</th><th></th></tr>
            </thead>
            <tbody>
              {props.assets.map((a) => (
                <EditRow key={a.id} kind="fixedAsset" id={a.id}>
                  <td className="cell-strong num">{a.code}</td>
                  <td>
                    <span className="cell-strong" style={{ fontSize: 12.5 }}>{a.label}</span>
                    {a.category && <div className="cell-muted" style={{ fontSize: 11 }}>{a.category}</div>}
                  </td>
                  <td className="cell-muted" style={{ fontSize: 12 }}>{a.agencyCode}</td>
                  <td className="cell-muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{a.acquisitionDate}</td>
                  <td className="num">{amount(a.acquisitionCost)}</td>
                  <td className="num cell-muted">{amount(a.depreciated)}</td>
                  <td className="num cell-strong">{amount(a.netValue)}</td>
                  <td className="num cell-muted">{amount(a.monthly)}</td>
                  <td>
                    <span className={`pill ${a.isActive ? "green" : "gray"}`}><i />{a.isActive ? "Active" : "Inactive"}</span>
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6 }}>
                      {a.isActive && props.canEdit && (
                        <button className="btn btn-sm btn-secondary" onClick={() => runDepreciation(a.id)} disabled={pending} title="Amortir ce mois">{pending ? <Spinner size={12} /> : "Amortir"}</button>
                      )}
                      {props.canEdit && (
                        <button className="btn btn-sm btn-secondary" onClick={() => toggle(a)}>{a.isActive ? "Désactiver" : "Activer"}</button>
                      )}
                      {props.canEdit && <DeleteButton kind="fixedAsset" id={a.id} name={a.code} />}
                    </div>
                  </td>
                </EditRow>
              ))}
              {props.assets.length === 0 && (
                <tr><td colSpan={10} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune immobilisation enregistrée.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="tbl-foot" style={{ padding: "12px 0 0", color: "var(--muted)", fontSize: 11.5 }}>
          Amortissement linéaire : (coût − résiduel) ÷ durée. Chaque mensualité génère une écriture OD 681/28, une seule fois par mois.
        </div>
      </article>
    </div>
  );
}
