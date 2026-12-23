"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck, RefreshCw, Save } from "lucide-react";
import { Window, Flash, Stat, StatRow, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { certifyDocumentAction, saveSfecConfigAction } from "./actions";

interface Row {
  id: string; reference: string; type: string; date: string; total: number; customer: string;
  status: "certified" | "error" | "pending"; code: string | null; certifiedAt: string | null;
  error: string | null; details: string[]; env: "sandbox" | "production" | null;
}

export function SfecWindow(props: {
  config: { enabled: boolean; env: "sandbox" | "production"; autoCertify: boolean; hasKey: boolean; keyHint: string };
  canConfigure: boolean;
  canCertify: boolean;
  rows: Row[];
  counts: { certified: number; error: number; pending: number };
  filter: string;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(props.config.enabled);
  const [env, setEnv] = useState(props.config.env);
  const [auto, setAuto] = useState(props.config.autoCertify);
  const [apiKey, setApiKey] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function saveConfig(e: FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    if (env === "production" && !await askConfirm("Passer en PRODUCTION : chaque facture validée sera transmise à la DGID avec valeur fiscale. Confirmer ?")) return;
    startTransition(async () => {
      const res = await saveSfecConfigAction({ enabled, env, autoCertify: auto, apiKey: apiKey || undefined });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setApiKey("");
      setNotice("Configuration SFEC enregistrée.");
      router.refresh();
    });
  }

  function certify(r: Row) {
    setError(null); setNotice(null); setBusy(r.id);
    startTransition(async () => {
      const res = await certifyDocumentAction(r.id);
      setBusy(null);
      if (!res.ok) setError(`${r.reference} : ${res.error}`);
      else setNotice(`${r.reference} : ${res.message}`);
      router.refresh();
    });
  }

  async function certifyAll() {
    const todo = props.rows.filter((r) => r.status !== "certified");
    // Factures d'abord : un avoir exige sa facture d'origine certifiée.
    todo.sort((a, b) => (a.type === b.type ? a.date.localeCompare(b.date) : a.type === "INVOICE" ? -1 : 1));
    setError(null); setNotice(null);
    let ok = 0, ko = 0;
    for (const r of todo) {
      setBusy(r.id);
      const res = await certifyDocumentAction(r.id);
      if (res.ok) ok++; else ko++;
    }
    setBusy(null);
    setNotice(`${ok} document(s) certifié(s)${ko ? `, ${ko} en échec` : ""}.`);
    router.refresh();
  }

  const tab = (key: string, label: string) => (
    <Link className={`btn btn-sm ${props.filter === key ? "btn-primary" : "btn-secondary"}`} href={`/facturation-certifiee?statut=${key}`}>{label}</Link>
  );

  return (
    <Window domain="ventes" eyebrow="Fiscalité · République du Congo" title="Facturation électronique certifiée (SFEC)"
      subtitle="Certification des factures et avoirs auprès de la DGID (décret n° 2026-101) : signature, code et QR code imprimés sur la facture."
      icon={BadgeCheck}>
      <Flash notice={notice} error={error} />
      {!props.config.enabled && (
        <p className="form-error" style={{ margin: 0 }}>
          Certification désactivée : les factures validées ne sont pas transmises à la DGID. Les entreprises concernées encourent les sanctions prévues depuis l&apos;entrée en vigueur du SFEC.
        </p>
      )}
      {props.config.enabled && props.config.env === "sandbox" && (
        <p className="win-notice" style={{ margin: 0 }}>Mode TEST (sandbox) : les certifications n&apos;ont aucune valeur fiscale. Passez en production après homologation DGID / ANSSI.</p>
      )}

      <StatRow>
        <Stat label="Certifiés" value={props.counts.certified} tone="green" />
        <Stat label="À certifier" value={props.counts.pending} tone={props.counts.pending ? "amber" : undefined} />
        <Stat label="En échec" value={props.counts.error} tone={props.counts.error ? "red" : undefined} />
        <Stat label="Environnement" value={props.config.enabled ? (props.config.env === "production" ? "Production" : "Test") : "Inactif"} tone={props.config.env === "production" && props.config.enabled ? "accent" : undefined} />
      </StatRow>

      <div className={props.canConfigure ? "win-split" : undefined}>
        {props.canConfigure && (
          <form className="card win-form" onSubmit={saveConfig}>
            <header className="card-head"><div><h2>Connexion à l&apos;API SFEC</h2><p>Canal « API (ERP) » — clé fournie par la DGID sur le portail e-Facture.</p></div></header>
            <div className="card-body" style={{ display: "grid", gap: 10 }}>
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Activer la certification SFEC</label>
              <label className="field" style={{ margin: 0 }}><span>Environnement</span>
                <select style={fieldInput} value={env} onChange={(e) => setEnv(e.target.value as "sandbox" | "production")}>
                  <option value="sandbox">Test — sandbox.api.sfec.gouv.cg</option>
                  <option value="production">Production — api.sfec.gouv.cg</option>
                </select>
              </label>
              <label className="field" style={{ margin: 0 }}><span>Clé API (X-API-Key){props.config.hasKey ? ` — enregistrée ${props.config.keyHint}` : ""}</span>
                <input style={fieldInput} type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={props.config.hasKey ? "Laisser vide pour conserver" : "Coller la clé fournie par la DGID"} />
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Certifier automatiquement à la validation</label>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "var(--muted)", display: "grid", gap: 3 }}>
                <li>Créez une demande d&apos;intégration « API (ERP) » sur le portail e-Facture (sfec.gouv.cg).</li>
                <li>Testez en sandbox avec la clé de test.</li>
                <li>Après homologation DGID / ANSSI, saisissez la clé de production.</li>
                <li>Renseignez le NIU de la société (Paramétrage → Société) et celui des clients entreprises (fiche client).</li>
              </ol>
            </div>
            <footer className="win-form-foot">
              <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? <Spinner /> : <Save size={14} />} Enregistrer</button>
            </footer>
          </form>
        )}

        <section className="card">
          <header className="card-head" style={{ flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{tab("a-certifier", "À certifier")}{tab("erreur", "En échec")}{tab("certifie", "Certifiés")}{tab("tous", "Tous")}</div>
            {props.canCertify && props.config.enabled && props.rows.some((r) => r.status !== "certified") && (
              <button className="btn btn-primary btn-sm" type="button" disabled={!!busy} onClick={certifyAll}><RefreshCw size={13} /> Tout certifier</button>
            )}
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Document</th><th>Date</th><th>Client</th><th className="num">Total</th><th>Certification</th><th /></tr></thead>
              <tbody>
                {props.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="cell-strong"><Link href={`/documents/${r.id}`}>{r.type === "CREDIT_NOTE" ? "Avoir" : "Facture"} {r.reference}</Link></td>
                    <td className="cell-muted">{dateFr(r.date)}</td>
                    <td>{r.customer}</td>
                    <td className="num">{amount(r.total)}</td>
                    <td style={{ fontSize: 12 }}>
                      {r.status === "certified" && <><span className="pill green"><i />Certifié{r.env === "sandbox" ? " (test)" : ""}</span> <b className="num">{r.code}</b>{r.certifiedAt && <div className="cell-muted">{dateFr(r.certifiedAt.slice(0, 10))}</div>}</>}
                      {r.status === "pending" && <span className="pill amber"><i />À certifier</span>}
                      {r.status === "error" && (
                        <>
                          <span className="pill red"><i />Échec</span>
                          <div style={{ color: "var(--red)", maxWidth: 360 }}>{r.error}</div>
                          {r.details.map((d, i) => <div key={i} className="cell-muted">• {d}</div>)}
                        </>
                      )}
                    </td>
                    <td>
                      {props.canCertify && props.config.enabled && r.status !== "certified" && (
                        <button className="btn btn-secondary btn-sm" type="button" disabled={!!busy || pending} onClick={() => certify(r)}>
                          {busy === r.id ? <Spinner /> : <RefreshCw size={13} />} Certifier
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {props.rows.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun document.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}
