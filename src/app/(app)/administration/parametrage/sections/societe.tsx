"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Trash2 } from "lucide-react";
import { saveCompanyAction } from "../actions";
import { Spinner } from "@/components/spinner";

interface CompanyForm {
  name: string; legalForm: string; taxId: string; rccm: string;
  shareCapital: string; address: string; phone: string; email: string;
  country: string; currency: string; logoUrl: string;
  documentHeader: string; documentFooter: string; quoteLabel: string;
}

function fileToResizedDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Impossible de lire le fichier."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Format d'image non pris en charge."));
      img.onload = () => {
        const maxW = 360;
        const maxH = 180;
        const scale = Math.min(1, maxW / img.width, maxH / img.height);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Canvas indisponible."));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png"));
      };
      img.src = String(reader.result ?? "");
    };
    reader.readAsDataURL(file);
  });
}

export function SocieteSection({ company, canEdit }: { company: CompanyForm | null; canEdit: boolean }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<CompanyForm>(company ?? {
    name: "", legalForm: "", taxId: "", rccm: "", shareCapital: "", address: "",
    phone: "", email: "", country: "CG", currency: "XAF", logoUrl: "",
    documentHeader: "", documentFooter: "", quoteLabel: "DEVIS / FACTURE PROFORMA",
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const set = (k: keyof CompanyForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function onPickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.size > 5 * 1024 * 1024) {
      setError("Le logo ne doit pas dépasser 5 Mo.");
      return;
    }
    try {
      const dataUri = await fileToResizedDataUri(file);
      setForm((f) => ({ ...f, logoUrl: dataUri }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de charger ce logo.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await saveCompanyAction({
        name: form.name, legalForm: form.legalForm || undefined, taxId: form.taxId || undefined,
        rccm: form.rccm || undefined,
        shareCapital: form.shareCapital ? Number(form.shareCapital.replace(/\s/g, "").replace(",", ".")) : null,
        address: form.address || undefined, phone: form.phone || undefined, email: form.email || undefined,
        country: form.country, currency: form.currency, logoUrl: form.logoUrl || undefined,
        documentHeader: form.documentHeader,
        documentFooter: form.documentFooter,
        quoteLabel: form.quoteLabel,
      });
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(res.message ?? "Enregistré."); router.refresh(); }
    });
  }

  const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" };

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Identité de l&apos;entreprise, logo &amp; en-tête des documents</h2>
          <p>Ces informations, le logo et l&apos;en-tête apparaissent automatiquement sur toutes les factures, devis, proformas, bons et PDF.</p>
        </div>
        {!canEdit && <span className="pill gray"><i />Lecture seule</span>}
      </header>
      <form onSubmit={submit} className="card-body" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {error && <p className="form-error">{error}</p>}
        {notice && <p style={{ color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

        {/* Logo + Aperçu en-tête en direct */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
            gap: 16,
            padding: 14,
            borderRadius: 12,
            background: "var(--canvas)",
            border: "1px solid var(--line)",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--ink)" }}>Logo de l&apos;entreprise</div>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div
                style={{
                  width: 82,
                  height: 62,
                  borderRadius: 10,
                  border: "1px solid var(--line)",
                  background: "#fff",
                  display: "grid",
                  placeItems: "center",
                  overflow: "hidden",
                  flexShrink: 0,
                }}
              >
                {form.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={form.logoUrl} alt="Logo entreprise" style={{ maxWidth: "90%", maxHeight: "90%", objectFit: "contain" }} />
                ) : (
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>Aucun logo</span>
                )}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
                {canEdit && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      onChange={onPickLogo}
                      style={{ display: "none" }}
                    />
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
                      <ImagePlus size={13} /> Importer un logo
                    </button>
                    {form.logoUrl && (
                      <button type="button" className="btn btn-secondary btn-sm" style={{ color: "var(--red)" }} onClick={() => setForm((f) => ({ ...f, logoUrl: "" }))}>
                        <Trash2 size={13} /> Retirer
                      </button>
                    )}
                  </div>
                )}
                <input
                  style={{ ...input, fontSize: 11.5, padding: "6px 9px" }}
                  value={form.logoUrl}
                  onChange={set("logoUrl")}
                  placeholder="Ou coller une URL https://… / data:image/png;base64,…"
                  disabled={!canEdit}
                />
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--ink)" }}>Aperçu sur facture / devis / proforma</div>
            <div
              style={{
                background: "#fff",
                border: "1px solid #cbd5e1",
                borderRadius: 10,
                padding: "12px 14px",
                color: "#0f172a",
                fontSize: 11.5,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  {form.logoUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={form.logoUrl} alt="" style={{ width: 40, height: 34, objectFit: "contain" }} />
                  )}
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 13 }}>{form.name || "Raison sociale"}</div>
                    <div style={{ fontSize: 10, color: "#64748b" }}>
                      {[form.legalForm, form.taxId && `NIU : ${form.taxId}`, form.rccm && `RCCM : ${form.rccm}`].filter(Boolean).join(" · ") || "Identifiants légaux"}
                    </div>
                    {(form.address || form.phone) && (
                      <div style={{ fontSize: 10, color: "#64748b" }}>
                        {[form.address, form.phone].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                </div>
                <span style={{ fontSize: 10, fontWeight: 800, color: "#4338ca", background: "#eef2ff", padding: "3px 8px", borderRadius: 6 }}>
                  {form.quoteLabel || "DEVIS / PROFORMA"}
                </span>
              </div>
              {form.documentHeader && (
                <div style={{ marginTop: 8, paddingTop: 6, borderTop: "1px dashed #cbd5e1", fontSize: 10.5, color: "#334155" }}>
                  {form.documentHeader}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="form-grid-2">
          <label className="field"><span>Raison sociale *</span><input style={input} value={form.name} onChange={set("name")} required disabled={!canEdit} /></label>
          <label className="field"><span>Forme juridique</span>
            <select style={input} value={form.legalForm} onChange={set("legalForm")} disabled={!canEdit}>
              <option value="">—</option><option value="SA">SA</option><option value="SARL">SARL</option>
              <option value="SUARL">SUARL</option><option value="SAS">SAS</option><option value="GIE">GIE</option>
              <option value="AUTRE">Autre</option>
            </select></label>
          <label className="field"><span>Identifiant fiscal (NCC / NIU)</span><input style={input} value={form.taxId} onChange={set("taxId")} disabled={!canEdit} /></label>
          <label className="field"><span>RCCM</span><input style={input} value={form.rccm} onChange={set("rccm")} disabled={!canEdit} /></label>
          <label className="field"><span>Capital social (FCFA)</span><input style={input} value={form.shareCapital} onChange={set("shareCapital")} inputMode="decimal" disabled={!canEdit} /></label>
          <label className="field"><span>Pays</span><input style={input} value={form.country} onChange={set("country")} maxLength={2} disabled={!canEdit} /></label>
          <label className="field"><span>Devise principale</span><input style={input} value={form.currency} onChange={set("currency")} maxLength={3} disabled={!canEdit} /></label>
          <label className="field"><span>Téléphone</span><input style={input} value={form.phone} onChange={set("phone")} disabled={!canEdit} /></label>
          <label className="field"><span>Email</span><input style={input} value={form.email} onChange={set("email")} type="email" disabled={!canEdit} /></label>
          <label className="field"><span>Intitulé des devis / proformas</span>
            <select style={input} value={form.quoteLabel} onChange={set("quoteLabel")} disabled={!canEdit}>
              <option value="DEVIS / FACTURE PROFORMA">DEVIS / FACTURE PROFORMA</option>
              <option value="FACTURE PROFORMA">FACTURE PROFORMA</option>
              <option value="DEVIS">DEVIS</option>
            </select>
          </label>
        </div>
        <label className="field"><span>Adresse</span><input style={input} value={form.address} onChange={set("address")} disabled={!canEdit} /></label>
        <label className="field">
          <span>En-tête des factures, devis &amp; proformas (texte affiché sous le logo sur tous les documents)</span>
          <textarea
            style={{ ...input, minHeight: 68 }}
            value={form.documentHeader}
            onChange={set("documentHeader")}
            placeholder="Ex. : Commerce général — Import / Export — Agrément N° …"
            disabled={!canEdit}
          />
        </label>
        <label className="field">
          <span>Pied de page par défaut des documents (mentions bancaires, remerciements, conditions)</span>
          <textarea
            style={{ ...input, minHeight: 58 }}
            value={form.documentFooter}
            onChange={set("documentFooter")}
            placeholder="Ex. : Merci pour votre confiance — Tout règlement par virement sur BGFI Bank…"
            disabled={!canEdit}
          />
        </label>

        {canEdit && (
          <div>
            <button className="btn btn-primary" type="submit" disabled={pending}>
              {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer la société, le logo et l'en-tête"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
