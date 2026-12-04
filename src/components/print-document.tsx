// Feuille de document imprimable (facture, devis, BL, avoir) — A4 premium.
// Rendu serveur : pas d'interactivité, CSS print dans globals.css (.print-sheet).

import type { PrintDocumentData } from "@/lib/documents";
import { amount, dateFr } from "@/lib/format";

const MUTED = "#5b6a80";

const PAYMENT_LABELS: Record<string, string> = {
  cash: "Espèces",
  bank: "Virement bancaire",
  mobile_money: "Mobile Money",
  check: "Chèque",
  avoir: "Avoir",
};

function fmt(n: number) {
  return amount(n);
}

export function PrintDocument({ data }: { data: PrintDocumentData }) {
  const { doc, company, customer, agency, template, lines } = data;
  const showPrices = template?.showPrices ?? true;
  const showLogo = (template?.showLogo ?? true) && !!company.logoUrl;

  const legalBits = [
    company.legalForm,
    company.taxId ? `N° contribuable : ${company.taxId}` : null,
    company.rccm ? `RCCM : ${company.rccm}` : null,
    company.shareCapital != null ? `Capital : ${fmt(company.shareCapital)} ${company.currency}` : null,
  ].filter(Boolean);

  return (
    <div className="print-sheet">
      {/* ─── En-tête société ─────────────────────────────────────── */}
      <header className="pd-header">
        <div className="pd-brand">
          {showLogo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logoUrl!} alt={company.name} className="pd-logo" />
          )}
          <div>
            <div className="pd-company">{company.name}</div>
            {legalBits.length > 0 && <div className="pd-legal">{legalBits.join(" · ")}</div>}
            <div className="pd-contact">
              {[company.address, agency ? `Agence ${agency.name}` : null, company.phone, company.email]
                .filter(Boolean).join(" · ")}
            </div>
          </div>
        </div>
        <div className="pd-title-block">
          <div className="pd-title">{doc.typeLabel}</div>
          <div className="pd-ref num">{doc.reference}</div>
        </div>
      </header>

      {/* ─── Méta + client ───────────────────────────────────────── */}
      <div className="pd-meta-grid">
        <div className="pd-box">
          <div className="pd-box-title">Émis le</div>
          <div className="pd-box-value">{dateFr(doc.issueDate)}</div>
          {doc.dueDate && (
            <>
              <div className="pd-box-title" style={{ marginTop: 8 }}>Échéance</div>
              <div className="pd-box-value">{dateFr(doc.dueDate)}</div>
            </>
          )}
          <div className="pd-box-title" style={{ marginTop: 8 }}>Devise</div>
          <div className="pd-box-value">{doc.currency}</div>
        </div>

        <div className="pd-box pd-box-wide">
          <div className="pd-box-title">{doc.type === "CREDIT_NOTE" ? "Avoir à" : "Facturé à"}</div>
          {customer ? (
            <>
              <div className="pd-party-name">{customer.name}</div>
              <div className="pd-party-sub num">{customer.code}</div>
              {[customer.address, customer.phone, customer.email].filter(Boolean).map((l, i) => (
                <div key={i} className="pd-party-line">{l}</div>
              ))}
            </>
          ) : (
            <div className="pd-party-line">Client de passage</div>
          )}
        </div>

        <div className="pd-box">
          <div className="pd-box-title">Statut</div>
          <div className="pd-box-value pd-status">{doc.status === "PAID" ? "Payée" : doc.status === "VALIDATED" ? "Validée" : doc.status === "PARTIALLY_PAID" ? "Partiellement payée" : "Brouillon"}</div>
          {doc.paymentMethod && (
            <>
              <div className="pd-box-title" style={{ marginTop: 8 }}>Paiement</div>
              <div className="pd-box-value">{PAYMENT_LABELS[doc.paymentMethod] ?? doc.paymentMethod}</div>
            </>
          )}
          {doc.paidAmount > 0 && (
            <>
              <div className="pd-box-title" style={{ marginTop: 8 }}>Encaissé</div>
              <div className="pd-box-value num">{fmt(doc.paidAmount)} {doc.currency}</div>
            </>
          )}
        </div>
      </div>

      {/* ─── Lignes ───────────────────────────────────────────────── */}
      <table className="pd-table">
        <thead>
          <tr>
            <th style={{ width: "46%" }}>Désignation</th>
            <th className="num" style={{ width: "14%" }}>Quantité</th>
            <th className="num" style={{ width: "16%" }}>Prix unit.</th>
            <th className="num" style={{ width: "10%" }}>Remise</th>
            <th className="num" style={{ width: "14%" }}>Total</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            return (
              <tr key={l.id}>
                <td>
                  <span className="pd-line-name">{l.description}</span>
                  {l.taxRate > 0 && <span className="pd-line-tax">TVA {l.taxRate} %</span>}
                </td>
                <td className="num">{l.quantity}</td>
                <td className="num">{fmt(l.unitPrice)}</td>
                <td className="num">{l.discount > 0 ? `${l.discount} %` : "—"}</td>
                <td className="num">{showPrices ? fmt(l.total) : "—"}</td>
              </tr>
            );
          })}
          {lines.length === 0 && (
            <tr><td colSpan={5} style={{ textAlign: "center", color: MUTED, padding: 18 }}>Aucune ligne.</td></tr>
          )}
        </tbody>
      </table>

      {/* ─── Totaux ───────────────────────────────────────────────── */}
      {showPrices && (
        <div className="pd-totals">
          <div className="pd-total-rows">
            <div className="pd-total-row"><span>Total brut</span><span className="num">{fmt(doc.subtotal + doc.discount)} {doc.currency}</span></div>
            {doc.discount > 0 && <div className="pd-total-row"><span>Remises</span><span className="num">− {fmt(doc.discount)} {doc.currency}</span></div>}
            <div className="pd-total-row"><span>Total HT</span><span className="num">{fmt(doc.subtotal)} {doc.currency}</span></div>
            <div className="pd-total-row"><span>TVA</span><span className="num">{fmt(doc.taxTotal)} {doc.currency}</span></div>
            <div className="pd-total-row pd-grand"><span>Total TTC</span><span className="num">{fmt(doc.total)} {doc.currency}</span></div>
            {doc.paidAmount > 0 && (
              <div className="pd-total-row"><span>Reste à payer</span><span className="num">{fmt(doc.total - doc.paidAmount)} {doc.currency}</span></div>
            )}
          </div>
          <div className="pd-amount-words">
            <span className="pd-aw-label">Arrêtée la présente facture à la somme de :</span>
            <span className="pd-aw-value">{amountInWords(doc.total)} {doc.currency}</span>
          </div>
        </div>
      )}

      {/* ─── Mentions + pied ──────────────────────────────────────── */}
      {template?.headerText && <p className="pd-mentions">{template.headerText}</p>}
      <div className="pd-footer">
        {template?.legalMentions && <p className="pd-mentions">{template.legalMentions}</p>}
        {template?.footerText && <p className="pd-mentions pd-footer-text">{template.footerText}</p>}
        {!template?.footerText && (
          <p className="pd-mentions pd-footer-text">
            Document généré par AZsellpro+ · {company.name} — Merci de votre confiance.
          </p>
        )}
      </div>
    </div>
  );
}

