import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { amount, dateFr } from "@/lib/format";
import {
  amountInWords,
  amountWordsPrefix,
  interpolateTemplate,
  PAYMENT_LABELS,
  type PrintDocumentData,
} from "@/lib/document-helpers";

// ─── Polices Unicode embarquées ──────────────────────────────────────────────

const FONT_DIR = path.join(process.cwd(), "src/lib/pdf/fonts");
const FONT_PATHS = {
  regular: path.join(FONT_DIR, "DejaVuSans.ttf"),
  bold: path.join(FONT_DIR, "DejaVuSans-Bold.ttf"),
  mono: path.join(FONT_DIR, "DejaVuSansMono.ttf"),
  monoBold: path.join(FONT_DIR, "DejaVuSansMono-Bold.ttf"),
};

function registerFonts(doc: PDFKit.PDFDocument) {
  const hasDejaVu =
    fs.existsSync(FONT_PATHS.regular) &&
    fs.existsSync(FONT_PATHS.bold) &&
    fs.existsSync(FONT_PATHS.mono) &&
    fs.existsSync(FONT_PATHS.monoBold);

  if (hasDejaVu) {
    doc.registerFont("Sans", FONT_PATHS.regular);
    doc.registerFont("SansBold", FONT_PATHS.bold);
    doc.registerFont("Mono", FONT_PATHS.mono);
    doc.registerFont("MonoBold", FONT_PATHS.monoBold);
    return { regular: "Sans", bold: "SansBold", mono: "Mono", monoBold: "MonoBold" };
  }
  return { regular: "Helvetica", bold: "Helvetica-Bold", mono: "Courier", monoBold: "Courier-Bold" };
}

// ─── Palette exécutive par type de document ─────────────────────────────────

interface DocTheme {
  navy: string;
  accent: string;
  accentSoft: string;
  border: string;
  surface: string;
  ink: string;
  muted: string;
}

function getTheme(type: PrintDocumentData["doc"]["type"]): DocTheme {
  const base = {
    navy: "#0F172A",
    border: "#DCE3EE",
    surface: "#F8FAFC",
    ink: "#1E293B",
    muted: "#64748B",
  };
  switch (type) {
    case "QUOTE":
      return { ...base, accent: "#0F766E", accentSoft: "#ECFDF5" };
    case "CREDIT_NOTE":
      return { ...base, accent: "#BE123C", accentSoft: "#FFF1F2" };
    case "ORDER":
    case "PURCHASE_ORDER":
      return { ...base, accent: "#1D4ED8", accentSoft: "#EFF6FF" };
    case "DELIVERY":
      return { ...base, accent: "#334155", accentSoft: "#F1F5F9" };
    default:
      return { ...base, accent: "#4338CA", accentSoft: "#EEF2FF" };
  }
}

function getStatusBadgeColors(status: string): { bg: string; fg: string } {
  switch (status) {
    case "PAID":
    case "RECEIVED":
      return { bg: "#DCFCE7", fg: "#166534" };
    case "VALIDATED":
    case "INVOICED":
    case "ORDERED":
      return { bg: "#E0F2FE", fg: "#075985" };
    case "PARTIALLY_PAID":
    case "PARTIALLY_RECEIVED":
    case "PARTIAL":
      return { bg: "#FEF3C7", fg: "#92400E" };
    case "CANCELLED":
    case "UNPAID":
      return { bg: "#FEE2E2", fg: "#991B1B" };
    default:
      return { bg: "#F1F5F9", fg: "#475569" };
  }
}

/** Normalise les espaces insécables étroits (\u202f) pour un rendu homogène. */
function clean(str: string): string {
  return str.replace(/[\u202f\u00a0]/g, " ");
}

function fmtAmt(n: number): string {
  return clean(amount(Math.round(n)));
}

