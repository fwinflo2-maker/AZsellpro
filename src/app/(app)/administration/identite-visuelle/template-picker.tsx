"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Eye } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { Popup } from "@/components/popup";
import { TemplateThumb } from "@/components/template-thumb";
import { PDF_TEMPLATES, resolvePdfStyle } from "@/lib/pdf/pdf-templates";
import { savePdfTemplateAction } from "./actions";

/** Galerie des modèles de documents, avec aperçu PDF réel. */
export function TemplatePicker({ canEdit, companyName, logoUrl, initial }: {
  canEdit: boolean;
  companyName: string;
  logoUrl: string;
  initial: { id: string; color: string | null };
}) {
  const router = useRouter();
  const [id, setId] = useState(initial.id);
  const [color, setColor] = useState(initial.color ?? "");
  const [preview, setPreview] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const current = PDF_TEMPLATES.find((t) => t.id === id) ?? PDF_TEMPLATES[0];
  const dirty = id !== initial.id || (color || null) !== (initial.color ?? null);

  function save() {
    setMsg(null);
    startTransition(async () => {
      const res = await savePdfTemplateAction({ id, color: color || null });
      setMsg({ ok: res.ok, text: res.ok ? res.message ?? "Enregistré." : res.error ?? "Erreur." });
      if (res.ok) router.refresh();
    });
  }

  const previewUrl = (tid: string) => `/api/modeles-pdf/apercu?modele=${encodeURIComponent(tid)}${color ? `&couleur=${encodeURIComponent(color)}` : ""}`;

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Modèle des documents</h2>
          <p>{PDF_TEMPLATES.length} habillages pour vos factures, devis, avoirs, bons de commande et de livraison — PDF et impression.</p>
        </div>
      </header>
      <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="onb-gallery" style={{ maxHeight: "none" }}>
          {PDF_TEMPLATES.map((t) => (
            <div key={t.id} className={`onb-tpl${t.id === id ? " is-on" : ""}`}>
              <button type="button" className="onb-tpl-pick" disabled={!canEdit} onClick={() => setId(t.id)} aria-pressed={t.id === id}>
                <TemplateThumb style={resolvePdfStyle({ id: t.id, color: color || null })} name={companyName} logo={logoUrl} />
                <span className="onb-tpl-name">{t.id === id && <Check size={12} />} {t.name}</span>
                <small>{t.family} · {t.bestFor}</small>
              </button>
              <button type="button" className="onb-tpl-eye" onClick={() => setPreview(t.id)} title="Aperçu PDF"><Eye size={13} /> Aperçu</button>
            </div>
          ))}
        </div>
        <p className="onb-desc"><b>{current.name}</b> — {current.description}</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <span>Couleur de marque</span>
            <input type="color" disabled={!canEdit} value={color || resolvePdfStyle({ id }).brandFrom} onChange={(e) => setColor(e.target.value.toUpperCase())} />
          </label>
          {color && canEdit && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setColor("")}>Couleur du modèle</button>}
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={save} disabled={pending || !dirty} style={{ marginLeft: "auto" }}>
              {pending ? <><Spinner size={13} /> Enregistrement…</> : "Appliquer ce modèle"}
            </button>
          )}
        </div>
        {msg && <p className={msg.ok ? "form-success" : "form-error"} role="status">{msg.text}</p>}
      </div>
      {preview && (
        <Popup label="Aperçu du modèle" onClose={() => setPreview(null)} wide>
          <h3 style={{ margin: "0 0 8px" }}>Aperçu — {PDF_TEMPLATES.find((t) => t.id === preview)?.name}</h3>
          <iframe className="onb-pdf" src={previewUrl(preview)} title="Aperçu PDF" />
          {canEdit && (
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
              <button type="button" className="btn btn-primary" onClick={() => { setId(preview); setPreview(null); }}><Check size={14} /> Choisir ce modèle</button>
            </div>
          )}
        </Popup>
      )}
    </section>
  );
}
