import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { amount, dateFr } from "@/lib/format";
import { logoPngBuffer } from "@/lib/logo-cutout";
import {
  amountInWords,
  amountWordsPrefix,
  interpolateTemplate,
  PAYMENT_LABELS,
  type PrintDocumentData,
} from "@/lib/document-helpers";
import {
  authQrCode, BAND_H, FOOTER_H, brandGradient, drawBanner, drawFooters, drawRunningHeader, fitText, PDF_STYLE, RUNNING_TOP,
} from "@/lib/pdf/pdf-chrome";
import { resolvePdfStyle } from "@/lib/pdf/pdf-templates";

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

/** Normalise les espaces insécables étroits (\u202f) pour un rendu homogène. */
function clean(str: string): string {
  return str.replace(/[\u202f\u00a0]/g, " ");
}

function fmtAmt(n: number): string {
  return clean(amount(Math.round(n)));
}

/** PDFKit n'accepte que PNG et JPEG : on vérifie la signature du fichier. */
function isPdfImage(buf: Buffer | null): buf is Buffer {
  if (!buf || buf.length < 8) return false;
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const jpg = buf[0] === 0xff && buf[1] === 0xd8;
  return png || jpg;
}

// ─── Génération du buffer PDF ────────────────────────────────────────────────

export async function generateDocumentPdfBuffer(data: PrintDocumentData): Promise<Buffer> {
  const { doc: d, company, customer, agency, template, lines, payments } = data;
  // Modèle choisi par l'entreprise (onboarding ou Identité visuelle).
  const theme = company.pdfTemplate ? resolvePdfStyle(company.pdfTemplate) : PDF_STYLE;
  const lined = theme.table === "lined";
  const showPrices = template?.showPrices ?? true;
  const showLogo = template?.showLogo ?? true;
  // Logo défini par l'administrateur, détouré. Aucun logo de la plateforme n'est substitué.
  const logoRaw = showLogo ? await logoPngBuffer(company.logoUrl) : null;
  const logoBuf = isPdfImage(logoRaw) ? logoRaw : null;

  const qrBuffer = await authQrCode([d.typeLabel, d.reference, d.issueDate, Math.round(d.total), d.currency, company.name]);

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
  const BOTTOM_LIMIT = PAGE_H - FOOTER_H;

  const grad = (x: number, yy: number, w: number) => brandGradient(pdf, x, yy, w, theme);
  const nextPage = () => {
    pdf.addPage();
    drawRunningHeader(pdf, fonts, company.name, `${d.typeLabel} ${d.reference}`, theme);
    return RUNNING_TOP;
  };

  // ─── En-tête ─────────────────────────────────────────────────────────────
  const origin = d.parentReference ? `Origine : ${d.parentTypeLabel ?? "Document"} ${d.parentReference}` : "";
  const agencyText = agency ? `Agence ${agency.name} (${agency.code})` : null;
  let y = 0;

  // Papier à en-tête chargé par l'administrateur : il remplace logo et raison sociale.
  const bannerBuf = company.headerImageUrl?.startsWith("data:image/")
    ? Buffer.from(company.headerImageUrl.split(",")[1] ?? "", "base64")
    : null;
  if (bannerBuf && bannerBuf.length > 0) {
    try {
      const img = (pdf as unknown as { openImage: (b: Buffer) => { width: number; height: number } }).openImage(bannerBuf);
      const h = Math.min(95, (CONTENT_W * img.height) / Math.max(1, img.width));
      const w = Math.min(CONTENT_W, (h * img.width) / Math.max(1, img.height));
      pdf.image(bannerBuf, ML + (CONTENT_W - w) / 2, 16, { width: w, height: h });
      const top = 16 + h + 10;
      pdf.save();
      pdf.rect(0, top, PAGE_W, 34).fill(grad(0, top, PAGE_W));
      pdf.rect(0, top + 34, PAGE_W, 3).fill(theme.gold);
      pdf.restore();
      fitText(pdf, [d.typeLabel, agencyText].filter(Boolean).join(" — "), ML, top + 11, CONTENT_W * 0.6, { font: fonts.bold, size: 13, color: "#FFFFFF" });
      fitText(pdf, d.reference, ML + CONTENT_W * 0.6, top + 12, CONTENT_W * 0.4, { font: fonts.bold, size: 11, color: "#FFFFFF", align: "right" });
      y = top + 34 + 17;
    } catch {
      y = 0;
    }
  }
  if (y === 0) {
    drawBanner(pdf, fonts, {
      company,
      logo: logoBuf,
      title: d.typeLabel,
      badge: d.reference,
      subtitle: origin,
      agency: agency ? { name: agency.name, code: agency.code, address: agency.address, phone: agency.phone ?? null } : null,
      style: theme,
    });
    y = BAND_H + 18;
  }

  // ─── Cartouche d'informations (même habillage que les états) ──────────────
  type Field = [string, string];
  const dueLabel = d.type === "QUOTE" ? "Valable jusqu'au" : d.type === "PURCHASE_ORDER" ? "Livraison prévue" : "Échéance";
  const columns: Field[][] = [
    [
      ["Date d'émission", dateFr(d.issueDate)],
      ...(d.dueDate ? [[dueLabel, dateFr(d.dueDate)] as Field] : []),
      ...(d.paymentMethod ? [["Règlement", PAYMENT_LABELS[d.paymentMethod] ?? d.paymentMethod] as Field] : []),
    ],
    [
      ["Statut", d.statusLabel],
      ["Devise", d.currency],
      ...(d.creatorName ? [["Établi par", d.creatorName] as Field] : []),
    ],
  ];
  const partyW = CONTENT_W * 0.46;
  const colW = (CONTENT_W - partyW) / 2;
  const partyDetails = customer
    ? clean([`Code : ${customer.code}`, customer.address, customer.phone ? `Tél. ${customer.phone}` : null, customer.email].filter(Boolean).join("\n"))
    : "";
  const partyName = clean(customer?.name ?? "Client de passage");
  pdf.font(fonts.bold).fontSize(10);
  const nameH = pdf.heightOfString(partyName, { width: partyW - 24 });
  pdf.font(fonts.regular).fontSize(7.8);
  const detailsH = partyDetails ? pdf.heightOfString(partyDetails, { width: partyW - 24, lineGap: 1.5 }) : 0;
  const boxH = Math.max(34 + nameH + detailsH, 14 + Math.max(...columns.map((c) => c.length)) * 26);

  pdf.save();
  pdf.roundedRect(ML, y, CONTENT_W, boxH, 7).fillAndStroke(theme.surface, theme.border);
  pdf.restore();
  pdf.font(fonts.bold).fontSize(6.8).fillColor(theme.muted).text(clean((d.partyRoleLabel ?? "Facturé à").toUpperCase()), ML + 12, y + 8);
  pdf.font(fonts.bold).fontSize(10).fillColor(theme.navy).text(partyName, ML + 12, y + 19, { width: partyW - 24 });
  if (partyDetails) {
    pdf.font(fonts.regular).fontSize(7.8).fillColor(theme.muted).text(partyDetails, ML + 12, y + 22 + nameH, { width: partyW - 24, lineGap: 1.5 });
  }
  columns.forEach((fields, c) => {
    const x = ML + partyW + c * colW + 8;
    fields.forEach(([label, value], i) => {
      const top = y + 8 + i * 26;
      fitText(pdf, label.toUpperCase(), x, top, colW - 16, { font: fonts.bold, size: 6.8, color: theme.muted });
      fitText(pdf, value, x, top + 10, colW - 16, { font: fonts.bold, size: 8.5, minSize: 6.5, color: theme.navy });
    });
  });

  y += boxH + 12;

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

  // ─── Tableau des lignes (même habillage que les états) ────────────────────
  pdf.font(fonts.bold).fontSize(11).fillColor(theme.navy).text("Détail des articles", ML, y, { width: CONTENT_W });
  y = pdf.y + 6;

  type Col = { key: string; label: string; w: number; num?: boolean };
  const layout: Col[] = showPrices
    ? [
        { key: "ref", label: "Référence", w: 68 },
        { key: "desc", label: "Désignation", w: 171.28 },
        { key: "qty", label: "Qté", w: 38, num: true },
        { key: "pu", label: "P.U. HT", w: 72, num: true },
        { key: "rem", label: "Rem.", w: 36, num: true },
        { key: "tva", label: "TVA", w: 34, num: true },
        { key: "tot", label: "Total TTC", w: 96, num: true },
      ]
    : [
        { key: "ref", label: "Référence", w: 100 },
        { key: "desc", label: "Désignation", w: 335.28 },
        { key: "qty", label: "Quantité", w: 80, num: true },
      ];
  let offset = ML;
  const cols = layout.map((c) => {
    const col = { ...c, x: offset };
    offset += c.w;
    return col;
  });
  const cell = (c: (typeof cols)[number], text: string, top: number) =>
    pdf.text(clean(text), c.x + 6, top, { width: c.w - 12, align: c.num ? "right" : "left" });

  const drawTableHeader = (topY: number) => {
    pdf.save();
    if (lined) {
      pdf.moveTo(ML, topY + 22).lineTo(ML + CONTENT_W, topY + 22).lineWidth(1.4).strokeColor(theme.accent).stroke();
    } else {
      pdf.roundedRect(ML, topY, CONTENT_W, 22, 4).fill(grad(ML, topY, CONTENT_W));
    }
    pdf.restore();
    pdf.font(fonts.bold).fontSize(7.2).fillColor(lined ? theme.accent : "#FFFFFF");
    for (const c of cols) cell(c, c.label, topY + 7);
    return topY + 22;
  };
  const continued = () => {
    y = nextPage();
    pdf.font(fonts.bold).fontSize(9).fillColor(theme.navy).text(clean(`${d.typeLabel} ${d.reference} (suite)`), ML, y);
    y = pdf.y + 6;
    y = drawTableHeader(y);
  };

  y = drawTableHeader(y);

  if (lines.length === 0) {
    pdf.font(fonts.regular).fontSize(9).fillColor(theme.muted).text("Aucune ligne sur ce document.", ML, y + 14, { width: CONTENT_W, align: "center" });
    y += 38;
  } else {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const values: Record<string, string> = {
        ref: l.sku ?? "—",
        desc: l.description,
        qty: `${l.quantity}`,
        pu: fmtAmt(l.unitPrice),
        rem: l.discount > 0 ? `${l.discount}%` : "—",
        tva: `${l.taxRate > 0 ? l.taxRate : 0}%`,
        tot: fmtAmt(l.total),
      };
      let rowH = 17;
      for (const c of cols) {
        pdf.font(c.num ? fonts.mono : fonts.regular).fontSize(7.8);
        rowH = Math.max(rowH, pdf.heightOfString(clean(values[c.key]), { width: c.w - 12 }) + 8);
      }
      if (y + rowH > BOTTOM_LIMIT) continued();

      if (i % 2 === 1 && !lined) {
        pdf.save();
        pdf.rect(ML, y, CONTENT_W, rowH).fill(theme.surface);
        pdf.restore();
      }
      for (const c of cols) {
        pdf.font(c.num ? fonts.mono : fonts.regular).fontSize(7.8).fillColor(theme.ink);
        cell(c, values[c.key], y + 4.5);
      }
      pdf.save();
      pdf.moveTo(ML, y + rowH).lineTo(PAGE_W - MR, y + rowH).lineWidth(0.4).strokeColor(theme.border).stroke();
      pdf.restore();
      y += rowH;
    }

    // Ligne de total en bandeau, comme sur les états.
    if (y + 20 > BOTTOM_LIMIT) continued();
    const quantity = Math.round(lines.reduce((a, l) => a + l.quantity, 0) * 1000) / 1000;
    pdf.save();
    if (lined) {
      pdf.rect(ML, y, CONTENT_W, 20).fill(theme.accentSoft);
      pdf.moveTo(ML, y + 20).lineTo(ML + CONTENT_W, y + 20).lineWidth(1.4).strokeColor(theme.accent).stroke();
    } else {
      pdf.rect(ML, y, CONTENT_W, 20).fill(grad(ML, y, CONTENT_W));
    }
    pdf.restore();
    pdf.font(fonts.bold).fontSize(7.8).fillColor(lined ? theme.navy : "#FFFFFF");
    cell(cols[0], "Total", y + 6);
    pdf.font(fonts.monoBold);
    cell(cols.find((c) => c.key === "qty")!, `${quantity}`, y + 6);
    if (showPrices) cell(cols[cols.length - 1], fmtAmt(d.total), y + 6);
    y += 20;
  }

  y += 16;

  // Vérifier qu'on a assez de place pour les totaux + mentions (~180pt)
  if (y + 175 > BOTTOM_LIMIT) y = nextPage();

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

  // Certification SFEC (QR officiel) ou coordonnées bancaires.
  const sfec = d.sfec;
  const bank = !sfec && company.bankName && company.bankAccount && (d.type === "INVOICE" || d.type === "QUOTE");
  if (sfec) {
    const sfecQr = sfec.qrCode?.startsWith("data:image/") ? Buffer.from(sfec.qrCode.split(",")[1] ?? "", "base64") : null;
    const qrSize = sfecQr && sfecQr.length ? 54 : 0;
    const tx = ML + (qrSize ? qrSize + 18 : 12);
    const tw = leftColW - (tx - ML) - 8;
    pdf.save();
    pdf.roundedRect(ML, leftY, leftColW, 66, 5).fillAndStroke("#FFFFFF", theme.border);
    if (qrSize) pdf.image(sfecQr!, ML + 8, leftY + 6, { width: qrSize, height: qrSize });
    pdf.font(fonts.bold).fontSize(7.5).fillColor(theme.navy).text(
      `Facture électronique certifiée — SFEC / DGID${sfec.env === "sandbox" ? " (TEST)" : ""}`,
      tx, leftY + 10, { width: tw },
    );
    pdf.font(fonts.regular).fontSize(7).fillColor(theme.muted).text(
      clean(`Code ${sfec.shortSignature} · Certifiée le ${sfec.certificationDate ? dateFr(sfec.certificationDate.slice(0, 10)) : "—"}`),
      tx, leftY + 22, { width: tw },
    );
    pdf.font(fonts.mono).fontSize(5.5).fillColor(theme.muted).text(clean(`Signature ${sfec.signature}`), tx, leftY + 34, { width: tw });
    pdf.restore();
    leftY += 72;
  } else if (bank) {
    pdf.save();
    pdf.roundedRect(ML, leftY, leftColW, 40, 5).fillAndStroke("#FFFFFF", theme.border);
    pdf.font(fonts.regular).fontSize(7.5).fillColor(theme.ink).text(
      clean(`Banque : ${company.bankName}\nRIB/IBAN : ${company.bankAccount}`),
      ML + 12, leftY + 10, { width: leftColW - 20, lineGap: 2 },
    );
    pdf.restore();
    leftY += 46;
  }

  // Colonne droite : bloc totaux
  let rightY = y;
  if (showPrices) {
    const grossHt = d.subtotal + d.discount;
    const summaryRows: { label: string; value: string; accent?: boolean }[] = [
      { label: "Total brut HT", value: `${fmtAmt(grossHt)} ${d.currency}` },
      ...(d.discount > 0 ? [{ label: "Remises accordées", value: `- ${fmtAmt(d.discount)} ${d.currency}`, accent: true }] : []),
      { label: "Sous-total HT", value: `${fmtAmt(d.subtotal)} ${d.currency}` },
      { label: "TVA", value: `${fmtAmt(d.taxTotal)} ${d.currency}` },
      ...(d.centimes ? [{ label: "Centimes additionnels", value: `${fmtAmt(d.centimes)} ${d.currency}` }] : []),
    ];

    const showPaid = d.paidAmount > 0 || d.type === "INVOICE";
    const balance = d.accountBalance ?? null;
    const summaryCardH = summaryRows.length * 18 + 42 + (showPaid ? 38 : 0) + (balance != null ? 18 : 0);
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
    pdf.roundedRect(rightColX + 6, sy, rightColW - 12, 26, 6).fill(grad(rightColX + 6, sy, rightColW - 12));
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

    if (showPaid) {
      const remaining = Math.max(0, d.total - d.paidAmount);
      pdf.font(fonts.regular).fontSize(8).fillColor(theme.muted).text(d.type === "CREDIT_NOTE" ? "Déjà remboursé" : d.type === "INVOICE" ? "Acompte / réglé" : "Déjà réglé",rightColX + 12, sy + 2, { width: 95 });
      pdf.font(fonts.monoBold).fontSize(8.2).fillColor("#15803D").text(clean(`${fmtAmt(d.paidAmount)} ${d.currency}`), rightColX + 105, sy + 2, {
        width: rightColW - 117,
        align: "right",
      });
      sy += 16;
      pdf.font(fonts.bold).fontSize(8.3).fillColor(theme.balance).text(d.type === "CREDIT_NOTE" ? "Reste à rembourser" : "Reste à payer", rightColX + 12, sy + 2, { width: 95 });
      pdf.font(fonts.monoBold).fontSize(8.8).fillColor(theme.balance).text(
        clean(`${fmtAmt(remaining)} ${d.currency}`),
        rightColX + 105,
        sy + 2,
        { width: rightColW - 117, align: "right" },
      );
    }

    if (balance != null) {
      sy += 18;
      const color = theme.balance;
      const sign = balance < -0.005 ? "- " : balance > 0.005 ? "+ " : "";
      pdf.font(fonts.bold).fontSize(8.3).fillColor(color).text("Solde client", rightColX + 12, sy + 2, { width: 95 });
      pdf.font(fonts.monoBold).fontSize(8.8).fillColor(color).text(
        clean(`${sign}${fmtAmt(Math.abs(balance))} ${d.currency}`),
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
    if (y + needed > BOTTOM_LIMIT) y = nextPage();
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
    if (y + 78 > BOTTOM_LIMIT) y = nextPage();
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
    if (y + bh + 10 > BOTTOM_LIMIT) y = nextPage();
    pdf.font(fonts.regular).fontSize(7.5).fillColor(theme.muted).text(block, ML, y, {
      width: CONTENT_W,
      lineGap: 2,
    });
  }

  // ─── Pied de page paginé sur toutes les pages ────────────────────────────
  drawFooters(pdf, fonts, { companyName: company.name, reference: `Réf. ${d.reference}`, qr: qrBuffer, style: theme });

  pdf.end();
  return done;
}
