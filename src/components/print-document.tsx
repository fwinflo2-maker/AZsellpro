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
import { pdfStyleCssVars, resolvePdfStyle } from "@/lib/pdf/pdf-templates";
import type { CSSProperties } from "react";

const MUTED = "#64748b";

function fmt(n: number) {
  return amount(Math.round(n));
}

export type PrintFormat = "a4" | "thermal";

function ThermalPrintDocument({ data, showQr }: { data: PrintDocumentData; showQr: boolean }) {
  const { doc, company, customer, agency, template, lines, payments } = data;
  const showPrices = template?.showPrices ?? true;
  const showLogo = template?.showLogo ?? true;
  const headerNote = interpolateTemplate(template?.headerText, data);
  const legalMentions = interpolateTemplate(template?.legalMentions, data);
  const footerText = interpolateTemplate(template?.footerText, data);
  const dueLabel = doc.type === "QUOTE" ? "Valable jusqu'au" : doc.type === "PURCHASE_ORDER" ? "Livraison prévue" : "Échéance";
  const origin = doc.parentReference ? `Origine : ${doc.parentTypeLabel ?? "Document"} ${doc.parentReference}` : null;
  const legalBits = [company.legalForm, company.taxId ? `NIU : ${company.taxId}` : null, company.rccm ? `RCCM : ${company.rccm}` : null].filter(Boolean);
  const qrPayload = `AZSELLPRO|${doc.typeLabel}|${doc.reference}|${doc.issueDate}|${Math.round(doc.total)}|${doc.currency}|${company.name}`;

  return (
    <div className="print-sheet pd-premium pd-thermal">
      <header className="pd-thermal-header">
        {company.headerImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="pd-thermal-banner" src={company.headerImageUrl} alt={company.name} />
        ) : showLogo && company.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="pd-thermal-logo" src={company.logoUrl} alt={company.name} />
        ) : null}
        <b className="pd-thermal-company">{company.name}</b>
        {legalBits.length > 0 && <div>{legalBits.join(" · ")}</div>}
        {[company.address, company.phone ? `Tél. ${company.phone}` : null, company.email].filter(Boolean).map((text, i) => <div key={i}>{text}</div>)}
        {agency && (
          <div className="pd-thermal-agency">
            Agence {agency.name} · {agency.code}
            {[agency.address, agency.phone ? `Tél. ${agency.phone}` : null].filter(Boolean).length > 0 && (
              <> · {[agency.address, agency.phone ? `Tél. ${agency.phone}` : null].filter(Boolean).join(" · ")}</>
            )}
          </div>
        )}
        <div className="pd-thermal-title">{doc.typeLabel}</div>
        <b className="pd-thermal-reference">{doc.reference}</b>
        {origin && <div>{origin}</div>}
        <div className="pd-thermal-party">
          <b>{doc.partyRoleLabel ?? (doc.type === "CREDIT_NOTE" ? "Avoir émis pour" : "Facturé à")}</b>
          <strong>{customer?.name ?? "Client de passage"}</strong>
          {customer && [customer.code ? `Code : ${customer.code}` : null, customer.address, customer.phone ? `Tél. ${customer.phone}` : null, customer.email]
            .filter(Boolean).map((text, i) => <div key={i}>{text}</div>)}
        </div>
        <div className="pd-thermal-meta">
          <span>Émis le {dateFr(doc.issueDate)}</span>
          {doc.dueDate && <span>{dueLabel} : {dateFr(doc.dueDate)}</span>}
          {doc.paymentMethod && <span>Règlement : {PAYMENT_LABELS[doc.paymentMethod] ?? doc.paymentMethod}</span>}
          <span>Statut : {doc.statusLabel || STATUS_LABELS[doc.status] || doc.status}</span>
          {doc.creatorName && <span>Établi par : {doc.creatorName}</span>}
        </div>
      </header>

      {headerNote && <div className="pd-thermal-note">{headerNote}</div>}

      <section className="pd-thermal-lines">
        <b className="pd-thermal-section-title">Détail des articles</b>
        {lines.map((line) => (
          <div className="pd-thermal-line" key={line.id}>
            <b>{line.description}</b>
            {line.sku && <small>Réf. {line.sku}</small>}
            <div className="pd-thermal-line-detail">
              <span>
                {line.quantity}{line.unit ? ` ${line.unit}` : ""}
                {showPrices ? ` × ${fmt(line.unitPrice)} ${doc.currency}` : ""}
              </span>
              {showPrices && <b>{fmt(line.total)} {doc.currency}</b>}
            </div>
            {showPrices && (line.discount > 0 || line.taxRate > 0) && (
              <small>
                {line.discount > 0 ? `Remise ${line.discount}%` : ""}
                {line.discount > 0 && line.taxRate > 0 ? " · " : ""}
                {line.taxRate > 0 ? `TVA ${line.taxRate}%` : ""}
              </small>
            )}
          </div>
        ))}
        {lines.length === 0 && <div className="pd-thermal-line">Aucune ligne sur ce document.</div>}
      </section>

      {showPrices && (
        <section className="pd-thermal-totals">
          <div><span>Total brut HT</span><b>{fmt(doc.subtotal + doc.discount)} {doc.currency}</b></div>
          {doc.discount > 0 && <div><span>Remises accordées</span><b>− {fmt(doc.discount)} {doc.currency}</b></div>}
          <div><span>Sous-total HT</span><b>{fmt(doc.subtotal)} {doc.currency}</b></div>
          <div><span>TVA</span><b>{fmt(doc.taxTotal)} {doc.currency}</b></div>
          {!!doc.centimes && <div><span>Centimes additionnels</span><b>{fmt(doc.centimes)} {doc.currency}</b></div>}
          <div className="pd-thermal-grand">
            <span>{doc.type === "CREDIT_NOTE" ? "Total avoir TTC" : "Total TTC"}</span>
            <b>{fmt(doc.total)} {doc.currency}</b>
          </div>
          <div className="pd-thermal-words">
            {amountWordsPrefix(doc.type)} {amountInWords(doc.total, doc.currency)}
          </div>
          {(doc.paidAmount > 0 || doc.type === "INVOICE" || doc.type === "SUPPLIER_INVOICE") && (
            <>
              <div><span>{doc.type === "CREDIT_NOTE" ? "Déjà remboursé" : "Déjà réglé"}</span><b>{fmt(doc.paidAmount)} {doc.currency}</b></div>
              <div><span>{doc.type === "CREDIT_NOTE" ? "Reste à rembourser" : "Reste à payer"}</span><b>{fmt(Math.max(0, doc.total - doc.paidAmount))} {doc.currency}</b></div>
            </>
          )}
          {doc.accountBalance != null && (
            <div>
              <span>Solde du compte client</span>
              <b>{doc.accountBalance < -0.005 ? "− " : doc.accountBalance > 0.005 ? "+ " : ""}{fmt(Math.abs(doc.accountBalance))} {doc.currency}</b>
            </div>
          )}
        </section>
      )}

      {payments && payments.length > 0 && showPrices && (
        <section className="pd-thermal-payments">
          <b>Règlements enregistrés</b>
          {payments.map((payment) => (
            <div key={payment.id}>
              <span>{dateFr(payment.date)} · {payment.method}{payment.reference ? ` (${payment.reference})` : ""}</span>
              <b>{fmt(payment.amount)} {doc.currency}</b>
            </div>
          ))}
        </section>
      )}

      {showQr && doc.sfec && (
        <div className="pd-thermal-cert">
          {doc.sfec.qrCode.startsWith("data:image/")
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={doc.sfec.qrCode} alt="QR code SFEC" width={64} height={64} />
            : <QrCode value={doc.sfec.signature} size={64} dark="#0f172a" light="#ffffff" />}
          <div>
            <b>Facture certifiée — SFEC / DGID</b>
            <span>Code : {doc.sfec.shortSignature}</span>
            <span>Certifiée le {doc.sfec.certificationDate ? dateFr(doc.sfec.certificationDate.slice(0, 10)) : "—"}</span>
            {doc.sfec.env === "sandbox" && <span>TEST — sans valeur fiscale</span>}
          </div>
        </div>
      )}
      {showQr && !doc.sfec && (
        <div className="pd-thermal-cert">
          <QrCode value={qrPayload} size={64} dark="#0f172a" light="#ffffff" />
          <div>
            <b>Contrôle d&apos;authenticité AZsellpro+</b>
            <span>Réf. {doc.reference} · Émis le {dateFr(doc.issueDate)}</span>
            {company.bankName && company.bankAccount && (doc.type === "INVOICE" || doc.type === "QUOTE") && (
              <span>Banque : {company.bankName} · RIB : {company.bankAccount}</span>
            )}
          </div>
        </div>
      )}

      {legalMentions && <p className="pd-thermal-footer">{legalMentions}</p>}
      <p className="pd-thermal-footer">{footerText || `Document généré par AZsellpro+ · ${company.name} — Merci de votre confiance.`}</p>
    </div>
  );
}