/** Montant en lettres (français, FCFA) — version compacte pour documents. */
function amountInWords(total: number): string {
  const n = Math.round(total);
  if (n === 0) return "zéro franc";
  const units = ["", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
  const tens = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];
  function under100(x: number): string {
    if (x < 20) return units[x];
    const t = Math.floor(x / 10), r = x % 10;
    if (t === 7 || t === 9) return `${tens[t]}-${under100(10 + r)}`;
    return `${tens[t]}${r ? `-${units[r]}` : (t === 8 ? "s" : "")}`;
  }
  function under1000(x: number): string {
    const h = Math.floor(x / 100), r = x % 100;
    const parts: string[] = [];
    if (h) parts.push(h === 1 ? "cent" : `${units[h]} cent${r ? "" : "s"}`);
    if (r) parts.push(under100(r));
    return parts.join(" ");
  }
  function chunk(x: number): string {
    const m = Math.floor(x / 1_000_000);
    const k = Math.floor((x % 1_000_000) / 1000);
    const rest = x % 1000;
    const parts: string[] = [];
    if (m) parts.push(`${under1000(m)} million${m > 1 ? "s" : ""}`);
    if (k) parts.push(`${under1000(k)} mille`.replace("un mille", "mille"));
    if (rest) parts.push(under1000(rest));
    return parts.join(" ");
  }
  const words = chunk(n);
  return `${words} francs`.replace(/^ /, "");
}
