"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileImage, ImagePlus, Trash2 } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { fileToResizedDataUri } from "@/lib/image-resize";
import { saveBrandingAction } from "./actions";

interface Branding { logoUrl: string; headerImageUrl: string; documentHeader: string; documentFooter: string }

export function BrandingClient({ canEdit, company, initial }: {
  canEdit: boolean;
  company: { name: string; legal: string; contact: string };
  initial: Branding;
}) {
  const router = useRouter();
  const logoRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<Branding>(initial);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function pick(e: React.ChangeEvent<HTMLInputElement>, field: "logoUrl" | "headerImageUrl") {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null); setNotice(null);
    try {
      const uri = field === "logoUrl"
        ? await fileToResizedDataUri(file, { maxW: 400, maxH: 200, type: "image/png" })
        : await fileToResizedDataUri(file, { maxW: 1800, maxH: 360, type: file.type === "image/png" ? "image/png" : "image/jpeg", quality: 0.88 });
      setForm((f) => ({ ...f, [field]: uri }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image illisible.");
    }
  }

  function save() {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await saveBrandingAction({
        logoUrl: form.logoUrl || null,
        headerImageUrl: form.headerImageUrl || null,
        documentHeader: form.documentHeader,
        documentFooter: form.documentFooter,
      });
      if (!res.ok) setError(res.error ?? "Enregistrement impossible.");
      else { setNotice(res.message ?? "Enregistré."); router.refresh(); }
    });
  }

  const ta = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)", minHeight: 64 } as const;

  return (
    <div className="brand-grid">
      <section className="card">
        <header className="card-head"><div><h2>Éléments chargés</h2><p>PNG avec fond transparent recommandé pour le logo ; bannière au format paysage (ex. 1800 × 300 px).</p></div></header>
        <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {error && <p className="form-error" role="alert">{error}</p>}
          {notice && <p className="form-success" role="status">{notice}</p>}

          <div className="brand-slot">
            <div className="brand-thumb">
              {form.logoUrl
                ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={form.logoUrl} alt="Logo" />
                : <span>Aucun logo</span>}
            </div>
            <div className="brand-slot-copy">
              <b>Logo de l&apos;entreprise</b>
              <small>Affiché dans le bandeau de l&apos;application, sur les tickets de caisse et sur les documents sans bannière.</small>
              {canEdit && (
                <div className="brand-actions">
                  <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => pick(e, "logoUrl")} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => logoRef.current?.click()}><ImagePlus size={13} /> Charger le logo</button>
                  {form.logoUrl && <button type="button" className="btn btn-secondary btn-sm" style={{ color: "var(--red)" }} onClick={() => setForm((f) => ({ ...f, logoUrl: "" }))}><Trash2 size={13} /> Retirer</button>}
                </div>
              )}
            </div>
          </div>

          <div className="brand-slot">
            <div className="brand-thumb wide">
              {form.headerImageUrl
                ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={form.headerImageUrl} alt="En-tête" />
                : <span>Aucune bannière</span>}
            </div>
            <div className="brand-slot-copy">
              <b>Papier à en-tête (image)</b>
              <small>Si une bannière est chargée, elle remplace le bloc logo + raison sociale en haut des documents (scan de votre papier à en-tête officiel).</small>
              {canEdit && (
                <div className="brand-actions">
                  <input ref={bannerRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => pick(e, "headerImageUrl")} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => bannerRef.current?.click()}><FileImage size={13} /> Charger l&apos;en-tête</button>
                  {form.headerImageUrl && <button type="button" className="btn btn-secondary btn-sm" style={{ color: "var(--red)" }} onClick={() => setForm((f) => ({ ...f, headerImageUrl: "" }))}><Trash2 size={13} /> Retirer</button>}
                </div>
              )}
            </div>
          </div>

          <label className="field"><span>Texte d&apos;en-tête (sous le logo : activité, agréments, slogan…)</span>
            <textarea style={ta} value={form.documentHeader} disabled={!canEdit} onChange={(e) => setForm({ ...form, documentHeader: e.target.value })} placeholder="Ex. : Commerce général — Import / Export — Agrément N° …" />
          </label>
          <label className="field"><span>Pied de page (coordonnées bancaires, conditions, remerciements)</span>
            <textarea style={ta} value={form.documentFooter} disabled={!canEdit} onChange={(e) => setForm({ ...form, documentFooter: e.target.value })} placeholder="Ex. : Règlement par virement — BGFI Bank, RIB …" />
          </label>
          {canEdit && (
            <div><button className="btn btn-primary" onClick={save} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer le logo et l'en-tête"}</button></div>
          )}
        </div>
      </section>

      <section className="card">
        <header className="card-head"><div><h2>Aperçu d&apos;une facture</h2><p>Rendu approximatif du haut de page des documents générés.</p></div></header>
        <div className="card-body">
          <div className="brand-preview">
            {form.headerImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="brand-preview-banner" src={form.headerImageUrl} alt="" />
            ) : (
              <div className="brand-preview-head">
                {form.logoUrl
                  ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={form.logoUrl} alt="" />
                  : <span className="brand-mono">{company.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "AZ"}</span>}
                <div>
                  <b>{company.name || "Raison sociale"}</b>
                  <small>{company.legal || "Forme juridique · NIU · RCCM"}</small>
                  <small>{company.contact}</small>
                </div>
              </div>
            )}
            <div className="brand-preview-title"><span>FACTURE</span><em>FAC-2026-0001</em></div>
            {form.documentHeader && <p className="brand-preview-note">{form.documentHeader}</p>}
            <div className="brand-preview-lines"><i /><i /><i /><i style={{ width: "60%" }} /></div>
            {form.documentFooter && <p className="brand-preview-foot">{form.documentFooter}</p>}
          </div>
        </div>
      </section>
    </div>
  );
}
