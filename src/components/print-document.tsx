// Feuille de document imprimable (facture, devis, BL, BC, avoir) — A4 premium.
// Utilise les mêmes données et règles d'interpolation que le moteur PDF natif.

import {
  amountInWords,
  amountWordsPrefix,
  interpolateTemplate,
  PAYMENT_LABELS,
  STATUS_LABELS,
  type PrintDocumentData,
} from "@/lib/document-helpers";
import { amount, dateFr } from "@/lib/format";
import { QrCode } from "@/components/qr-code";

const MUTED = "#64748b";

const TYPE_ACCENT: Record<string, { accent: string; soft: string }> = {
  QUOTE: { accent: "#0f766e", soft: "#ecfdf5" },
  CREDIT_NOTE: { accent: "#be123c", soft: "#fff1f2" },
  ORDER: { accent: "#1d4ed8", soft: "#eff6ff" },
  PURCHASE_ORDER: { accent: "#1d4ed8", soft: "#eff6ff" },
  DELIVERY: { accent: "#334155", soft: "#f1f5f9" },
  INVOICE: { accent: "#4338ca", soft: "#eef2ff" },
  SUPPLIER_INVOICE: { accent: "#4338ca", soft: "#eef2ff" },
};

const STATUS_BADGE: Record<string, { bg: string; fg: string }> = {
  PAID: { bg: "#dcfce7", fg: "#166534" },
  RECEIVED: { bg: "#dcfce7", fg: "#166534" },
  VALIDATED: { bg: "#e0f2fe", fg: "#075985" },
  ORDERED: { bg: "#e0f2fe", fg: "#075985" },
  INVOICED: { bg: "#e0f2fe", fg: "#075985" },
  PARTIALLY_PAID: { bg: "#fef3c7", fg: "#92400e" },
  PARTIALLY_RECEIVED: { bg: "#fef3c7", fg: "#92400e" },
  PARTIAL: { bg: "#fef3c7", fg: "#92400e" },
  CANCELLED: { bg: "#fee2e2", fg: "#991b1b" },
  UNPAID: { bg: "#fee2e2", fg: "#991b1b" },
  DRAFT: { bg: "#f1f5f9", fg: "#475569" },
};

function fmt(n: number) {
  return amount(Math.round(n));
}

