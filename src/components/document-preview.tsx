"use client";

// Aperçu d'un document par-dessus la page : la saisie en cours est conservée.

import { useEffect, useRef } from "react";
import Link from "next/link";
import { ExternalLink, X } from "lucide-react";

export function DocumentPreview({ doc, onClose, purchase }: { doc: { id: string; reference: string } | null; onClose: () => void; purchase?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (doc && !ref.current?.open) ref.current?.showModal();
  }, [doc]);
  if (!doc) return null;
  return (
    <dialog ref={ref} className="doc-preview" onClose={onClose} aria-label={`Aperçu ${doc.reference}`}>
      <header>
        <b>Aperçu {doc.reference}</b>
        <span>
          {purchase
            ? <Link className="btn btn-secondary btn-sm" href={`/apercu/achat/${doc.id}`}><ExternalLink size={13} /> Modes d&apos;impression</Link>
            : <Link className="btn btn-secondary btn-sm" href={`/documents/${doc.id}`}><ExternalLink size={13} /> Ouvrir (impression / PDF)</Link>}
          <button type="button" className="icon-btn" onClick={() => ref.current?.close()} aria-label="Fermer l'aperçu"><X size={15} /></button>
        </span>
      </header>
      <iframe src={purchase ? `/apercu/achat/${doc.id}` : `/apercu/${doc.id}`} title={`Document ${doc.reference}`} />
    </dialog>
  );
}
