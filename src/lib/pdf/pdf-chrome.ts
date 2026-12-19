import QRCode from "qrcode";
import { dateFr } from "@/lib/format";
import { DEFAULT_PDF_STYLE, type PdfStyle } from "@/lib/pdf/pdf-templates";

export type { PdfStyle };

// Habillage commun à TOUS les PDF (états, rapports, factures, devis, avoirs,
// bons…) : bandeau dégradé, en-tête des pages de suite et pied de page.
// Toute modification du style se fait ici.

export const PDF_STYLE: PdfStyle = DEFAULT_PDF_STYLE;

export const PAGE_MARGIN = 40;
/** Hauteur du bandeau de première page. */
export const BAND_H = 112;
/** Ordonnée de reprise du contenu sur les pages de suite. */
export const RUNNING_TOP = 42;

/** Espace réservé au pied de page : le contenu s'arrête avant. */
export const FOOTER_H = 70;
const QR_SIZE = 46;

/** QR code d'authentification, imprimé au pied de chaque page. */
export function authQrCode(parts: (string | number | null | undefined)[]): Promise<Buffer> {
  return QRCode.toBuffer(["AZSELLPRO", ...parts.map((p) => String(p ?? ""))].join("|"), {
    width: 240,
    margin: 0,
    errorCorrectionLevel: "M",
    color: { dark: PDF_STYLE.navy, light: "#FFFFFF" },
  });
}

export interface PdfFonts { regular: string; bold: string; mono: string; monoBold: string }

export interface PdfBannerCompany {
  name: string;
  legalForm?: string | null;
  taxId?: string | null;
  rccm?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
}

const clean = (s: string) => s.replace(/[  ]/g, " ");

export function brandGradient(pdf: PDFKit.PDFDocument, x: number, y: number, w: number, style: PdfStyle = PDF_STYLE) {
  const g = pdf.linearGradient(x, y, x + w, y);
  g.stop(0, style.brandFrom).stop(1, style.brandTo);
  return g;
}

/** Filet sous l'en-tête : doré, ou liseré multicolore du modèle. */
function drawRule(pdf: PDFKit.PDFDocument, y: number, h: number, style: PdfStyle, x = 0, w = pdf.page.width) {
  pdf.save();
  if (style.stripe?.length) {
    const seg = w / style.stripe.length;
    style.stripe.forEach((c, i) => pdf.rect(x + i * seg, y, seg + 0.5, h).fill(c));
  } else {
    pdf.rect(x, y, w, h).fill(style.gold);
  }
  pdf.restore();
}

/** Une ligne : réduit la police jusqu'à `minSize`, puis tronque avec « … ». */
export function fitText(
  pdf: PDFKit.PDFDocument, text: string, x: number, y: number, width: number,
  opts: { font: string; size: number; minSize?: number; color: string; align?: "left" | "right" | "center" },
) {
  let size = opts.size;
  const min = opts.minSize ?? Math.max(5.5, opts.size - 2.5);
  let t = clean(text);
  pdf.font(opts.font).fontSize(size);
  while (size > min && pdf.widthOfString(t) > width) {
    size -= 0.25;
    pdf.fontSize(size);
  }
  if (pdf.widthOfString(t) > width) {
    while (t.length > 1 && pdf.widthOfString(`${t}…`) > width) t = t.slice(0, -1);
    t = `${t.trimEnd()}…`;
  }
  pdf.fillColor(opts.color).text(t, x, y, { width, align: opts.align ?? "left", lineBreak: false });
}

