"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { Building2, Check, ChevronLeft, ChevronRight, Eye, FileText, ImagePlus, Palette, Sparkles, Store, Trash2 } from "lucide-react";
import { fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { Popup } from "@/components/popup";
import { fileToResizedDataUri } from "@/lib/image-resize";
import { PDF_TEMPLATES, resolvePdfStyle } from "@/lib/pdf/pdf-templates";
import { TemplateThumb, initialsOf } from "@/components/template-thumb";
import { ONBOARDING_SECTORS } from "@/lib/onboarding-sectors";
import { completeCompanySetupAction, type CompanySetupInput } from "./company-setup-actions";

const EMPTY: CompanySetupInput = {
  name: "", legalForm: "", taxId: "", rccm: "", shareCapital: "", address: "", phone: "", email: "", agencyName: "",
  sector: "", logoUrl: "", templateId: "signature", brandColor: "", documentFooter: "", centimes: false,
};

const STEPS = [
  { label: "Entreprise", icon: Building2 },
  { label: "Activité", icon: Store },
  { label: "Identité", icon: Palette },
  { label: "Modèle PDF", icon: FileText },
  { label: "Finalisation", icon: Sparkles },
] as const;

const SWATCHES = ["#C2410C", "#0B2E59", "#047857", "#4C1D95", "#0E7490", "#881337", "#111827", "#B45309", "#DB2777", "#2563EB"];

/** Première connexion de l'administrateur : assistant de configuration de l'entreprise. */
export function CompanySetup({ needsAgency }: { needsAgency: boolean }) {
  const [form, setForm] = useState<CompanySetupInput>(EMPTY);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<{ id: string; url: string | null; loading: boolean } | null>(null);
  const [footerTouched, setFooterTouched] = useState(false);
  const logoRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof CompanySetupInput>(k: K, v: CompanySetupInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const field = (k: "name" | "legalForm" | "taxId" | "rccm" | "shareCapital" | "address" | "phone" | "email" | "agencyName") => ({
    style: fieldInput,
    value: form[k],
    onChange: (e: { target: { value: string } }) => set(k, e.target.value),
  });

  // Pied de page des documents proposé d'après les informations saisies (tant que l'admin ne l'a pas réécrit).
  const suggestedFooter = useMemo(() => {
    const bits = [
      form.name && `${form.name}${form.legalForm ? ` ${form.legalForm}` : ""}`,
      form.shareCapital && `au capital de ${form.shareCapital} FCFA`,
      form.rccm && `RCCM ${form.rccm}`,
      form.taxId && `NIU ${form.taxId}`,
    ].filter(Boolean);
    return bits.length ? `${bits.join(" — ")}. Merci de votre confiance.` : "Merci de votre confiance.";
  }, [form.name, form.legalForm, form.shareCapital, form.rccm, form.taxId]);
  const footer = footerTouched ? form.documentFooter ?? "" : suggestedFooter;

  // Libère les aperçus PDF générés.
  useEffect(() => () => { if (preview?.url) URL.revokeObjectURL(preview.url); }, [preview?.url]);

  function validate(s: number): string | null {
    if (s === 0) {
      if (!form.name.trim()) return "La raison sociale est obligatoire.";
      if (needsAgency && !form.agencyName.trim()) return "Indiquez le nom de votre première agence ou boutique.";
    }
    return null;
  }

  function go(next: number) {
    if (next > step) {
      for (let s = step; s < next; s++) {
        const err = validate(s);
        if (err) { setError(err); setStep(s); return; }
      }
    }
    setError(null);
    setStep(Math.max(0, Math.min(STEPS.length - 1, next)));
  }

  function pickSector(id: string) {
    const sector = ONBOARDING_SECTORS.find((s) => s.id === id);
    setForm((f) => ({ ...f, sector: id, templateId: sector?.template ?? f.templateId }));
  }

  async function pickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      set("logoUrl", await fileToResizedDataUri(file, { maxW: 400, maxH: 200, type: "image/png" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image illisible.");
    }
  }

  async function openPreview(id: string) {
    if (preview?.url) URL.revokeObjectURL(preview.url);
    setPreview({ id, url: null, loading: true });
    try {
      const res = await fetch("/api/modeles-pdf/apercu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modele: id, couleur: form.brandColor || null, nom: form.name, logo: form.logoUrl || null }),
      });
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      setPreview({ id, url: URL.createObjectURL(blob), loading: false });
    } catch {
      setPreview(null);
      setError("L'aperçu n'a pas pu être généré. Réessayez.");
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (step < STEPS.length - 1) return go(step + 1);
    const err = validate(0);
    if (err) { setError(err); setStep(0); return; }
    setError(null);
    startTransition(async () => {
      const res = await completeCompanySetupAction({ ...form, documentFooter: footer });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      window.location.assign("/espace");
    });
  }

  const sector = ONBOARDING_SECTORS.find((s) => s.id === form.sector) ?? null;
  const template = PDF_TEMPLATES.find((t) => t.id === form.templateId) ?? PDF_TEMPLATES[0];
  const choice = { id: template.id, color: form.brandColor || null };

  return (
    <form onSubmit={submit} className="onb">
      <ol className="onb-steps" aria-label="Étapes">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          return (
            <li key={s.label} className={i === step ? "is-current" : i < step ? "is-done" : ""}>
              <button type="button" onClick={() => go(i)} aria-current={i === step ? "step" : undefined}>
                <span className="onb-dot">{i < step ? <Check size={13} /> : <Icon size={13} />}</span>
                <span className="onb-step-label">{s.label}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {step === 0 && (
        <div className="form-grid-2">
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Raison sociale *</span><input {...field("name")} required autoFocus /></label>
          <label className="field"><span>Forme juridique</span>
            <select {...field("legalForm")}>
              <option value="">—</option><option>SA</option><option>SARL</option><option>SAS</option><option>SARLU</option><option>SNC</option><option>GIE</option><option value="EI">Entreprise individuelle</option>
            </select>
          </label>
          <label className="field"><span>NIU (n° fiscal)</span><input {...field("taxId")} /></label>
          <label className="field"><span>RCCM</span><input {...field("rccm")} /></label>
          <label className="field"><span>Capital social (FCFA)</span><input {...field("shareCapital")} inputMode="decimal" placeholder="Ex. 1 000 000" /></label>
          <label className="field"><span>Téléphone</span><input {...field("phone")} /></label>
          <label className="field"><span>Email de la société</span><input {...field("email")} type="email" /></label>
          {needsAgency && <label className="field"><span>Première agence / boutique *</span><input {...field("agencyName")} required /></label>}
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Adresse</span><input {...field("address")} /></label>
        </div>
      )}

      {step === 1 && (
        <>
          <p className="onb-lead">Votre secteur prépare vos <b>catégories d&apos;articles</b> et suggère un modèle de documents adapté.</p>
          <div className="onb-sectors">
            {ONBOARDING_SECTORS.map((s) => (
              <button type="button" key={s.id} className={`onb-sector${form.sector === s.id ? " is-on" : ""}`} onClick={() => pickSector(s.id)} aria-pressed={form.sector === s.id}>
                <b>{s.label}</b>
                <small>{s.hint}</small>
              </button>
            ))}
          </div>
          {sector && sector.categories.length > 0 && (
            <div className="onb-chips" aria-label="Catégories créées">
              <span>Catégories créées :</span>
              {sector.categories.map((c) => <em key={c}>{c}</em>)}
            </div>
          )}
        </>
      )}

      {step === 2 && (
        <div className="onb-identity">
          <div>
            <p className="onb-lead">Votre logo est détouré automatiquement et imprimé sur toutes vos factures, devis et bons.</p>
            <div className="onb-logo">
              {form.logoUrl
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={form.logoUrl} alt="Logo" />
                : <span>{initialsOf(form.name) || "AZ"}</span>}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pickLogo} />
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => logoRef.current?.click()}><ImagePlus size={13} /> {form.logoUrl ? "Changer" : "Importer le logo"}</button>
              {form.logoUrl && <button type="button" className="btn btn-secondary btn-sm" onClick={() => set("logoUrl", "")}><Trash2 size={13} /> Retirer</button>}
            </div>
          </div>
          <div>
            <p className="onb-lead">Couleur de marque <small>(facultatif — sinon celle du modèle)</small></p>
            <div className="onb-swatches">
              <button type="button" className={`onb-swatch is-auto${!form.brandColor ? " is-on" : ""}`} onClick={() => set("brandColor", "")} title="Couleur du modèle">Auto</button>
              {SWATCHES.map((c) => (
                <button type="button" key={c} className={`onb-swatch${form.brandColor === c ? " is-on" : ""}`} style={{ background: c }} onClick={() => set("brandColor", c)} aria-label={`Couleur ${c}`} />
              ))}
              <label className="onb-swatch is-custom" title="Couleur personnalisée">
                <input type="color" value={form.brandColor || "#C2410C"} onChange={(e) => set("brandColor", e.target.value.toUpperCase())} />
              </label>
            </div>
            <div style={{ marginTop: 14 }}>
              <TemplateThumb style={resolvePdfStyle(choice)} name={form.name} logo={form.logoUrl ?? ""} large />
            </div>
          </div>
        </div>
      )}

      {step === 3 && (
        <>
          <p className="onb-lead">
            Choisissez l&apos;habillage de vos documents commerciaux — {PDF_TEMPLATES.length} modèles en 3 familles.
            {" "}<b>Aperçu</b> génère une vraie facture PDF avec votre nom{form.logoUrl ? " et votre logo" : ""}.
          </p>
          <div className="onb-gallery">
            {PDF_TEMPLATES.map((t) => {
              const on = t.id === form.templateId;
              return (
                <div key={t.id} className={`onb-tpl${on ? " is-on" : ""}`}>
                  <button type="button" className="onb-tpl-pick" onClick={() => set("templateId", t.id)} aria-pressed={on}>
                    <TemplateThumb style={resolvePdfStyle({ id: t.id, color: form.brandColor || null })} name={form.name} logo={form.logoUrl ?? ""} />
                    <span className="onb-tpl-name">{on && <Check size={12} />} {t.name}</span>
                    <small>{t.family}{sector?.template === t.id ? " · suggéré" : ""}</small>
                  </button>
                  <button type="button" className="onb-tpl-eye" onClick={() => openPreview(t.id)} title="Aperçu PDF"><Eye size={13} /> Aperçu</button>
                </div>
              );
            })}
          </div>
          <p className="onb-desc"><b>{template.name}</b> — {template.description} <i>Idéal pour : {template.bestFor}.</i></p>
        </>
      )}

      {step === 4 && (
        <div className="onb-final">
          <label className="field">
            <span>Mention en bas de vos documents</span>
            <textarea style={{ ...fieldInput, minHeight: 64 }} value={footer} onChange={(e) => { setFooterTouched(true); set("documentFooter", e.target.value); }} />
          </label>
          <label className="onb-toggle">
            <input type="checkbox" checked={!!form.centimes} onChange={(e) => set("centimes", e.target.checked)} />
            <span><b>Centimes additionnels (Congo)</b><small>5 % de la TVA ajoutés aux ventes — modifiable ensuite dans Fiscalité.</small></span>
          </label>
          <div className="onb-recap">
            <div className="onb-recap-thumb"><TemplateThumb style={resolvePdfStyle(choice)} name={form.name} logo={form.logoUrl ?? ""} large /></div>
            <ul>
              <li><Check size={13} /> <b>{form.name || "—"}</b>{form.legalForm ? ` · ${form.legalForm}` : ""}</li>
              {needsAgency && <li><Check size={13} /> Agence « {form.agencyName || "—"} » avec sa caisse CA-01</li>}
              <li><Check size={13} /> {sector ? `${sector.label} : ${sector.categories.length} catégorie(s) d'articles` : "Aucun secteur choisi"}</li>
              <li><Check size={13} /> Logo {form.logoUrl ? "importé" : "non défini (initiales)"}</li>
              <li><Check size={13} /> Modèle « {template.name} »{form.brandColor ? ` en ${form.brandColor}` : ""}</li>
              <li><Check size={13} /> Centimes additionnels {form.centimes ? "activés" : "désactivés"}</li>
            </ul>
          </div>
        </div>
      )}

      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="onb-nav">
        {step > 0
          ? <button type="button" className="btn btn-secondary" onClick={() => go(step - 1)}><ChevronLeft size={14} /> Retour</button>
          : <span />}
        <span className="onb-count">Étape {step + 1} / {STEPS.length}</span>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {step < STEPS.length - 1
            ? <>Continuer <ChevronRight size={14} /></>
            : pending ? <><Spinner size={13} /> Ouverture…</> : <>Ouvrir mon espace <Sparkles size={14} /></>}
        </button>
      </div>

      {preview && (
        <Popup label="Aperçu du modèle" onClose={() => setPreview(null)} wide>
          <h3 style={{ margin: "0 0 8px" }}>Aperçu — {PDF_TEMPLATES.find((t) => t.id === preview.id)?.name}</h3>
          {preview.loading || !preview.url
            ? <div className="onb-pdf onb-pdf-loading"><Spinner size={18} /> Génération du PDF…</div>
            : <iframe className="onb-pdf" src={preview.url} title="Aperçu PDF" />}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setPreview(null)}>Fermer</button>
            <button type="button" className="btn btn-primary" onClick={() => { set("templateId", preview.id); setPreview(null); }}><Check size={14} /> Choisir ce modèle</button>
          </div>
        </Popup>
      )}
    </form>
  );
}