export function PrintDocument({ data, showQr = true, format = "a4" }: { data: PrintDocumentData; showQr?: boolean; format?: PrintFormat }) {
  if (format === "thermal") return <ThermalPrintDocument data={data} showQr={showQr} />;

  const { doc, company, customer, agency, template, lines, payments } = data;
  const showPrices = template?.showPrices ?? true;
  const showLogo = template?.showLogo ?? true;
  const tplStyle = resolvePdfStyle(company.pdfTemplate);
  const statusLabel = doc.statusLabel || STATUS_LABELS[doc.status] || doc.status;
  const legalBits = [
    company.legalForm,
    company.taxId ? `NIU : ${company.taxId}` : null,
    company.rccm ? `RCCM : ${company.rccm}` : null,
  ].filter(Boolean);

  const initials = company.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  const agencyName = agency ? `Agence ${agency.name} (${agency.code})` : null;
  const agencyContact = agency
    ? [agency.address, agency.phone ? `Tél. ${agency.phone}` : null].filter(Boolean).join(" · ") || null
    : null;

  const headerNote = interpolateTemplate(template?.headerText, data);
  const legalMentions = interpolateTemplate(template?.legalMentions, data);
  const footerText = interpolateTemplate(template?.footerText, data);
  const qrPayload = `AZSELLPRO|${doc.typeLabel}|${doc.reference}|${doc.issueDate}|${Math.round(doc.total)}|${doc.currency}|${company.name}`;

  const dueLabel = doc.type === "QUOTE" ? "Valable jusqu'au" : doc.type === "PURCHASE_ORDER" ? "Livraison prévue" : "Échéance";
  const origin = doc.parentReference ? `Origine : ${doc.parentTypeLabel ?? "Document"} ${doc.parentReference}` : null;
  const totalQty = Math.round(lines.reduce((a, l) => a + l.quantity, 0) * 1000) / 1000;

  return (
    <div className={`print-sheet pd-premium pd-h-${tplStyle.header} pd-t-${tplStyle.table}`} style={pdfStyleCssVars(tplStyle) as CSSProperties}>
      {/* ─── Bandeau, identique à celui des états ────────────────────────── */}
      {company.headerImageUrl ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={company.headerImageUrl} alt={company.name} className="pd-banner" />
          <header className="pd-hero pd-hero-strip">
            <div>
              <div className="pd-title">{doc.typeLabel}{agencyName ? ` — ${agencyName}` : ""}</div>
              {agencyContact && <div className="pd-legal pd-agency">{agencyContact}</div>}
            </div>
            <div className="pd-ref-pill num">{doc.reference}</div>
          </header>
        </>
      ) : (
        <header className="pd-hero">
          <div className="pd-brand">
            {showLogo && (
              <div className={company.logoUrl ? "pd-logo-box has-logo" : "pd-logo-box"}>
                {company.logoUrl
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={company.logoUrl} alt={company.name} />
                  : <span aria-hidden="true">{initials || "AZ"}</span>}
              </div>
            )}
            <div>
              <div className="pd-company">{company.name}</div>
              {legalBits.length > 0 && <div className="pd-legal">{legalBits.join(" · ")}</div>}
              <div className="pd-legal">
                {[company.address, agencyName, company.phone, company.email].filter(Boolean).join(" · ")}
              </div>
              {agencyContact && <div className="pd-legal pd-agency">{agencyContact}</div>}
            </div>
          </div>
          <div className="pd-title-block">
            <div className="pd-title">{doc.typeLabel}</div>
            <div className="pd-ref-pill num">{doc.reference}</div>
            {origin && <div className="pd-legal">{origin}</div>}
          </div>
        </header>
      )}

      {/* ─── Cartouche d'informations ────────────────────────────────────── */}
      <div className="pd-cartouche">
        <div>
          <span>{doc.partyRoleLabel ?? (doc.type === "CREDIT_NOTE" ? "Avoir émis pour" : "Facturé à")}</span>
          <b className="pd-party-name">{customer?.name ?? "Client de passage"}</b>
          {customer && [`Code : ${customer.code}`, customer.address, customer.phone ? `Tél. ${customer.phone}` : null, customer.email]
            .filter(Boolean)
            .map((l, i) => <small key={i}>{l}</small>)}
        </div>
        <div>
          <span>Date d&apos;émission</span><b>{dateFr(doc.issueDate)}</b>
          {doc.dueDate && <><span>{dueLabel}</span><b>{dateFr(doc.dueDate)}</b></>}
          {doc.paymentMethod && <><span>Règlement</span><b>{PAYMENT_LABELS[doc.paymentMethod] ?? doc.paymentMethod}</b></>}
        </div>
        <div>
          <span>Statut</span><b>{statusLabel}</b>
          <span>Devise</span><b>{doc.currency}</b>
          {doc.creatorName && <><span>Établi par</span><b>{doc.creatorName}</b></>}
        </div>
      </div>

      {headerNote && <div className="pd-callout">{headerNote}</div>}

      {/* ─── Tableau des lignes ──────────────────────────────────────────── */}
      <h2 className="pd-section-title">Détail des articles</h2>
      <table className="pd-table">
        <thead>
          <tr>
            <th>Référence</th>
            <th>Désignation</th>
            <th className="num">{showPrices ? "Qté" : "Quantité"}</th>
            {showPrices && (
              <>
                <th className="num">P.U. HT</th>
                <th className="num">Rem.</th>
                <th className="num">TVA</th>
                <th className="num">Total TTC</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td>{l.sku ?? "—"}</td>
              <td>{l.description}</td>
              <td className="num">{l.quantity}</td>
              {showPrices && (
                <>
                  <td className="num">{fmt(l.unitPrice)}</td>
                  <td className="num">{l.discount > 0 ? `${l.discount}%` : "—"}</td>
                  <td className="num">{l.taxRate > 0 ? l.taxRate : 0}%</td>
                  <td className="num">{fmt(l.total)}</td>
                </>
              )}
            </tr>
          ))}
          {lines.length === 0 ? (
            <tr>
              <td colSpan={showPrices ? 7 : 3} style={{ textAlign: "center", color: MUTED, padding: 20 }}>
                Aucune ligne sur ce document.
              </td>
            </tr>
          ) : (
            <tr className="pd-sum">
              <td colSpan={2}>Total</td>
              <td className="num">{totalQty}</td>
              {showPrices && (
                <>
                  <td colSpan={3} />
                  <td className="num">{fmt(doc.total)}</td>
                </>
              )}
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
            {!!doc.centimes && (
              <div className="pd-total-row">
                <span>Centimes additionnels</span>
                <span className="num">{fmt(doc.centimes)} {doc.currency}</span>
              </div>
            )}
            <div className="pd-grand-bar">
              <span>{doc.type === "CREDIT_NOTE" ? "Total avoir TTC" : "Total TTC"}</span>
              <span className="num">{fmt(doc.total)} {doc.currency}</span>
            </div>
            {(doc.paidAmount > 0 || doc.type === "INVOICE") && (
              <div className="pd-paid-block">
                <div className="pd-total-row">
                  <span>{doc.type === "CREDIT_NOTE" ? "Déjà remboursé" : doc.type === "INVOICE" ? "Acompte / déjà réglé" : "Déjà réglé"}</span>
                  <span className="num" style={{ color: "#15803d" }}>{fmt(doc.paidAmount)} {doc.currency}</span>
                </div>
                <div className="pd-total-row pd-remaining solde-total">
                  <span>{doc.type === "CREDIT_NOTE" ? "Reste à rembourser" : "Reste à payer"}</span>
                  <span className="num">{fmt(Math.max(0, doc.total - doc.paidAmount))} {doc.currency}</span>
                </div>
                {doc.accountBalance != null && (
                  <div className="pd-total-row pd-remaining solde-total">
                    <span>Solde du compte client</span>
                    <span className="num">{doc.accountBalance < -0.005 ? "− " : doc.accountBalance > 0.005 ? "+ " : ""}{fmt(Math.abs(doc.accountBalance))} {doc.currency}</span>
                  </div>
                )}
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