/** Bandeau de première page. Renvoie son ordonnée basse (filet compris). */
export function drawBanner(
  pdf: PDFKit.PDFDocument, fonts: PdfFonts,
  input: {
    company: PdfBannerCompany;
    logo: Buffer | null;
    title: string;
    badge: string;
    subtitle?: string;
    /** Agence émettrice : son adresse et son téléphone sont imprimés sous les coordonnées de la société. */
    agency?: { name: string; code: string; address?: string | null; phone?: string | null } | null;
    /** Modèle de document de l'entreprise (`pdf-templates.ts`). */
    style?: PdfStyle;
  },
): number {
  const PAGE_W = pdf.page.width;
  const ML = PAGE_MARGIN;
  const CONTENT_W = PAGE_W - ML * 2;
  const { company } = input;
  const st = input.style ?? PDF_STYLE;
  const band = st.header === "band";
  // Couleurs du texte selon le fond (bandeau coloré ou papier blanc).
  const cName = band ? "#FFFFFF" : st.navy;
  const cSub = band ? st.onBrand : st.muted;
  const cTitle = band ? "#FFFFFF" : st.accent;

  pdf.save();
  if (band) {
    pdf.rect(0, 0, PAGE_W, BAND_H).fill(brandGradient(pdf, 0, 0, PAGE_W, st));
    pdf.fillOpacity(0.08).fillColor("#FFFFFF");
    pdf.circle(PAGE_W - 60, 8, 90).fill();
    pdf.circle(PAGE_W * 0.55, BAND_H + 30, 60).fill();
    pdf.fillOpacity(1);
    pdf.restore();
    drawRule(pdf, BAND_H, 3, st);
  } else if (st.header === "classic") {
    // Papier blanc, cartouche teinté discret à droite et filet épais.
    pdf.rect(0, 0, PAGE_W, BAND_H).fill("#FFFFFF");
    pdf.rect(PAGE_W * 0.52, 0, PAGE_W * 0.48, BAND_H).fill(st.accentSoft);
    pdf.restore();
    pdf.save();
    pdf.rect(0, BAND_H - 1, PAGE_W, 4).fill(brandGradient(pdf, 0, BAND_H - 1, PAGE_W, st));
    pdf.restore();
  } else {
    // Minimaliste : fine barre de couleur en tête de page et filet clair.
    pdf.rect(0, 0, PAGE_W, 5).fill(brandGradient(pdf, 0, 0, PAGE_W, st));
    pdf.moveTo(ML, BAND_H + 1).lineTo(PAGE_W - ML, BAND_H + 1).lineWidth(0.8).strokeColor(st.accentLine).stroke();
    pdf.restore();
  }

  const y = 10;
  const LOGO = 90;
  const textX = ML + LOGO + 16;
  pdf.save();
  let drawn = false;
  if (input.logo) {
    try {
      // Logo détouré, posé directement sur l'en-tête (débord dans la marge pour rester grand).
      pdf.image(input.logo, ML - 26, 8, { fit: [LOGO + 34, BAND_H - 14], align: "center", valign: "center" });
      drawn = true;
    } catch {
      drawn = false;
    }
  }
  if (!drawn) {
    pdf.roundedRect(ML, y + 4, LOGO, LOGO, 12).fill(band ? "#FFFFFF" : st.accentSoft);
    const initials = company.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
    pdf.font(fonts.bold).fontSize(30).fillColor(band ? st.brandFrom : st.accent).text(initials || "•", ML, y + 34, { width: LOGO, align: "center" });
  }
  pdf.restore();

  // Colonne de gauche : les lignes occupent toute la hauteur du logo.
  const leftW = CONTENT_W * 0.5 - (textX - ML);
  pdf.font(fonts.bold).fontSize(16);
  if (pdf.widthOfString(clean(company.name)) > leftW) pdf.fontSize(12.5);
  pdf.fillColor(cName).text(clean(company.name), textX, y + 4, { width: leftW });
  pdf.y += 2.5;
  const legal = [company.legalForm, company.taxId ? `NIU : ${company.taxId}` : null, company.rccm ? `RCCM : ${company.rccm}` : null]
    .filter(Boolean).join(" · ");
  if (legal) {
    pdf.font(fonts.regular).fontSize(8.5).fillColor(cSub).text(clean(legal), textX, pdf.y, { width: leftW });
    pdf.y += 2.5;
  }
  // Le numéro de téléphone reste d'un seul tenant (espaces insécables).
  const contact = [company.address && clean(company.address), company.phone && clean(company.phone).replace(/ /g, "\u00a0"), company.email].filter(Boolean).join(" · ");
  if (contact) {
    pdf.font(fonts.regular).fontSize(8).fillColor(cSub).text(contact, textX, pdf.y, { width: leftW });
    pdf.y += 2.5;
  }
  if (input.agency) {
    const a = input.agency;
    const agencyLine = [
      `Agence ${a.name} (${a.code})`,
      a.address && clean(a.address),
      a.phone && `Tél. ${clean(a.phone).replace(/ /g, "\u00a0")}`,
    ].filter(Boolean).join(" · ");
    pdf.font(fonts.bold).fontSize(8.5).fillColor(band ? st.onBrand : st.navy).text(clean(agencyLine), textX, pdf.y, { width: leftW });
  }

  const rightW = CONTENT_W * 0.46;
  const rightX = PAGE_W - ML - rightW;
  pdf.font(fonts.bold).fontSize(st.header === "minimal" ? 22 : 19).fillColor(cTitle)
    .text(clean(st.header === "minimal" ? input.title.toUpperCase() : input.title), rightX, y + 14, { width: rightW, align: "right", characterSpacing: st.header === "minimal" ? 1.2 : 0 });
  pdf.font(fonts.bold).fontSize(8.5);
  const badge = clean(input.badge);
  const badgeW = Math.min(rightW, pdf.widthOfString(badge) + 20);
  const badgeY = pdf.y + 5;
  pdf.save();
  if (st.header === "minimal") pdf.roundedRect(PAGE_W - ML - badgeW, badgeY, badgeW, 18, 9).lineWidth(1).stroke(st.accent);
  else pdf.roundedRect(PAGE_W - ML - badgeW, badgeY, badgeW, 18, 9).fill(band ? st.gold : st.accent);
  pdf.restore();
  pdf.font(fonts.bold).fontSize(8.5).fillColor(band ? st.navy : st.header === "minimal" ? st.accent : "#FFFFFF")
    .text(badge, PAGE_W - ML - badgeW, badgeY + 4.5, { width: badgeW, align: "center", lineBreak: false });
  if (input.subtitle) {
    pdf.font(fonts.regular).fontSize(7.5).fillColor(cSub).text(clean(input.subtitle), rightX, badgeY + 24, { width: rightW, align: "right" });
  }
  return BAND_H + 3;
}

