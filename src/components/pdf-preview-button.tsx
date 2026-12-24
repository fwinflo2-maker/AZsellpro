"use client";

// Bouton « Aperçu PDF » + visionneuse par-dessus la page : le document est
// consulté dans la page, avec téléchargement et impression depuis l'aperçu.

import { useEffect, useRef, useState } from "react";
import { Download, FileText, Printer, X } from "lucide-react";

export function PdfPreviewButton({ url, title, className, label = "Aperçu PDF", defaultOpen = false }: { url: string; title: string; className?: string; label?: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const ref = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // Sans lecteur PDF intégré (application de bureau, téléphone), le cadre resterait blanc.
  const noViewer = open && typeof navigator !== "undefined" && navigator.pdfViewerEnabled === false;
  useEffect(() => {
    if (open && ref.current && !ref.current.open) ref.current.showModal();
  }, [open]);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}><FileText size={14} /> {label}</button>
      {open && (
        <dialog ref={ref} className="doc-preview" onClose={() => setOpen(false)} aria-label={`Aperçu PDF — ${title}`}>
          <header>
            <b>Aperçu PDF — {title}</b>
            <span>
              {!noViewer && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { try { frame.current?.contentWindow?.print(); } catch { /* le lecteur PDF du navigateur bloque parfois */ } }}><Printer size={13} /> Imprimer</button>}
              <a className="btn btn-secondary btn-sm" href={url} download><Download size={13} /> Télécharger</a>
              <button type="button" className="icon-btn" onClick={() => ref.current?.close()} aria-label="Fermer l'aperçu"><X size={15} /></button>
            </span>
          </header>
          {noViewer ? (
            <div style={{ padding: 32, textAlign: "center" }}>
              <p>Cet appareil ne peut pas afficher un PDF dans l&apos;application.</p>
              <p><a className="btn btn-primary" href={url} download><Download size={14} /> Télécharger le PDF</a></p>
              <p style={{ color: "var(--muted)", fontSize: 12.5 }}>Ouvrez ensuite le fichier enregistré pour le lire et l&apos;imprimer.</p>
            </div>
          ) : (
            <iframe ref={frame} src={url} title={`Aperçu PDF ${title}`} />
          )}
        </dialog>
      )}
    </>
  );
}