export function PrintDocument({ data, showQr = true }: { data: PrintDocumentData; showQr?: boolean }) {
  const { doc, company, customer, agency, template, lines, payments } = data;
  const showPrices = template?.showPrices ?? true;
  const showLogo = template?.showLogo ?? true;
  const palette = TYPE_ACCENT[doc.type] ?? TYPE_ACCENT.INVOICE;
  const stColors = STATUS_BADGE[doc.status] ?? STATUS_BADGE.DRAFT;
  const statusLabel = doc.statusLabel || STATUS_LABELS[doc.status] || doc.status;

  const legalBits = [
    company.legalForm,
    company.taxId ? `NIU : ${company.taxId}` : null,
    company.rccm ? `RCCM : ${company.rccm}` : null,
    company.shareCapital != null ? `Capital : ${fmt(company.shareCapital)} ${company.currency}` : null,
  ].filter(Boolean);

  const initials = company.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  const headerNote = interpolateTemplate(template?.headerText, data);
  const legalMentions = interpolateTemplate(template?.legalMentions, data);
  const footerText = interpolateTemplate(template?.footerText, data);
  const qrPayload = `AZSELLPRO|${doc.typeLabel}|${doc.reference}|${doc.issueDate}|${Math.round(doc.total)}|${doc.currency}|${company.name}`;

  return (
    <div
      className="print-sheet pd-premium"
      style={{
        ["--pd-accent" as string]: palette.accent,
        ["--pd-soft" as string]: palette.soft,
      }}
    >
      <div className="pd-top-bar" aria-hidden="true" />

      {/* ─── En-tête société + Titre ─────────────────────────────────────── */}
      {company.headerImageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={company.headerImageUrl} alt={company.name} className="pd-banner" />
      )}
      <header className="pd-header">
        {company.headerImageUrl ? (
          <div className="pd-brand">
            {agency && <div className="pd-contact">Agence {agency.name} ({agency.code})</div>}
          </div>
        ) : (
        <div className="pd-brand">
          {showLogo && company.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logoUrl} alt={company.name} className="pd-logo" />
          ) : showLogo ? (
            <div className="pd-monogram" aria-hidden="true">{initials || "AZ"}</div>
          ) : null}
          <div>
            <div className="pd-company">{company.name}</div>
            {legalBits.length > 0 && <div className="pd-legal">{legalBits.join(" · ")}</div>}
            <div className="pd-contact">
              {[company.address, agency ? `Agence ${agency.name} (${agency.code})` : null]
                .filter(Boolean)
                .join(" — ")}
            </div>
            {(company.phone || company.email) && (
              <div className="pd-contact">
                {[company.phone ? `Tél. ${company.phone}` : null, company.email].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>
        </div>
        )}

        <div className="pd-title-block">
          <div className="pd-title">{doc.typeLabel}</div>
          <div className="pd-ref-pill num">{doc.reference}</div>
          <div className="pd-status-badge" style={{ background: stColors.bg, color: stColors.fg }}>
            {statusLabel.toUpperCase()}
          </div>
          {doc.parentReference && (
            <div className="pd-origin">
              Origine : {doc.parentTypeLabel ?? "Document"} <span className="num">{doc.parentReference}</span>
            </div>
          )}
        </div>
      </header>

      {/* ─── Cartes Informations & Destinataire ──────────────────────────── */}
      <div className="pd-cards-grid">
        <div className="pd-card pd-card-meta">
          <div className="pd-card-kicker">Informations</div>
          <div className="pd-kv-list">
            <div className="pd-kv">
              <span>Date d&apos;émission</span>
              <b>{dateFr(doc.issueDate)}</b>
            </div>
            {doc.dueDate && (
              <div className="pd-kv">
                <span>{doc.type === "QUOTE" ? "Valable jusqu'au" : doc.type === "PURCHASE_ORDER" ? "Livraison prévue" : "Échéance"}</span>
                <b>{dateFr(doc.dueDate)}</b>
              </div>
            )}
            {doc.paymentMethod && (
              <div className="pd-kv">
                <span>Règlement</span>
                <b>{PAYMENT_LABELS[doc.paymentMethod] ?? doc.paymentMethod}</b>
              </div>
            )}
            <div className="pd-kv">
              <span>Devise</span>
              <b>{doc.currency}</b>
            </div>
            {doc.creatorName && (
              <div className="pd-kv">
                <span>Établi par</span>
                <b>{doc.creatorName}</b>
              </div>
            )}
          </div>
        </div>

        <div className="pd-card pd-card-party">
          <div className="pd-card-kicker">{doc.partyRoleLabel ?? (doc.type === "CREDIT_NOTE" ? "Avoir émis pour" : "Facturé à")}</div>
          {customer ? (
            <>
              <div className="pd-party-name">{customer.name}</div>
              <div className="pd-party-sub num">Code : {customer.code}</div>
              {[customer.address, customer.phone ? `Tél. ${customer.phone}` : null, customer.email]
                .filter(Boolean)
                .map((l, i) => (
                  <div key={i} className="pd-party-line">{l}</div>
                ))}
            </>
          ) : (
            <div className="pd-party-name">Client de passage</div>
          )}
        </div>
      </div>

      {headerNote && <div className="pd-callout">{headerNote}</div>}

      {/* ─── Tableau des lignes ──────────────────────────────────────────── */}
      <table className="pd-table">
        <thead>
          <tr>
            <th style={{ width: "5%", textAlign: "center" }}>#</th>
            {showPrices ? (
              <>
                <th style={{ width: "41%" }}>Désignation</th>
                <th className="num" style={{ width: "9%" }}>Qté</th>
                <th className="num" style={{ width: "15%" }}>P.U. HT</th>
                <th className="num" style={{ width: "9%" }}>Rem.</th>
                <th className="num" style={{ width: "7%" }}>TVA</th>
                <th className="num" style={{ width: "14%" }}>Total TTC</th>
              </>
            ) : (
              <>
                <th style={{ width: "20%" }}>Référence</th>
                <th style={{ width: "59%" }}>Désignation</th>
                <th className="num" style={{ width: "16%" }}>Quantité</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {lines.map((l, idx) => (
            <tr key={l.id}>
              <td className="num" style={{ textAlign: "center", color: MUTED }}>{idx + 1}</td>
              {showPrices ? (
                <>
                  <td>
                    <span className="pd-line-name">{l.description}</span>
                    {(l.sku || l.unit) && (
                      <span className="pd-line-sub">
                        {[l.sku ? `Réf. ${l.sku}` : null, l.unit ? `Unité : ${l.unit}` : null].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </td>
                  <td className="num">{l.quantity}</td>
                  <td className="num">{fmt(l.unitPrice)}</td>
                  <td className="num" style={{ color: l.discount > 0 ? palette.accent : MUTED }}>
                    {l.discount > 0 ? `${l.discount}%` : "—"}
                  </td>
                  <td className="num" style={{ color: MUTED }}>{l.taxRate > 0 ? `${l.taxRate}%` : "0%"}</td>
                  <td className="num pd-line-total">{fmt(l.total)}</td>
                </>
              ) : (
                <>
                  <td className="num" style={{ textAlign: "left", color: MUTED }}>{l.sku ?? "—"}</td>
                  <td><span className="pd-line-name">{l.description}</span></td>
                  <td className="num pd-line-total">{l.quantity}{l.unit ? ` ${l.unit}` : ""}</td>
                </>
              )}
            </tr>
          ))}
          {lines.length === 0 && (
            <tr>
              <td colSpan={showPrices ? 7 : 4} style={{ textAlign: "center", color: MUTED, padding: 20 }}>
                Aucune ligne sur ce document.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* ─── Totaux + Arrêté en lettres + QR ─────────────────────────────── */}
      <div className="pd-bottom-grid">
        <div className="pd-left-summary">
          {showPrices && (
            <div className="pd-amount-words">
              <span className="pd-aw-label">{amountWordsPrefix(doc.type)}</span>
              <span className="pd-aw-value">{amountInWords(doc.total, doc.currency)}</span>
            </div>
          )}

          {showQr && doc.sfec && (
            <div className="pd-cert-box">
              {doc.sfec.qrCode.startsWith("data:image/")
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={doc.sfec.qrCode} alt="QR code SFEC" width={58} height={58} />
                : <QrCode value={doc.sfec.signature} size={58} dark="#0f172a" light="#ffffff" />}
              <div className="pd-cert-copy">
                <b>Facture électronique certifiée — SFEC / DGID{doc.sfec.env === "sandbox" ? " (TEST, sans valeur fiscale)" : ""}</b>
                <span>Code : <b className="num">{doc.sfec.shortSignature}</b> · Certifiée le {doc.sfec.certificationDate ? dateFr(doc.sfec.certificationDate.slice(0, 10)) : "—"}</span>
                <span className="num" style={{ fontSize: 8, wordBreak: "break-all" }}>Signature : {doc.sfec.signature}</span>
              </div>
            </div>
          )}
          {showQr && !doc.sfec && (
            <div className="pd-cert-box">
              <QrCode value={qrPayload} size={58} dark="#0f172a" light="#ffffff" />
              <div className="pd-cert-copy">
                <b>Contrôle d&apos;authenticité AZsellpro+</b>
                <span>Réf. {doc.reference} · Émis le {dateFr(doc.issueDate)}</span>
                {company.bankName && company.bankAccount && (doc.type === "INVOICE" || doc.type === "QUOTE") && (
                  <span className="pd-bank-line">
                    Banque : {company.bankName} · RIB : <b className="num">{company.bankAccount}</b>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {showPrices && (
          <div className="pd-totals-card">
            <div className="pd-total-row">
              <span>Total brut HT</span>
              <span className="num">{fmt(doc.subtotal + doc.discount)} {doc.currency}</span>
            </div>
            {doc.discount > 0 && (
              <div className="pd-total-row pd-discount-row">
                <span>Remises accordées</span>
                <span className="num">− {fmt(doc.discount)} {doc.currency}</span>
              </div>
            )}
            <div className="pd-total-row">
              <span>Sous-total HT</span>
              <span className="num">{fmt(doc.subtotal)} {doc.currency}</span>
            </div>
            <div className="pd-total-row">
              <span>TVA</span>
              <span className="num">{fmt(doc.taxTotal)} {doc.currency}</span>
            </div>
            <div className="pd-grand-bar">
              <span>{doc.type === "CREDIT_NOTE" ? "Total avoir TTC" : "Total TTC"}</span>
              <span className="num">{fmt(doc.total)} {doc.currency}</span>
            </div>
            {doc.paidAmount > 0 && (
              <div className="pd-paid-block">
                <div className="pd-total-row">
                  <span>{doc.type === "CREDIT_NOTE" ? "Déjà remboursé" : "Déjà réglé"}</span>
                  <span className="num" style={{ color: "#15803d" }}>{fmt(doc.paidAmount)} {doc.currency}</span>
                </div>
                <div className="pd-total-row pd-remaining">
                  <span>{doc.type === "CREDIT_NOTE" ? "Reste à rembourser" : "Reste à payer"}</span>
                  <span className="num">{fmt(Math.max(0, doc.total - doc.paidAmount))} {doc.currency}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ─── Règlements enregistrés ──────────────────────────────────────── */}
      {payments && payments.length > 0 && showPrices && (
        <div className="pd-payments">
          <div className="pd-section-mini">Règlements enregistrés</div>
          {payments.map((p) => (
            <div key={p.id} className="pd-payment-row">
              <span>{dateFr(p.date)} · {p.method}{p.reference ? ` (${p.reference})` : ""}</span>
              <b className="num">{fmt(p.amount)} {doc.currency}</b>
            </div>
          ))}
        </div>
      )}

      {/* ─── Signatures Devis / Bon de livraison ─────────────────────────── */}
      {(doc.type === "QUOTE" || doc.type === "DELIVERY") && (
        <div className="pd-signatures">
          <div className="pd-sig-box">
            <span>{doc.type === "QUOTE" ? "Émetteur — Cachet & Signature" : "Expéditeur — Magasin / Agence"}</span>
          </div>
          <div className="pd-sig-box pd-sig-client">
            <span>{doc.type === "QUOTE" ? "Bon pour accord — Date, Cachet & Signature client" : "Réceptionnaire — Reçu conforme (Nom, Date & Signature)"}</span>
            <small>{doc.type === "QUOTE" ? "Précédé de la mention « Lu et approuvé »" : "Date : ____ / ____ / 20____"}</small>
          </div>
        </div>
      )}

      {/* ─── Mentions + Pied ─────────────────────────────────────────────── */}
      <div className="pd-footer">
        {legalMentions && <p className="pd-mentions">{legalMentions}</p>}
        <p className="pd-mentions pd-footer-text">
          {footerText || `Document généré par AZsellpro+ · ${company.name} — Merci de votre confiance.`}
        </p>
      </div>
    </div>
  );
}