/** En-tête allégé d'une page de suite (rappel du titre). */
export function drawRunningHeader(pdf: PDFKit.PDFDocument, fonts: PdfFonts, left: string, right: string, style: PdfStyle = PDF_STYLE) {
  const PAGE_W = pdf.page.width;
  const half = (PAGE_W - PAGE_MARGIN * 2) / 2;
  const band = style.header === "band";
  pdf.save();
  if (band) {
    pdf.rect(0, 0, PAGE_W, 28).fill(brandGradient(pdf, 0, 0, PAGE_W, style));
  } else {
    pdf.rect(0, 0, PAGE_W, 4).fill(brandGradient(pdf, 0, 0, PAGE_W, style));
    pdf.moveTo(PAGE_MARGIN, 28).lineTo(PAGE_W - PAGE_MARGIN, 28).lineWidth(0.6).strokeColor(style.accentLine).stroke();
  }
  pdf.restore();
  fitText(pdf, left, PAGE_MARGIN, 10, half - 6, { font: fonts.bold, size: 8.5, color: band ? "#FFFFFF" : style.navy });
  fitText(pdf, right, PAGE_MARGIN + half, 10.5, half, { font: fonts.regular, size: 7.8, color: band ? style.onBrand : style.muted, align: "right" });
}

/** Pied de page paginé, à appeler une fois toutes les pages écrites. */
export function drawFooters(
  pdf: PDFKit.PDFDocument, fonts: PdfFonts,
  input: { companyName: string; editedBy?: string | null; confidential?: boolean; reference: string; qr: Buffer; style?: PdfStyle },
) {
  const now = new Date();
  const stamp = `${dateFr(now)} à ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
  const range = pdf.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    pdf.switchToPage(i);
    pdf.page.margins.bottom = 0; // évite toute pagination automatique en pied de page
    const PAGE_W = pdf.page.width;
    const PAGE_H = pdf.page.height;
    const ML = PAGE_MARGIN;
    const CONTENT_W = PAGE_W - ML * 2;
    const fy = PAGE_H - 58;
    // La colonne de droite du pied de page est celle du QR code.
    const TEXT_W = CONTENT_W - QR_SIZE - 10;
    pdf.save();
    pdf.rect(0, PAGE_H - 5, PAGE_W, 5).fill(brandGradient(pdf, 0, PAGE_H - 5, PAGE_W, input.style));
    pdf.moveTo(ML, fy).lineTo(PAGE_W - ML, fy).lineWidth(0.6).strokeColor((input.style ?? PDF_STYLE).accentLine).stroke();
    const left = `${input.companyName} — Édité le ${stamp}${input.editedBy ? ` par ${input.editedBy}` : ""}`;
    fitText(pdf, left, ML, fy + 8, TEXT_W * 0.46, { font: fonts.regular, size: 6.8, minSize: 5.5, color: PDF_STYLE.muted });
    fitText(
      pdf, `${input.confidential ? "Confidentiel — usage interne · " : ""}SYSCOHADA révisé · AZsellpro+`,
      ML + TEXT_W * 0.47, fy + 8, TEXT_W * 0.4,
      { font: fonts.regular, size: 6.8, minSize: 5.5, color: PDF_STYLE.muted, align: "center" },
    );
    fitText(pdf, `Page ${i + 1} / ${range.count}`, ML + TEXT_W * 0.88, fy + 8, TEXT_W * 0.12, { font: fonts.bold, size: 6.8, color: PDF_STYLE.muted, align: "right" });
    pdf.font(fonts.mono).fontSize(6).fillColor("#94A3B8")
      .text(clean(input.reference), ML, fy + 22, { width: TEXT_W, align: "right", lineBreak: false });
    fitText(pdf, "Scannez le QR code pour authentifier ce document", ML, fy + 22, TEXT_W * 0.55, { font: fonts.regular, size: 6.4, minSize: 5.4, color: PDF_STYLE.muted });
    pdf.image(input.qr, PAGE_W - ML - QR_SIZE, fy + 4, { width: QR_SIZE, height: QR_SIZE });
    pdf.restore();
  }
}
