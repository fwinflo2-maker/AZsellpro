"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, Printer } from "lucide-react";
import { DocumentPreview } from "@/components/document-preview";

export interface CreatedInvoice {
  id: string;
  reference: string;
}

/** Confirmation affichée après « Facturer » avec l'accès aux formats d'impression. */
export function InvoiceCreated({ invoice, showLink }: { invoice: CreatedInvoice | null; showLink?: boolean }) {
  const [preview, setPreview] = useState<CreatedInvoice | null>(null);
  if (!invoice) return null;
  return (
    <div className="win-notice" role="status" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
      <span>Facture fournisseur <b>{invoice.reference}</b> générée.</span>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setPreview(invoice)}><Eye size={13} /> Aperçu</button>
      <Link className="btn btn-secondary btn-sm" href={`/apercu/achat/${invoice.id}`}>
        <Printer size={13} /> Imprimer A4 / 80 mm
      </Link>
      {showLink && <Link className="btn btn-secondary btn-sm" href="/achats/factures">Voir les factures</Link>}
      <DocumentPreview doc={preview} onClose={() => setPreview(null)} purchase />
    </div>
  );
}