function resolveLogoBuffer(logoUrl: string | null): Buffer | null {
  if (!logoUrl) {
    const fallback = path.join(process.cwd(), "public/logo.jpg");
    return fs.existsSync(fallback) ? fs.readFileSync(fallback) : null;
  }
  if (logoUrl.startsWith("data:image/")) {
    const b64 = logoUrl.split(",")[1];
    return b64 ? Buffer.from(b64, "base64") : null;
  }
  if (logoUrl.startsWith("/")) {
    const p = path.join(process.cwd(), "public", logoUrl);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  }
  const fallback = path.join(process.cwd(), "public/logo.jpg");
  return fs.existsSync(fallback) ? fs.readFileSync(fallback) : null;
}

// ─── Génération du buffer PDF ────────────────────────────────────────────────

export async function generateDocumentPdfBuffer(data: PrintDocumentData): Promise<Buffer> {
  const { doc: d, company, customer, agency, template, lines, payments } = data;
  const theme = getTheme(d.type);
  const showPrices = template?.showPrices ?? true;
  const showLogo = template?.showLogo ?? true;
  const logoBuf = showLogo ? resolveLogoBuffer(company.logoUrl) : null;

  const qrPayload = `AZSELLPRO|${d.typeLabel}|${d.reference}|${d.issueDate}|${Math.round(d.total)}|${d.currency}|${company.name}`;
  const qrBuffer = await QRCode.toBuffer(qrPayload, {
    width: 140,
    margin: 1,
    color: { dark: theme.navy, light: "#FFFFFF" },
  });

  const pdf = new PDFDocument({
    size: "A4",
    margins: { top: 36, bottom: 50, left: 40, right: 40 },
    bufferPages: true,
    info: {
      Title: `${d.typeLabel} ${d.reference} — ${company.name}`,
      Author: company.name,
      Subject: `${d.typeLabel} ${d.reference}`,
      Creator: "AZsellpro+ ERP",
    },
  });

  const fonts = registerFonts(pdf);
  const chunks: Buffer[] = [];
  pdf.on("data", (c: Buffer) => chunks.push(c));

  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });

  const PAGE_W = pdf.page.width; // 595.28
  const PAGE_H = pdf.page.height; // 841.89
  const ML = 40;
  const MR = 40;
  const CONTENT_W = PAGE_W - ML - MR; // 515.28
  const BOTTOM_LIMIT = PAGE_H - 58;

  // Bande supérieure exécutive
  const drawTopBar = () => {
    pdf.save();
    pdf.rect(0, 0, PAGE_W, 6).fill(theme.navy);
    pdf.rect(0, 6, PAGE_W * 0.42, 2.5).fill(theme.accent);
    pdf.restore();
  };

  drawTopBar();

  let y = 26;

  // ─── En-tête société + titre document ────────────────────────────────────
  const logoSize = 52;
  let brandTextX = ML;
  if (logoBuf) {
    try {
      pdf.save();
      pdf.roundedRect(ML, y, logoSize, logoSize, 6).fillAndStroke("#FFFFFF", theme.border);
      pdf.image(logoBuf, ML + 4, y + 4, { fit: [logoSize - 8, logoSize - 8], align: "center", valign: "center" });
      pdf.restore();
      brandTextX = ML + logoSize + 12;
    } catch {
      brandTextX = ML;
    }
  } else {
    // Monogramme élégant si aucun logo
    const initials = company.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("");
    pdf.save();
    pdf.roundedRect(ML, y, logoSize, logoSize, 8).fill(theme.navy);
    pdf.font(fonts.bold).fontSize(17).fillColor("#FFFFFF").text(initials || "AZ", ML, y + 16, { width: logoSize, align: "center" });
    pdf.restore();
    brandTextX = ML + logoSize + 12;
  }

  const brandMaxW = 250;
  pdf.font(fonts.bold).fontSize(14).fillColor(theme.navy).text(clean(company.name), brandTextX, y, { width: brandMaxW });
  let brandY = pdf.y + 2;

  const legalParts = [
    company.legalForm,
    company.taxId ? `NIU : ${company.taxId}` : null,
    company.rccm ? `RCCM : ${company.rccm}` : null,
    company.shareCapital != null ? `Capital : ${fmtAmt(company.shareCapital)} ${company.currency}` : null,
  ].filter(Boolean) as string[];

  if (legalParts.length > 0) {
    pdf.font(fonts.regular).fontSize(7.5).fillColor(theme.muted).text(clean(legalParts.join("  ·  ")), brandTextX, brandY, { width: brandMaxW, lineGap: 1.5 });
    brandY = pdf.y + 2;
  }

  const contactLines = [
    [company.address, agency ? `Agence ${agency.name} (${agency.code})` : null].filter(Boolean).join(" — "),
    [company.phone ? `Tél. ${company.phone}` : null, company.email].filter(Boolean).join("  ·  "),
  ].filter(Boolean);

  if (contactLines.length > 0) {
    pdf.font(fonts.regular).fontSize(8).fillColor(theme.ink).text(clean(contactLines.join("\n")), brandTextX, brandY, { width: brandMaxW, lineGap: 1.8 });
    brandY = pdf.y;
  }

  // Bloc titre à droite
  const titleBlockW = 195;
  const titleBlockX = PAGE_W - MR - titleBlockW;
  pdf.font(fonts.bold).fontSize(19).fillColor(theme.accent).text(clean(d.typeLabel), titleBlockX, y, {
    width: titleBlockW,
    align: "right",
  });
  let titleY = pdf.y + 4;

  // Pilule référence
  const refText = clean(d.reference);
  pdf.font(fonts.monoBold).fontSize(10.5);
  const refW = Math.min(titleBlockW, pdf.widthOfString(refText) + 18);
  const refBoxX = PAGE_W - MR - refW;
  pdf.save();
  pdf.roundedRect(refBoxX, titleY, refW, 20, 4).fillAndStroke(theme.accentSoft, theme.border);
  pdf.fillColor(theme.navy).text(refText, refBoxX, titleY + 4.5, { width: refW, align: "center" });
  pdf.restore();
  titleY += 25;

  // Badge statut
  const stText = clean(d.statusLabel.toUpperCase());
  const stColors = getStatusBadgeColors(d.status);
  pdf.font(fonts.bold).fontSize(7.5);
  const stW = Math.min(titleBlockW, pdf.widthOfString(stText) + 16);
  const stX = PAGE_W - MR - stW;
  pdf.save();
  pdf.roundedRect(stX, titleY, stW, 16, 8).fill(stColors.bg);
  pdf.fillColor(stColors.fg).text(stText, stX, titleY + 4, { width: stW, align: "center" });
  pdf.restore();
  titleY += 20;

  if (d.parentReference) {
    pdf.font(fonts.regular).fontSize(7.5).fillColor(theme.muted).text(
      clean(`Origine : ${d.parentTypeLabel ?? "Document"} ${d.parentReference}`),
      titleBlockX,
      titleY,
      { width: titleBlockW, align: "right" },
    );
    titleY = pdf.y;
  }

  y = Math.max(brandY, titleY, y + logoSize) + 14;

  // Ligne de séparation
  pdf.save();
  pdf.moveTo(ML, y).lineTo(PAGE_W - MR, y).lineWidth(1).strokeColor(theme.border).stroke();
  pdf.restore();
  y += 14;

  // ─── Cartes Métadonnées & Tiers ──────────────────────────────────────────
  const gap = 14;
  const metaW = 210;
  const partyW = CONTENT_W - metaW - gap;
  const partyX = ML + metaW + gap;

  // Calcul dynamique de la hauteur des deux boîtes
  const metaRows: [string, string][] = [
    ["Date d'émission", clean(dateFr(d.issueDate))],
    ...(d.dueDate ? [[d.type === "QUOTE" ? "Valable jusqu'au" : d.type === "PURCHASE_ORDER" ? "Livraison prévue" : "Échéance", clean(dateFr(d.dueDate))] as [string, string]] : []),
    ...(d.paymentMethod ? [["Règlement", clean(PAYMENT_LABELS[d.paymentMethod] ?? d.paymentMethod)] as [string, string]] : []),
    ["Devise", clean(d.currency)],
    ...(d.creatorName ? [["Établi par", clean(d.creatorName)] as [string, string]] : []),
  ];

  const metaBoxH = Math.max(76, 22 + metaRows.length * 14);
  const partyLinesCount =
    1 +
    (customer ? [customer.address, customer.phone ? `Tél. ${customer.phone}` : null, customer.email].filter(Boolean).length : 0);
  const partyBoxH = Math.max(76, 36 + partyLinesCount * 12);
  const cardH = Math.max(metaBoxH, partyBoxH);

  // Boîte gauche : Détails
  pdf.save();
  pdf.roundedRect(ML, y, metaW, cardH, 6).fillAndStroke(theme.surface, theme.border);
  pdf.restore();
  pdf.font(fonts.bold).fontSize(7.5).fillColor(theme.accent).text("INFORMATIONS", ML + 12, y + 10);
  let my = y + 24;
  for (const [label, val] of metaRows) {
    pdf.font(fonts.regular).fontSize(8).fillColor(theme.muted).text(label, ML + 12, my, { width: 82 });
    pdf.font(fonts.bold).fontSize(8).fillColor(theme.navy).text(val, ML + 94, my, { width: metaW - 106, align: "right" });
    my += 14;
  }

  // Boîte droite : Destinataire
  pdf.save();
  pdf.roundedRect(partyX, y, partyW, cardH, 6).fillAndStroke("#FFFFFF", theme.border);
  // Barre accent verticale à gauche de la carte client
  pdf.rect(partyX, y + 6, 3, cardH - 12).fill(theme.accent);
  pdf.restore();

  pdf.font(fonts.bold).fontSize(7.5).fillColor(theme.accent).text(
    clean((d.partyRoleLabel ?? "Facturé à").toUpperCase()),
    partyX + 14,
    y + 10,
  );
  if (customer) {
    pdf.font(fonts.bold).fontSize(10.5).fillColor(theme.navy).text(clean(customer.name), partyX + 14, y + 23, { width: partyW - 26 });
    let py = pdf.y + 2;
    pdf.font(fonts.mono).fontSize(7.5).fillColor(theme.muted).text(`Code : ${clean(customer.code)}`, partyX + 14, py);
    py = pdf.y + 4;
    const pDetails = [
      customer.address,
      customer.phone ? `Tél. ${customer.phone}` : null,
      customer.email,
    ].filter(Boolean) as string[];
    if (pDetails.length > 0) {
      pdf.font(fonts.regular).fontSize(8.2).fillColor(theme.ink).text(clean(pDetails.join("\n")), partyX + 14, py, {
        width: partyW - 26,
        lineGap: 2,
      });
    }
  } else {
    pdf.font(fonts.bold).fontSize(10).fillColor(theme.navy).text("Client de passage", partyX + 14, y + 26);
  }

  y += cardH + 14;

  // Texte d'en-tête personnalisé (avec interpolation de variables)
  const headerNote = interpolateTemplate(template?.headerText, data);
  if (headerNote) {
    pdf.font(fonts.regular).fontSize(8.5);
    const noteH = pdf.heightOfString(clean(headerNote), { width: CONTENT_W - 20 }) + 14;
    pdf.save();
    pdf.roundedRect(ML, y, CONTENT_W, noteH, 5).fillAndStroke(theme.accentSoft, theme.border);
    pdf.fillColor(theme.ink).text(clean(headerNote), ML + 10, y + 7, { width: CONTENT_W - 20 });
    pdf.restore();
    y += noteH + 10;
  }

  // ─── Tableau des lignes ──────────────────────────────────────────────────
  const cols = showPrices
    ? [
        { key: "idx", label: "#", x: ML, w: 24, align: "center" as const },
        { key: "desc", label: "DÉSIGNATION", x: ML + 24, w: 221, align: "left" as const },
        { key: "qty", label: "QTÉ", x: ML + 245, w: 44, align: "right" as const },
        { key: "pu", label: "P.U. HT", x: ML + 289, w: 74, align: "right" as const },
        { key: "rem", label: "REM.", x: ML + 363, w: 38, align: "right" as const },
        { key: "tva", label: "TVA", x: ML + 401, w: 36, align: "right" as const },
        { key: "tot", label: "TOTAL TTC", x: ML + 437, w: 78.28, align: "right" as const },
      ]
    : [
        { key: "idx", label: "#", x: ML, w: 28, align: "center" as const },
        { key: "sku", label: "RÉFÉRENCE", x: ML + 28, w: 96, align: "left" as const },
        { key: "desc", label: "DÉSIGNATION", x: ML + 124, w: 315, align: "left" as const },
        { key: "qty", label: "QUANTITÉ", x: ML + 439, w: 76.28, align: "right" as const },
      ];

  const drawTableHeader = (topY: number) => {
    pdf.save();
    pdf.roundedRect(ML, topY, CONTENT_W, 24, 4).fill(theme.navy);
    pdf.font(fonts.bold).fontSize(7.3).fillColor("#FFFFFF");
    for (const c of cols) {
      const padL = c.align === "left" ? 6 : 2;
      const padR = c.align === "right" ? 6 : 2;
      pdf.text(c.label, c.x + padL, topY + 8, { width: c.w - padL - padR, align: c.align });
    }
    pdf.restore();
    return topY + 24;
  };

  y = drawTableHeader(y);

  if (lines.length === 0) {
    pdf.font(fonts.regular).fontSize(9).fillColor(theme.muted).text("Aucune ligne sur ce document.", ML, y + 14, { width: CONTENT_W, align: "center" });
    y += 38;
  } else {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const titleText = clean(l.description);
      const subText = clean([l.sku ? `Réf. ${l.sku}` : null, l.unit ? `Unité : ${l.unit}` : null].filter(Boolean).join(" · "));

      const descCol = cols.find((c) => c.key === "desc")!;
      pdf.font(fonts.bold).fontSize(8.5);
      const titleH = pdf.heightOfString(titleText, { width: descCol.w - 12 });
      pdf.font(fonts.regular).fontSize(7.2);
      const subH = subText ? pdf.heightOfString(subText, { width: descCol.w - 12 }) + 2 : 0;
      const rowH = Math.max(24, titleH + subH + 12);

      // Saut de page propre si nécessaire
      if (y + rowH > BOTTOM_LIMIT) {
        pdf.addPage();
        drawTopBar();
        y = 28;
        pdf.font(fonts.bold).fontSize(9).fillColor(theme.navy).text(
          clean(`${d.typeLabel} ${d.reference} — Suite`),
          ML,
          y,
        );
        y = pdf.y + 8;
        y = drawTableHeader(y);
      }

      if (i % 2 === 1) {
        pdf.save();
        pdf.rect(ML, y, CONTENT_W, rowH).fill(theme.surface);
        pdf.restore();
      }

      const textY = y + 6;
      pdf.font(fonts.mono).fontSize(7.8).fillColor(theme.muted).text(String(i + 1), cols[0].x + 2, textY, { width: cols[0].w - 4, align: "center" });

      if (showPrices) {
        pdf.font(fonts.bold).fontSize(8.5).fillColor(theme.ink).text(titleText, descCol.x + 6, textY, { width: descCol.w - 12 });
        if (subText) {
          pdf.font(fonts.regular).fontSize(7.2).fillColor(theme.muted).text(subText, descCol.x + 6, textY + titleH + 1.5, { width: descCol.w - 12 });
        }
        pdf.font(fonts.mono).fontSize(8.2).fillColor(theme.ink);
        pdf.text(clean(String(l.quantity)), cols[2].x + 2, textY, { width: cols[2].w - 8, align: "right" });
        pdf.text(fmtAmt(l.unitPrice), cols[3].x + 2, textY, { width: cols[3].w - 8, align: "right" });
        pdf.fillColor(l.discount > 0 ? theme.accent : theme.muted).text(l.discount > 0 ? `${l.discount}%` : "—", cols[4].x + 2, textY, { width: cols[4].w - 8, align: "right" });
        pdf.fillColor(theme.muted).text(l.taxRate > 0 ? `${l.taxRate}%` : "0%", cols[5].x + 2, textY, { width: cols[5].w - 8, align: "right" });
        pdf.font(fonts.monoBold).fontSize(8.3).fillColor(theme.navy).text(fmtAmt(l.total), cols[6].x + 2, textY, { width: cols[6].w - 8, align: "right" });
      } else {
        pdf.font(fonts.mono).fontSize(8).fillColor(theme.muted).text(clean(l.sku ?? "—"), cols[1].x + 6, textY, { width: cols[1].w - 12 });
        pdf.font(fonts.bold).fontSize(8.5).fillColor(theme.ink).text(titleText, descCol.x + 6, textY, { width: descCol.w - 12 });
        pdf.font(fonts.monoBold).fontSize(8.5).fillColor(theme.navy).text(clean(`${l.quantity}${l.unit ? ` ${l.unit}` : ""}`), cols[3].x + 2, textY, { width: cols[3].w - 8, align: "right" });
      }

      pdf.save();
      pdf.moveTo(ML, y + rowH).lineTo(PAGE_W - MR, y + rowH).lineWidth(0.5).strokeColor(theme.border).stroke();
      pdf.restore();
      y += rowH;
    }
  }

  y += 16;

  // Vérifier qu'on a assez de place pour les totaux + mentions (~180pt)
  if (y + 175 > BOTTOM_LIMIT) {
    pdf.addPage();
    drawTopBar();
    y = 32;
  }

  // ─── Totaux + Arrêté en lettres + QR Code ────────────────────────────────
  const leftColW = 265;
  const rightColW = CONTENT_W - leftColW - 18;
  const rightColX = ML + leftColW + 18;

  let leftY = y;
  if (showPrices) {
    const wordsText = clean(amountInWords(d.total, d.currency));
    const prefixText = clean(amountWordsPrefix(d.type));
    pdf.font(fonts.bold).fontSize(8.5);
    const wordsH = pdf.heightOfString(wordsText, { width: leftColW - 18 });
    const boxH = wordsH + 26;

    pdf.save();
    pdf.roundedRect(ML, leftY, leftColW, boxH, 5).fillAndStroke(theme.surface, theme.border);
    pdf.rect(ML, leftY + 4, 3.5, boxH - 8).fill(theme.accent);
    pdf.font(fonts.regular).fontSize(7.5).fillColor(theme.muted).text(prefixText, ML + 12, leftY + 7, { width: leftColW - 20 });
    pdf.font(fonts.bold).fontSize(8.5).fillColor(theme.navy).text(wordsText, ML + 12, leftY + 19, { width: leftColW - 20 });
    pdf.restore();
    leftY += boxH + 10;
  }

  // Bloc QR + Coordonnées bancaires
  const qrSize = 54;
  pdf.save();
  pdf.roundedRect(ML, leftY, leftColW, qrSize + 12, 5).fillAndStroke("#FFFFFF", theme.border);
  pdf.image(qrBuffer, ML + 8, leftY + 6, { width: qrSize, height: qrSize });
  pdf.font(fonts.bold).fontSize(7.5).fillColor(theme.navy).text("Document certifié AZsellpro+", ML + qrSize + 18, leftY + 10, { width: leftColW - qrSize - 26 });
  pdf.font(fonts.regular).fontSize(7).fillColor(theme.muted).text(
    clean(`Réf. ${d.reference} · Émis le ${dateFr(d.issueDate)}`),
    ML + qrSize + 18,
    leftY + 22,
    { width: leftColW - qrSize - 26 },
  );
  if (company.bankName && company.bankAccount && (d.type === "INVOICE" || d.type === "QUOTE")) {
    pdf.font(fonts.regular).fontSize(7).fillColor(theme.ink).text(
      clean(`Banque : ${company.bankName}\nRIB/IBAN : ${company.bankAccount}`),
      ML + qrSize + 18,
      leftY + 35,
      { width: leftColW - qrSize - 26, lineGap: 1.5 },
    );
  }
  pdf.restore();
  leftY += qrSize + 18;

  // Colonne droite : bloc totaux
  let rightY = y;
  if (showPrices) {
    const grossHt = d.subtotal + d.discount;
    const summaryRows: { label: string; value: string; accent?: boolean }[] = [
      { label: "Total brut HT", value: `${fmtAmt(grossHt)} ${d.currency}` },
      ...(d.discount > 0 ? [{ label: "Remises accordées", value: `- ${fmtAmt(d.discount)} ${d.currency}`, accent: true }] : []),
      { label: "Sous-total HT", value: `${fmtAmt(d.subtotal)} ${d.currency}` },
      { label: "TVA", value: `${fmtAmt(d.taxTotal)} ${d.currency}` },
    ];

    const summaryCardH = summaryRows.length * 18 + 42 + (d.paidAmount > 0 ? 38 : 0);
    pdf.save();
    pdf.roundedRect(rightColX, rightY, rightColW, summaryCardH, 6).fillAndStroke(theme.surface, theme.border);
    pdf.restore();

    let sy = rightY + 10;
    for (const r of summaryRows) {
      pdf.font(fonts.regular).fontSize(8.2).fillColor(theme.muted).text(r.label, rightColX + 12, sy, { width: 108 });
      pdf.font(fonts.monoBold).fontSize(8.4).fillColor(r.accent ? theme.accent : theme.ink).text(clean(r.value), rightColX + 115, sy, {
        width: rightColW - 127,
        align: "right",
      });
      sy += 18;
    }

    // Bandeau NET À PAYER TTC
    sy += 4;
    pdf.save();
    pdf.roundedRect(rightColX + 6, sy, rightColW - 12, 26, 4).fill(theme.navy);
    pdf.font(fonts.bold).fontSize(8.5).fillColor("#FFFFFF").text(
      d.type === "CREDIT_NOTE" ? "TOTAL AVOIR TTC" : "TOTAL TTC",
      rightColX + 14,
      sy + 8,
      { width: 95 },
    );
    pdf.font(fonts.monoBold).fontSize(10.5).fillColor("#FFFFFF").text(
      clean(`${fmtAmt(d.total)} ${d.currency}`),
      rightColX + 100,
      sy + 7,
      { width: rightColW - 114, align: "right" },
    );
    pdf.restore();
    sy += 32;

    if (d.paidAmount > 0) {
      const remaining = Math.max(0, d.total - d.paidAmount);
      pdf.font(fonts.regular).fontSize(8).fillColor(theme.muted).text("Déjà réglé", rightColX + 12, sy + 2, { width: 95 });
      pdf.font(fonts.monoBold).fontSize(8.2).fillColor("#15803D").text(clean(`${fmtAmt(d.paidAmount)} ${d.currency}`), rightColX + 105, sy + 2, {
        width: rightColW - 117,
        align: "right",
      });
      sy += 16;
      pdf.font(fonts.bold).fontSize(8.3).fillColor(theme.navy).text("Reste à payer", rightColX + 12, sy + 2, { width: 95 });
      pdf.font(fonts.monoBold).fontSize(8.8).fillColor(remaining > 0 ? theme.accent : "#15803D").text(
        clean(`${fmtAmt(remaining)} ${d.currency}`),
        rightColX + 105,
        sy + 2,
        { width: rightColW - 117, align: "right" },
      );
    }

    rightY += summaryCardH;
  }

  y = Math.max(leftY, rightY) + 12;

  // ─── Historique des règlements (si présent) ──────────────────────────────
  if (payments && payments.length > 0 && showPrices) {
    const needed = 34 + payments.length * 16;
    if (y + needed > BOTTOM_LIMIT) {
      pdf.addPage();
      drawTopBar();
      y = 32;
    }
    pdf.font(fonts.bold).fontSize(8).fillColor(theme.navy).text("RÈGLEMENTS ENREGISTRÉS", ML, y);
    y += 12;
    for (const p of payments) {
      pdf.save();
      pdf.roundedRect(ML, y, CONTENT_W, 16, 3).fill(theme.surface);
      pdf.restore();
      pdf.font(fonts.regular).fontSize(7.6).fillColor(theme.ink).text(
        clean(`${dateFr(p.date)}  ·  ${p.method}${p.reference ? ` (${p.reference})` : ""}`),
        ML + 8,
        y + 4,
        { width: 340 },
      );
      pdf.font(fonts.monoBold).fontSize(7.8).fillColor(theme.navy).text(
        clean(`${fmtAmt(p.amount)} ${d.currency}`),
        ML + 350,
        y + 4,
        { width: CONTENT_W - 358, align: "right" },
      );
      y += 18;
    }
    y += 8;
  }

  // ─── Cadre signature pour Devis / Bon de livraison ───────────────────────
  if (d.type === "QUOTE" || d.type === "DELIVERY") {
    if (y + 78 > BOTTOM_LIMIT) {
      pdf.addPage();
      drawTopBar();
      y = 32;
    }
    const sigW = (CONTENT_W - 14) / 2;
    pdf.save();
    pdf.roundedRect(ML, y, sigW, 66, 6).fillAndStroke("#FFFFFF", theme.border);
    pdf.roundedRect(ML + sigW + 14, y, sigW, 66, 6).fillAndStroke("#FFFFFF", theme.border);
    pdf.font(fonts.bold).fontSize(7.5).fillColor(theme.muted).text(
      d.type === "QUOTE" ? "ÉMETTEUR — CACHET & SIGNATURE" : "EXPÉDITEUR — MAGASIN / AGENCE",
      ML + 10,
      y + 8,
    );
    pdf.font(fonts.bold).fontSize(7.5).fillColor(theme.accent).text(
      d.type === "QUOTE" ? "BON POUR ACCORD — CLIENT (DATE & SIGNATURE)" : "RÉCEPTIONNAIRE — REÇU CONFORME (NOM, DATE & SIGNATURE)",
      ML + sigW + 24,
      y + 8,
    );
    pdf.font(fonts.regular).fontSize(7.2).fillColor(theme.muted).text(
      d.type === "QUOTE" ? "Précédé de la mention « Lu et approuvé »" : "Date : ____ / ____ / 20____",
      ML + sigW + 24,
      y + 50,
    );
    pdf.restore();
    y += 76;
  }

  // ─── Mentions légales & pied de page personnalisé ────────────────────────
  const legal = interpolateTemplate(template?.legalMentions, data);
  const footer = interpolateTemplate(template?.footerText, data);
  if (legal || footer) {
    const block = clean([legal, footer].filter(Boolean).join("\n"));
    pdf.font(fonts.regular).fontSize(7.5);
    const bh = pdf.heightOfString(block, { width: CONTENT_W });
    if (y + bh + 10 > BOTTOM_LIMIT) {
      pdf.addPage();
      drawTopBar();
      y = 32;
    }
    pdf.font(fonts.regular).fontSize(7.5).fillColor(theme.muted).text(block, ML, y, {
      width: CONTENT_W,
      lineGap: 2,
    });
  }

  // ─── Pied de page paginé sur toutes les pages ────────────────────────────
  const range = pdf.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    pdf.switchToPage(i);
    const fy = PAGE_H - 36;
    pdf.save();
    pdf.moveTo(ML, fy).lineTo(PAGE_W - MR, fy).lineWidth(0.6).strokeColor(theme.border).stroke();
    pdf.font(fonts.regular).fontSize(7).fillColor(theme.muted);
    pdf.text(clean(`${company.name} · ${d.reference}`), ML, fy + 8, { width: 200, align: "left" });
    pdf.text("Document généré par AZsellpro+", ML + 170, fy + 8, { width: 175, align: "center" });
    pdf.text(`Page ${i + 1} / ${range.count}`, PAGE_W - MR - 90, fy + 8, { width: 90, align: "right" });
    pdf.restore();
  }

  pdf.end();
  return done;
}
