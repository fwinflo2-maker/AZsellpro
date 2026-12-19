"use client";

// Bouton « Aperçu PDF » + visionneuse par-dessus la page : le document est
// consulté dans la page, avec téléchargement et impression depuis l'aperçu.

import { useEffect, useRef, useState } from "react";
import { Download, FileText, Printer, X } from "lucide-react";

export function PdfPreviewButton({ url, title, className, label = "Aperçu PDF", defaultOpen = false }: { url: string; title: string; className?: string; label?: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const ref = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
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
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { try { frame.current?.contentWindow?.print(); } catch { /* le lecteur PDF du navigateur bloque parfois */ } }}><Printer size={13} /> Imprimer</button>
              <a className="btn btn-secondary btn-sm" href={url} download><Download size={13} /> Télécharger</a>
              <button type="button" className="icon-btn" onClick={() => ref.current?.close()} aria-label="Fermer l'aperçu"><X size={15} /></button>
            </span>
          </header>
          <iframe ref={frame} src={url} title={`Aperçu PDF ${title}`} />
        </dialog>
      )}
    </>
  );
}
