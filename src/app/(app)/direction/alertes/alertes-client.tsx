"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { directionSaveAlertRuleAction } from "../actions";
import { Spinner } from "@/components/spinner";

interface Rule {
  code: string;
  label: string;
  hasThreshold: boolean;
  unit: string | null;
  enabled: boolean;
  threshold: number | null;
  overdueDays: number;
  severity: string;
  audience: string;
}

export function AlertesClient({ rules, canEdit }: { rules: Rule[]; canEdit: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function save(rule: Rule, form: HTMLFormElement) {
    setError(null); setNotice(null); setSaving(rule.code);
    const fd = new FormData(form);
    const thresholdRaw = String(fd.get("threshold") ?? "").trim();
    startTransition(async () => {
      const res = await directionSaveAlertRuleAction({
        code: rule.code,
        enabled: fd.get("enabled") === "on",
        threshold: thresholdRaw === "" ? null : Number(thresholdRaw.replace(/\s/g, "").replace(",", ".")),
        overdueDays: rule.code === "INVOICE_OVERDUE" ? Number(fd.get("overdueDays") ?? rule.overdueDays) : rule.overdueDays,
        severity: String(fd.get("severity") ?? rule.severity),
        audience: String(fd.get("audience") ?? rule.audience),
      });
      setSaving(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(`Règle « ${rule.label} » enregistrée.`); router.refresh(); }
    });
  }

  return (
    <section className="card">
      <header className="card-head">
        <div><h2>Paramétrage des règles</h2><p>{canEdit ? "Modifiable selon vos droits." : "Lecture seule."}</p></div>
      </header>
      {error && <p className="form-error" style={{ margin: "0 18px 12px" }}>{error}</p>}
      {notice && <p style={{ margin: "0 18px 12px", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}
      <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {rules.map((rule) => (
          <form key={rule.code} onSubmit={(e) => { e.preventDefault(); save(rule, e.currentTarget); }}
            style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10, alignItems: "end", paddingBottom: 14, borderBottom: "1px solid var(--line, #eef1f6)" }}>
            <div>
              <div className="cell-strong" style={{ fontSize: 13 }}>{rule.label}</div>
              <small className="cell-muted">{rule.code}{rule.unit ? ` · seuil en ${rule.unit}` : ""}</small>
            </div>
            <label className="field"><span>Activée</span>
              <select name="enabled" defaultValue={rule.enabled ? "on" : "off"} disabled={!canEdit}>
                <option value="on">Oui</option><option value="off">Non</option>
              </select></label>
            {rule.hasThreshold && (
              <label className="field"><span>Seuil {rule.unit ? `(${rule.unit})` : ""}</span>
                <input name="threshold" type="number" step="any" defaultValue={rule.threshold ?? ""} disabled={!canEdit} placeholder="ex. 1000000" /></label>
            )}
            {rule.code === "INVOICE_OVERDUE" && (
              <label className="field"><span>Retard (jours)</span>
                <input name="overdueDays" type="number" min={0} defaultValue={rule.overdueDays} disabled={!canEdit} /></label>
            )}
            <label className="field"><span>Niveau</span>
              <select name="severity" defaultValue={rule.severity} disabled={!canEdit}>
                <option value="INFO">Info</option><option value="WARNING">Avertissement</option><option value="CRITICAL">Critique</option>
              </select></label>
            <label className="field"><span>Destinataires (rôles, vide = direction)</span>
              <input name="audience" defaultValue={rule.audience} disabled={!canEdit} placeholder="ex. Administrateur" /></label>
            {canEdit && (
              <div><button className="btn btn-primary btn-sm" type="submit" disabled={saving === rule.code}>{saving === rule.code ? <><Spinner size={12} /> …</> : "Enregistrer"}</button></div>
            )}
          </form>
        ))}
      </div>
    </section>
  );
}
