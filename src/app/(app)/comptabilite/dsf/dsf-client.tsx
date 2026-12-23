"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock, Save } from "lucide-react";
import {
  addValidationAction,
  arreterLiasseAction,
  deleteMappingRuleAction,
  saveMappingRuleAction,
  saveNoteAction,
} from "./actions";
import { Spinner } from "@/components/spinner";

// ─── Arrêté de la liasse ────────────────────────────────────────────────────

export function ArreterButton({ fiscalYearId, disabledReason }: { fiscalYearId: string; disabledReason?: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <button
        className="btn btn-danger"
        disabled={pending || !!disabledReason}
        title={disabledReason ?? "Arrêter la liasse (fige les états, calcul de l’empreinte)"}
        onClick={async () => {
          if (!await askConfirm("Arrêter la liasse ? Les états seront figés et horodatés ; une version pro forma de l’exercice N-1 sera aussi créée.")) return;
          setError(null);
          startTransition(async () => {
            const res = await arreterLiasseAction(fiscalYearId);
            if (res.ok) { setDone(true); router.refresh(); }
            else setError(res.error ?? "Erreur.");
          });
        }}
      >
        <Lock size={14} /> {pending ? <><Spinner size={13} /> Arrêt en cours…</> : done ? "Liasse arrêtée" : "Arrêter la liasse"}
      </button>
      {disabledReason && <span style={{ fontSize: 11, color: "var(--muted)" }}>{disabledReason}</span>}
      {error && <span style={{ fontSize: 11, color: "var(--red, #e5484d)" }}>{error}</span>}
    </span>
  );
}

// ─── Formulaire de validation expert-comptable ──────────────────────────────

export function ValidationForm({ statementId }: { statementId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  return (
    <form
      className="card"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setError(null); setOk(false);
        startTransition(async () => {
          const res = await addValidationAction({
            statementId,
            expertName: String(fd.get("expertName") ?? ""),
            expertRole: String(fd.get("expertRole") ?? "") || undefined,
            status: fd.get("status") === "ECART" ? "ECART" : "VALIDE",
            findings: String(fd.get("findings") ?? "") || undefined,
          });
          if (res.ok) { setOk(true); (e.target as HTMLFormElement).reset(); router.refresh(); }
          else setError(res.error ?? "Erreur.");
        });
      }}
    >
      <header className="card-head">
        <div><h2>Signer la validation</h2><p>Validation par l’expert-comptable — tracée au journal d’audit.</p></div>
      </header>
      <div className="card-body" style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
            Nom de l’expert
            <input name="expertName" required placeholder="Ex. Awa Koné" style={inputStyle} />
          </label>
          <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
            Qualité
            <input name="expertRole" placeholder="Ex. Expert-comptable mémorialiste" style={inputStyle} />
          </label>
        </div>
        <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
          Décision
          <select name="status" style={inputStyle} defaultValue="VALIDE">
            <option value="VALIDE">Validé — états conformes</option>
            <option value="ECART">Écart constaté — voir commentaires</option>
          </select>
        </label>
        <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
          Écarts signalés / commentaires
          <textarea name="findings" rows={3} placeholder="Écarts constatés par rapport aux gabarits, points à corriger…" style={{ ...inputStyle, resize: "vertical" }} />
        </label>
        {error && <p className="form-error">{error}</p>}
        {ok && <p style={{ margin: 0, color: "var(--green)", fontSize: 12.5 }}>Validation enregistrée.</p>}
        <div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
            <Save size={13} /> {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer la validation"}
          </button>
        </div>
      </div>
    </form>
  );
}

// ─── Éditeur de notes annexes ───────────────────────────────────────────────

export interface NoteRow {
  id: string;
  ref: string;
  title: string;
  body: string | null;
  sortOrder: number;
  fiscalYearId: string | null;
}

export function NotesEditor({ notes, fiscalYearId }: { notes: NoteRow[]; fiscalYearId: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  function save(fd: FormData, id?: string) {
    setError(null);
    startTransition(async () => {
      const res = await saveNoteAction({
        id,
        fiscalYearId,
        ref: String(fd.get("ref") ?? ""),
        title: String(fd.get("title") ?? ""),
        body: String(fd.get("body") ?? ""),
        sortOrder: Number(fd.get("sortOrder") ?? 0),
      });
      if (res.ok) { setSavedId(id ?? "new"); router.refresh(); }
      else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {error && <p className="form-error">{error}</p>}
      {notes.map((n) => (
        <form
          key={n.id}
          className="card"
          onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget), n.id); }}
        >
          <header className="card-head">
            <div><h2>{n.ref} — {n.title}</h2><p>{n.fiscalYearId ? "Note de l’exercice" : "Note modèle (tous exercices)"}</p></div>
          </header>
          <div className="card-body" style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "110px 1fr 90px", gap: 10 }}>
              <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
                Réf.
                <input name="ref" defaultValue={n.ref} required style={inputStyle} />
              </label>
              <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
                Intitulé
                <input name="title" defaultValue={n.title} required style={inputStyle} />
              </label>
              <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
                Ordre
                <input name="sortOrder" type="number" defaultValue={n.sortOrder} style={inputStyle} />
              </label>
            </div>
            <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
              Contenu de la note
              <textarea name="body" rows={4} defaultValue={n.body ?? ""} placeholder="Rédiger le texte de la note annexe…" style={{ ...inputStyle, resize: "vertical" }} />
            </label>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
                <Save size={13} /> {pending ? <><Spinner size={13} /> …</> : "Enregistrer"}
              </button>
              {savedId === n.id && <span style={{ fontSize: 12, color: "var(--green)" }}>Enregistré.</span>}
            </div>
          </div>
        </form>
      ))}
      {notes.length === 0 && (
        <p style={{ color: "var(--muted)", fontSize: 13 }}>Aucune note. Le catalogue par défaut sera chargé à la première ouverture de la liasse.</p>
      )}
    </div>
  );
}

// ─── Éditeur de correspondances ─────────────────────────────────────────────

export interface MappingRow {
  id: string;
  accountCode: string;
  sheet: string;
  poste: string;
  sign: number;
  note: string | null;
}

const SHEET_OPTIONS = [
  { value: "BILAN_ACTIF", label: "Bilan — Actif" },
  { value: "BILAN_PASSIF", label: "Bilan — Passif" },
  { value: "COMPTE_RESULTAT", label: "Compte de résultat" },
  { value: "TRESORERIE", label: "Flux de trésorerie" },
];

export function MappingEditor({ rules }: { rules: MappingRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function act(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Erreur.");
      else router.refresh();
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {error && <p className="form-error">{error}</p>}

      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          act(() => saveMappingRuleAction({
            accountCode: String(fd.get("accountCode") ?? ""),
            sheet: String(fd.get("sheet") ?? ""),
            poste: String(fd.get("poste") ?? ""),
            sign: Number(fd.get("sign") ?? 1),
            note: String(fd.get("note") ?? "") || undefined,
          }));
          (e.target as HTMLFormElement).reset();
        }}
      >
        <header className="card-head"><div><h2>Nouvelle correspondance</h2><p>Préfixe de compte → poste d’un état. Le préfixe le plus long gagne ; « EXCL » exclut le compte.</p></div></header>
        <div className="card-body" style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr) auto", gap: 10, alignItems: "end" }}>
          <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
            Compte / préfixe
            <input name="accountCode" required placeholder="ex. 411, 44, 701" style={inputStyle} />
          </label>
          <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
            État
            <select name="sheet" style={inputStyle}>
              {SHEET_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
            Poste
            <input name="poste" required placeholder="ex. CRE, FIS, VTE, EXCL" style={inputStyle} />
          </label>
          <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
            Signe
            <select name="sign" style={inputStyle} defaultValue="1">
              <option value="1">Normal (+1)</option>
              <option value="-1">Inversé (−1)</option>
            </select>
          </label>
          <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
            Note
            <input name="note" placeholder="optionnel" style={inputStyle} />
          </label>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? <><Spinner size={13} /> Ajout…</> : <><Save size={13} /> Ajouter</>}</button>
        </div>
      </form>

      <section className="card">
        <header className="card-head">
          <div><h2>Règles en vigueur</h2><p>{rules.length} correspondance(s) — versionnées à chaque modification (audit).</p></div>
        </header>
        <div className="table-wrap" style={{ maxHeight: 520, overflowY: "auto" }}>
          <table className="tbl">
            <thead>
              <tr><th>Compte</th><th>État</th><th>Poste</th><th>Signe</th><th>Note</th><th></th></tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="cell-strong num">{r.accountCode}</td>
                  <td className="cell-muted" style={{ fontSize: 12 }}>{SHEET_OPTIONS.find((s) => s.value === r.sheet)?.label ?? r.sheet}</td>
                  <td><span className="pill blue"><i />{r.poste}</span></td>
                  <td className="num">{r.sign === -1 ? "−1" : "+1"}</td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>{r.note ?? "—"}</td>
                  <td>
                    <button
                      className="btn btn-sm btn-secondary"
                      disabled={pending}
                      onClick={() => act(() => deleteMappingRuleAction(r.id))}
                    >
                      {pending ? <Spinner size={12} /> : "Suppr."}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid var(--line)",
  background: "var(--surface)",
  font: "inherit",
  fontSize: 12.5,
};

// ─── Bouton d’impression / PDF ──────────────────────────────────────────────

export function PrintButton() {
  return (
    <button type="button" className="btn btn-primary no-print" onClick={() => window.print()}>
      Imprimer / Enregistrer en PDF
    </button>
  );
}
