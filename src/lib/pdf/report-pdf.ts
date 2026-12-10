import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import PDFDocument from "pdfkit";
import { dateFr } from "@/lib/format";

// Moteur de rapports PDF « exécutifs » (A4) — rendu professionnel commun à
// tous les états : rapports de direction, grand livre par compte, balance,
// liasse DSF, exports de tableaux.
//
// Éléments de mise en page :
//  • en-tête société (logo, forme juridique, NIU, RCCM, coordonnées) et
//    titre / badge de période ; en-tête allégé sur les pages suivantes ;
//  • cartouche de métadonnées (jusqu'à 6) et indicateurs clés (jusqu'à 8,
//    variation colorée) ;
//  • blocs ordonnés : titres de chapitre, textes d'analyse, graphiques en
//    barres, tableaux avec lignes d'ouverture / sous-total / total ;
//  • visas et signatures, mention de confidentialité, pagination et
//    empreinte SHA-256 des données imprimées (contrôle d'intégrité).

const FONT_DIR = path.join(process.cwd(), "src/lib/pdf/fonts");
const FONT_PATHS = {
  regular: path.join(FONT_DIR, "DejaVuSans.ttf"),
  bold: path.join(FONT_DIR, "DejaVuSans-Bold.ttf"),
  mono: path.join(FONT_DIR, "DejaVuSansMono.ttf"),
  monoBold: path.join(FONT_DIR, "DejaVuSansMono-Bold.ttf"),
};

function registerFonts(doc: PDFKit.PDFDocument) {
  const hasDejaVu = Object.values(FONT_PATHS).every((p) => fs.existsSync(p));
  if (hasDejaVu) {
    doc.registerFont("Sans", FONT_PATHS.regular);
    doc.registerFont("SansBold", FONT_PATHS.bold);
    doc.registerFont("Mono", FONT_PATHS.mono);
    doc.registerFont("MonoBold", FONT_PATHS.monoBold);
    return { regular: "Sans", bold: "SansBold", mono: "Mono", monoBold: "MonoBold" };
  }
  return { regular: "Helvetica", bold: "Helvetica-Bold", mono: "Courier", monoBold: "Courier-Bold" };
}

function clean(s: string): string {
  return s.replace(/[  ]/g, " ");
}

function resolveLogoBuffer(logoUrl: string | null): Buffer | null {
  if (!logoUrl) return null;
  if (logoUrl.startsWith("data:image/")) {
    const b64 = logoUrl.split(",")[1];
    return b64 ? Buffer.from(b64, "base64") : null;
  }
  if (logoUrl.startsWith("/")) {
    const p = path.join(process.cwd(), "public", logoUrl);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  }
  return null;
}

export interface ReportCompanyInfo {
  name: string;
  legalForm?: string | null;
  taxId?: string | null;
  rccm?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  logoUrl?: string | null;
}

/** Style d'une ligne de tableau. */
export type ReportRowStyle = "normal" | "opening" | "section" | "subtotal" | "total" | "muted";

export interface ReportTableSection {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  numericCols?: number[];
  /** Couleur du texte (et de l'en-tête) de certaines colonnes, par indice. */
  colColors?: Record<number, string>;
  /** Style par ligne (même indice que rows). */
  rowStyles?: ReportRowStyle[];
  /** Largeurs relatives des colonnes (somme quelconque). */
  widths?: number[];
  /** Note de bas de tableau. */
  footnote?: string;
}

export interface ReportTextSection {
  title: string;
  paragraphs: { heading: string; body: string }[];
}

export interface ReportKpi {
  label: string;
  value: string;
  /** Ligne secondaire (ex. « 12 factures », « +4,2 % vs N-1 »). */
  sub?: string;
  /** Couleur de la ligne secondaire. */
  tone?: "up" | "down" | "neutral" | "alert";
}

export interface ReportBarsSection {
  title: string;
  subtitle?: string;
  rows: { label: string; value: number; display: string }[];
}

export type ReportBlock =
  | ({ type: "table" } & ReportTableSection)
  | ({ type: "text" } & ReportTextSection)
  | ({ type: "bars" } & ReportBarsSection)
  | { type: "heading"; title: string; subtitle?: string; number?: string }
  | { type: "callout"; tone: "info" | "success" | "warning" | "danger"; title: string; body: string }
  | ({ type: "columns" } & ReportColumnsChart)
  | ({ type: "area" } & ReportAreaChart)
  | { type: "donuts"; items: ReportDonut[] }
  | { type: "pagebreak" };

/** Histogramme en colonnes groupées, avec une courbe optionnelle (ex. solde). */
export interface ReportColumnsChart {
  title: string;
  subtitle?: string;
  labels: string[];
  series: { name: string; color: string; values: number[] }[];
  line?: { name: string; color: string; values: number[] };
}
/** Courbe en aire (ex. ventes journalières). */
export interface ReportAreaChart {
  title: string;
  subtitle?: string;
  points: { label: string; value: number }[];
  color?: string;
}
/** Anneau de répartition avec légende. */
export interface ReportDonut {
  title: string;
  rows: { label: string; value: number; display: string }[];
  center?: string;
}

/** Montant compact pour les axes : 1,2 M · 350 k. */
function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Md`;
  if (a >= 1e6) return `${(v / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M`;
  if (a >= 1e3) return `${(v / 1e3).toLocaleString("fr-FR", { maximumFractionDigits: 0 })} k`;
  return Math.round(v).toLocaleString("fr-FR");
}

export async function generateExecutiveReportPdf(input: {
  company: ReportCompanyInfo;
  title: string;
  subtitle: string;
  badge: string;
  meta: [string, string][];
  disclaimer?: string;
  orientation?: "portrait" | "landscape";
  kpis?: ReportKpi[];
  /** Blocs ordonnés (rendus avant `tables` et `textSections`). */
  blocks?: ReportBlock[];
  tables?: ReportTableSection[];
  textSections?: ReportTextSection[];
  /** Cases de visa en fin de document (ex. « Le Comptable », « Le Directeur général »). */
  signatures?: string[];
  /** Utilisateur éditeur, imprimé en pied de page. */
  editedBy?: string | null;
  /** Ajoute la mention « Confidentiel — usage interne ». */
  confidential?: boolean;
}): Promise<Buffer> {
  const navy = "#0B2E59";
  const accent = "#1565D8";
  const accentSoft = "#EAF3FF";
  const accentLine = "#BBD7FA";
  const border = "#D9E4F2";
  const surface = "#F4F8FD";
  const brandFrom = "#0A3D91";
  const brandTo = "#1E8FFF";
  // Couleurs des cartes d'indicateurs (rotation).
  const KPI_COLORS = ["#1565D8", "#0E9384", "#7C3AED", "#D97706", "#059669", "#DB2777", "#0891B2", "#4F46E5"];
  const ink = "#1E293B";
  const muted = "#64748B";
  const green = "#047857";
  const red = "#B91C1C";
  const amber = "#B45309";

  const pdf = new PDFDocument({
    size: "A4",
    layout: input.orientation ?? "portrait",
    margins: { top: 36, bottom: 50, left: 40, right: 40 },
    bufferPages: true,
    info: {
      Title: `${input.title} — ${input.company.name}`,
      Author: input.company.name,
      Subject: input.subtitle,
      Creator: "AZsellpro+ ERP — SYSCOHADA révisé",
    },
  });

  const fonts = registerFonts(pdf);
  const chunks: Buffer[] = [];
  pdf.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });

  const PAGE_W = pdf.page.width;
  const PAGE_H = pdf.page.height;
  const ML = 40;
  const MR = 40;
  const CONTENT_W = PAGE_W - ML - MR;
  const BOTTOM_LIMIT = PAGE_H - 58;

  // Empreinte des données imprimées (contrôle d'intégrité du document).
  const fingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify({ t: input.title, b: input.badge, k: input.kpis, bl: input.blocks, tb: input.tables }))
    .digest("hex")
    .slice(0, 16)
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, "$1-");

  const gradient = (x: number, yy: number, w: number) => {
    const g = pdf.linearGradient(x, yy, x + w, yy);
    g.stop(0, brandFrom).stop(1, brandTo);
    return g;
  };
  /** En-tête allégé des pages de suite : bandeau dégradé avec rappel du titre. */
  const newPage = () => {
    pdf.addPage();
    pdf.save();
    pdf.rect(0, 0, PAGE_W, 28).fill(gradient(0, 0, PAGE_W));
    pdf.restore();
    pdf.font(fonts.bold).fontSize(8.5).fillColor("#FFFFFF").text(clean(input.company.name), ML, 10, { width: CONTENT_W / 2, lineBreak: false });
    pdf.font(fonts.regular).fontSize(7.8).fillColor("#DCEBFF").text(clean(`${input.title} · ${input.badge}`), ML + CONTENT_W / 2, 10.5, { width: CONTENT_W / 2, align: "right", lineBreak: false });
    return 42;
  };
  const ensure = (y: number, h: number) => (y + h > BOTTOM_LIMIT ? newPage() : y);

  /**
   * Écrit un texte sur une seule ligne : réduit la police jusqu'à `minSize`
   * pour tenir dans `width`, puis tronque avec « … » si nécessaire.
   */
  const fitText = (
    text: string, x: number, y: number, width: number,
    opts: { font: string; size: number; minSize?: number; color: string; align?: "left" | "right" | "center" },
  ) => {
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
  };

  // ─── En-tête de première page : bandeau dégradé ──────────────────────────
  const BAND_H = 112;
  pdf.save();
  pdf.rect(0, 0, PAGE_W, BAND_H).fill(gradient(0, 0, PAGE_W));
  pdf.fillOpacity(0.08).fillColor("#FFFFFF");
  pdf.circle(PAGE_W - 60, 8, 90).fill();
  pdf.circle(PAGE_W * 0.55, BAND_H + 30, 60).fill();
  pdf.fillOpacity(1);
  pdf.rect(0, BAND_H, PAGE_W, 3).fill("#FFB020");
  pdf.restore();

  let y = 22;
  const logoBuf = resolveLogoBuffer(input.company.logoUrl ?? null);
  let textX = ML;
  if (logoBuf) {
    try {
      pdf.save();
      pdf.roundedRect(ML, y, 56, 56, 10).fill("#FFFFFF");
      pdf.image(logoBuf, ML + 5, y + 5, { fit: [46, 46], align: "center", valign: "center" });
      pdf.restore();
      textX = ML + 68;
    } catch {
      textX = ML;
    }
  } else {
    const initials = input.company.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
    pdf.save();
    pdf.roundedRect(ML, y, 56, 56, 10).fill("#FFFFFF");
    pdf.font(fonts.bold).fontSize(20).fillColor(brandFrom).text(initials || "•", ML, y + 16, { width: 56, align: "center" });
    pdf.restore();
    textX = ML + 68;
  }

  const leftW = CONTENT_W * 0.5;
  pdf.font(fonts.bold).fontSize(14).fillColor("#FFFFFF").text(clean(input.company.name), textX, y + 2, { width: leftW - (textX - ML) });
  const legal = [input.company.legalForm, input.company.taxId ? `NIU : ${input.company.taxId}` : null, input.company.rccm ? `RCCM : ${input.company.rccm}` : null]
    .filter(Boolean).join(" · ");
  if (legal) pdf.font(fonts.regular).fontSize(7.5).fillColor("#DCEBFF").text(clean(legal), textX, pdf.y + 2, { width: leftW - (textX - ML) });
  const contact = [input.company.address, input.company.phone, input.company.email].filter(Boolean).join(" · ");
  if (contact) pdf.font(fonts.regular).fontSize(7.2).fillColor("#DCEBFF").text(clean(contact), textX, pdf.y + 1, { width: leftW - (textX - ML) });

  const rightW = CONTENT_W * 0.46;
  const rightX = PAGE_W - MR - rightW;
  pdf.font(fonts.bold).fontSize(17).fillColor("#FFFFFF").text(clean(input.title), rightX, y, { width: rightW, align: "right" });
  pdf.font(fonts.bold).fontSize(8.5);
  const badgeText = clean(input.badge);
  const badgeW = Math.min(rightW, pdf.widthOfString(badgeText) + 20);
  const badgeY = pdf.y + 5;
  pdf.save();
  pdf.roundedRect(PAGE_W - MR - badgeW, badgeY, badgeW, 18, 9).fill("#FFB020");
  pdf.restore();
  pdf.font(fonts.bold).fontSize(8.5).fillColor(navy).text(badgeText, PAGE_W - MR - badgeW, badgeY + 4.5, { width: badgeW, align: "center", lineBreak: false });
  pdf.font(fonts.regular).fontSize(7.5).fillColor("#DCEBFF").text(clean(input.subtitle), rightX, badgeY + 24, { width: rightW, align: "right" });

  y = BAND_H + 18;

  // ─── Cartouche de métadonnées (lignes de 3) ───────────────────────────────
  const meta = input.meta.slice(0, 6);
  if (meta.length > 0) {
    const perRow = Math.min(3, meta.length);
    const colW = CONTENT_W / perRow;
    const rowsN = Math.ceil(meta.length / perRow);
    const boxH = 14 + rowsN * 26;
    pdf.save();
    pdf.roundedRect(ML, y, CONTENT_W, boxH, 7).fillAndStroke(surface, border);
    pdf.restore();
    meta.forEach(([k, v], idx) => {
      const bx = ML + (idx % perRow) * colW + 12;
      const by = y + 8 + Math.floor(idx / perRow) * 26;
      fitText(k.toUpperCase(), bx, by, colW - 20, { font: fonts.bold, size: 6.8, color: muted });
      fitText(v, bx, by + 10, colW - 20, { font: fonts.bold, size: 8.5, minSize: 6.5, color: navy });
    });
    y += boxH + 10;
  }

  // ─── Indicateurs clés (lignes de 4) ───────────────────────────────────────
  const kpis = (input.kpis ?? []).slice(0, 8);
  if (kpis.length > 0) {
    const perRow = Math.min(4, kpis.length);
    const gap = 8;
    const kpiW = (CONTENT_W - gap * (perRow - 1)) / perRow;
    const hasSub = kpis.some((k) => k.sub);
    const kpiH = hasSub ? 54 : 42;
    kpis.forEach((kpi, idx) => {
      const col = idx % perRow;
      const row = Math.floor(idx / perRow);
      const kx = ML + col * (kpiW + gap);
      const ky = y + row * (kpiH + gap);
      const kc = KPI_COLORS[idx % KPI_COLORS.length];
      pdf.save();
      pdf.roundedRect(kx, ky, kpiW, kpiH, 7).fillAndStroke("#FFFFFF", border);
      pdf.roundedRect(kx, ky, kpiW, 4, 2).fill(kc);
      pdf.fillOpacity(0.07).roundedRect(kx, ky + 4, kpiW, kpiH - 4, 6).fill(kc).fillOpacity(1);
      pdf.restore();
      fitText(kpi.label.toUpperCase(), kx + 10, ky + 9, kpiW - 18, { font: fonts.bold, size: 6.6, minSize: 5.2, color: kc });
      fitText(kpi.value, kx + 10, ky + 20, kpiW - 18, { font: fonts.bold, size: 11.5, minSize: 7.5, color: navy });
      if (kpi.sub) {
        const c = kpi.tone === "up" ? green : kpi.tone === "down" || kpi.tone === "alert" ? red : muted;
        fitText(kpi.sub, kx + 10, ky + 37, kpiW - 18, { font: fonts.regular, size: 6.8, minSize: 5.5, color: c });
      }
    });
    y += Math.ceil(kpis.length / perRow) * (kpiH + gap) + 4;
  }

  if (input.disclaimer) {
    pdf.font(fonts.regular).fontSize(7.8);
    const dh = pdf.heightOfString(clean(input.disclaimer), { width: CONTENT_W - 20 }) + 12;
    y = ensure(y, dh);
    pdf.save();
    pdf.roundedRect(ML, y, CONTENT_W, dh, 4).fillAndStroke(accentSoft, border);
    pdf.restore();
    pdf.font(fonts.regular).fontSize(7.8).fillColor(ink).text(clean(input.disclaimer), ML + 10, y + 6, { width: CONTENT_W - 20 });
    y += dh + 12;
  }

  // ─── Rendus de blocs ───────────────────────────────────────────────────────

  const drawHeading = (b: { title: string; subtitle?: string; number?: string }) => {
    y = ensure(y, 60);
    y += 4;
    if (b.number) {
      pdf.save();
      pdf.circle(ML + 11, y + 10, 11).fill(gradient(ML, y, 22));
      pdf.restore();
      pdf.font(fonts.bold).fontSize(9).fillColor("#FFFFFF").text(b.number, ML, y + 5, { width: 22, align: "center" });
    }
    const tx = b.number ? ML + 28 : ML;
    pdf.font(fonts.bold).fontSize(12.5).fillColor(navy).text(clean(b.title), tx, y + 2, { width: CONTENT_W - (tx - ML) });
    y = pdf.y + 2;
    if (b.subtitle) {
      pdf.font(fonts.regular).fontSize(7.8).fillColor(muted).text(clean(b.subtitle), tx, y, { width: CONTENT_W - (tx - ML) });
      y = pdf.y;
    }
    y += 4;
    pdf.save();
    pdf.rect(ML, y, CONTENT_W, 1).fill(accentLine);
    pdf.rect(ML, y - 0.5, 70, 2).fill(gradient(ML, y, 70));
    pdf.restore();
    y += 10;
  };

  const drawCallout = (b: { tone: "info" | "success" | "warning" | "danger"; title: string; body: string }) => {
    const palette = {
      info: { bg: accentSoft, bar: accent },
      success: { bg: "#ECFDF5", bar: green },
      warning: { bg: "#FFFBEB", bar: amber },
      danger: { bg: "#FEF2F2", bar: red },
    }[b.tone];
    pdf.font(fonts.regular).fontSize(8);
    const h = pdf.heightOfString(clean(b.body), { width: CONTENT_W - 26 }) + 26;
    y = ensure(y, h);
    pdf.save();
    pdf.roundedRect(ML, y, CONTENT_W, h, 4).fill(palette.bg);
    pdf.rect(ML, y, 3, h).fill(palette.bar);
    pdf.restore();
    pdf.font(fonts.bold).fontSize(8.5).fillColor(palette.bar).text(clean(b.title), ML + 13, y + 7, { width: CONTENT_W - 26 });
    pdf.font(fonts.regular).fontSize(8).fillColor(ink).text(clean(b.body), ML + 13, pdf.y + 2, { width: CONTENT_W - 26, lineGap: 1.5 });
    y += h + 10;
  };

  const drawText = (sec: ReportTextSection) => {
    y = ensure(y, 50);
    if (sec.title) {
      pdf.font(fonts.bold).fontSize(11).fillColor(navy).text(clean(sec.title), ML, y);
      y = pdf.y + 8;
    }
    for (const p of sec.paragraphs) {
      pdf.font(fonts.regular).fontSize(8);
      const bh = pdf.heightOfString(clean(p.body), { width: CONTENT_W, lineGap: 2 }) + 22;
      y = ensure(y, bh);
      if (p.heading) {
        pdf.font(fonts.bold).fontSize(8.5).fillColor(navy).text(clean(p.heading), ML, y);
        y = pdf.y + 2;
      }
      pdf.font(fonts.regular).fontSize(8).fillColor(ink).text(clean(p.body), ML, y, { width: CONTENT_W, lineGap: 2, align: "justify" });
      y = pdf.y + 10;
    }
  };

  const BAR_COLORS = ["#1565D8", "#0E9384", "#7C3AED", "#059669", "#D97706", "#DB2777", "#0891B2"];
  const drawBars = (b: ReportBarsSection) => {
    const rowH = 17;
    y = ensure(y, 40 + Math.min(b.rows.length, 4) * rowH);
    pdf.font(fonts.bold).fontSize(11).fillColor(navy).text(clean(b.title), ML, y);
    y = pdf.y + 2;
    if (b.subtitle) {
      pdf.font(fonts.regular).fontSize(7.5).fillColor(muted).text(clean(b.subtitle), ML, y);
      y = pdf.y;
    }
    y += 6;
    if (b.rows.length === 0) {
      pdf.font(fonts.regular).fontSize(8.5).fillColor(muted).text("Aucune donnée sur la période.", ML, y, { width: CONTENT_W, align: "center" });
      y += 22;
      return;
    }
    const maxAbs = Math.max(1, ...b.rows.map((r) => Math.abs(r.value)));
    const labelW = CONTENT_W * 0.3;
    const valueW = 96;
    const barW = CONTENT_W - labelW - valueW - 12;
    b.rows.forEach((r, i) => {
      y = ensure(y, rowH);
      pdf.font(fonts.regular).fontSize(7.8).fillColor(ink).text(clean(r.label), ML, y + 3, { width: labelW - 6, lineBreak: false, ellipsis: true });
      pdf.save();
      pdf.roundedRect(ML + labelW, y + 3, barW, 9, 4.5).fill("#EAF1FA");
      const w = Math.max(2, (Math.abs(r.value) / maxAbs) * barW);
      pdf.roundedRect(ML + labelW, y + 3, w, 9, 4.5).fill(r.value < 0 ? red : BAR_COLORS[i % BAR_COLORS.length]);
      pdf.restore();
      pdf.font(fonts.monoBold).fontSize(7.8).fillColor(r.value < 0 ? red : navy).text(clean(r.display), ML + labelW + barW + 6, y + 3, { width: valueW, align: "right", lineBreak: false });
      y += rowH;
    });
    y += 10;
  };

  // ─── Graphiques ───────────────────────────────────────────────────────────
  const CHART_COLORS = ["#1565D8", "#0E9384", "#F59E0B", "#7C3AED", "#EF4444", "#0891B2", "#DB2777", "#65A30D", "#64748B"];
  const chartTitle = (title: string, subtitle?: string) => {
    pdf.font(fonts.bold).fontSize(11).fillColor(navy).text(clean(title), ML, y, { width: CONTENT_W });
    y = pdf.y + 1;
    if (subtitle) {
      pdf.font(fonts.regular).fontSize(7.5).fillColor(muted).text(clean(subtitle), ML, y, { width: CONTENT_W });
      y = pdf.y;
    }
    y += 6;
  };
  const legend = (items: { name: string; color: string; line?: boolean }[]) => {
    let lx = ML;
    for (const it of items) {
      pdf.save();
      if (it.line) pdf.rect(lx, y + 3.5, 12, 2).fill(it.color);
      else pdf.roundedRect(lx, y + 1, 9, 7, 2).fill(it.color);
      pdf.restore();
      pdf.font(fonts.regular).fontSize(7.5).fillColor(ink);
      const tw = pdf.widthOfString(clean(it.name));
      pdf.text(clean(it.name), lx + 14, y, { lineBreak: false });
      lx += 14 + tw + 16;
    }
    y += 14;
  };
  /** Cadre d'axes : renvoie l'échelle verticale. */
  const axes = (top: number, h: number, left: number, w: number, minV: number, maxV: number) => {
    const range = maxV - minV || 1;
    const yOf = (v: number) => top + h - ((v - minV) / range) * h;
    pdf.save();
    pdf.roundedRect(left - 44, top - 8, w + 52, h + 30, 6).fill(surface);
    for (let i = 0; i <= 4; i++) {
      const v = minV + (range * i) / 4;
      const gy = yOf(v);
      pdf.moveTo(left, gy).lineTo(left + w, gy).lineWidth(0.4).dash(2, { space: 3 }).strokeColor("#C9D6E8").stroke().undash();
      pdf.font(fonts.regular).fontSize(6.5).fillColor(muted).text(compact(v), left - 44, gy - 3.5, { width: 40, align: "right", lineBreak: false });
    }
    if (minV < 0) pdf.moveTo(left, yOf(0)).lineTo(left + w, yOf(0)).lineWidth(0.8).strokeColor("#94A3B8").stroke();
    pdf.restore();
    return yOf;
  };

  const drawColumns = (c: ReportColumnsChart) => {
    const h = 150;
    y = ensure(y, h + 70);
    chartTitle(c.title, c.subtitle);
    legend([...c.series.map((s) => ({ name: s.name, color: s.color })), ...(c.line ? [{ name: c.line.name, color: c.line.color, line: true }] : [])]);
    const all = [...c.series.flatMap((s) => s.values), ...(c.line?.values ?? [])];
    const maxV = Math.max(1, ...all) * 1.08;
    const minV = Math.min(0, ...all) * 1.08;
    const left = ML + 48;
    const w = CONTENT_W - 52;
    const top = y + 8;
    const yOf = axes(top, h, left, w, minV, maxV);
    const n = Math.max(1, c.labels.length);
    const slot = w / n;
    const groupW = slot * 0.72;
    const barW = groupW / Math.max(1, c.series.length);
    pdf.save();
    c.labels.forEach((lab, i) => {
      const gx = left + i * slot + (slot - groupW) / 2;
      c.series.forEach((s, k) => {
        const v = s.values[i] ?? 0;
        const y0 = yOf(0), y1 = yOf(v);
        const bh = Math.abs(y0 - y1);
        if (bh > 0.3) {
          const gr = pdf.linearGradient(0, Math.min(y0, y1), 0, Math.max(y0, y1));
          gr.stop(0, s.color, 1).stop(1, s.color, 0.55);
          pdf.roundedRect(gx + k * barW + 0.6, Math.min(y0, y1), Math.max(1, barW - 1.2), bh, Math.min(2.5, barW / 3)).fill(gr);
        }
      });
      pdf.font(fonts.regular).fontSize(n > 14 ? 5.8 : 6.8).fillColor(muted).text(clean(lab), left + i * slot, top + h + 5, { width: slot, align: "center", lineBreak: false });
    });
    if (c.line) {
      const pts = c.line.values.map((v, i) => [left + i * slot + slot / 2, yOf(v)] as const);
      pts.forEach(([px, py], i) => (i === 0 ? pdf.moveTo(px, py) : pdf.lineTo(px, py)));
      pdf.lineWidth(1.6).strokeColor(c.line.color).stroke();
      for (const [px, py] of pts) pdf.circle(px, py, 2.2).fillAndStroke("#FFFFFF", c.line.color);
    }
    pdf.restore();
    y = top + h + 30;
  };

  const drawArea = (c: ReportAreaChart) => {
    const h = 120;
    y = ensure(y, h + 60);
    chartTitle(c.title, c.subtitle);
    const color = c.color ?? "#1565D8";
    if (c.points.length === 0) {
      pdf.font(fonts.regular).fontSize(8.5).fillColor(muted).text("Aucune donnée sur la période.", ML, y, { width: CONTENT_W, align: "center" });
      y += 22;
      return;
    }
    const maxV = Math.max(1, ...c.points.map((p) => p.value)) * 1.1;
    const left = ML + 48;
    const w = CONTENT_W - 52;
    const top = y + 8;
    const yOf = axes(top, h, left, w, 0, maxV);
    const n = c.points.length;
    const xOf = (i: number) => (n === 1 ? left + w / 2 : left + (i / (n - 1)) * w);
    pdf.save();
    const gr = pdf.linearGradient(0, top, 0, top + h);
    gr.stop(0, color, 0.45).stop(1, color, 0.03);
    pdf.moveTo(xOf(0), yOf(0));
    c.points.forEach((p, i) => pdf.lineTo(xOf(i), yOf(p.value)));
    pdf.lineTo(xOf(n - 1), yOf(0)).closePath().fill(gr);
    c.points.forEach((p, i) => (i === 0 ? pdf.moveTo(xOf(i), yOf(p.value)) : pdf.lineTo(xOf(i), yOf(p.value))));
    pdf.lineWidth(1.8).lineJoin("round").strokeColor(color).stroke();
    const best = c.points.reduce((b, p, i) => (p.value > c.points[b].value ? i : b), 0);
    c.points.forEach((p, i) => pdf.circle(xOf(i), yOf(p.value), i === best ? 3.2 : 1.6).fillAndStroke(i === best ? "#F59E0B" : "#FFFFFF", i === best ? "#B45309" : color));
    const step = Math.max(1, Math.ceil(n / 12));
    c.points.forEach((p, i) => {
      if (i % step !== 0 && i !== n - 1) return;
      pdf.font(fonts.regular).fontSize(6.3).fillColor(muted).text(clean(p.label), xOf(i) - 20, top + h + 5, { width: 40, align: "center", lineBreak: false });
    });
    pdf.restore();
    y = top + h + 30;
  };

  const sector = (cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) => {
    const p = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M ${p(r1, a0)} A ${r1} ${r1} 0 ${large} 1 ${p(r1, a1)} L ${p(r0, a1)} A ${r0} ${r0} 0 ${large} 0 ${p(r0, a0)} Z`;
  };
  const drawDonuts = (items: ReportDonut[]) => {
    const perRow = 2;
    const cellW = CONTENT_W / perRow;
    for (let r = 0; r < items.length; r += perRow) {
      const row = items.slice(r, r + perRow);
      const legendRows = Math.max(...row.map((d) => Math.min(d.rows.length, 7)));
      const cellH = Math.max(120, 30 + legendRows * 13);
      y = ensure(y, cellH + 10);
      row.forEach((d, k) => {
        const x0 = ML + k * cellW;
        pdf.save();
        pdf.roundedRect(x0 + 2, y, cellW - 8, cellH, 8).fillAndStroke("#FFFFFF", border);
        pdf.restore();
        pdf.font(fonts.bold).fontSize(9).fillColor(navy).text(clean(d.title), x0 + 12, y + 8, { width: cellW - 28, lineBreak: false, ellipsis: true });
        const rows = d.rows.filter((x) => x.value > 0);
        const top = rows.slice(0, 6);
        const rest = rows.slice(6).reduce((a, x) => a + x.value, 0);
        const shown = rest > 0 ? [...top, { label: "Autres", value: rest, display: compact(rest) }] : top;
        const total = shown.reduce((a, x) => a + x.value, 0);
        const cx = x0 + 58, cy = y + 24 + (cellH - 30) / 2, R = 40, r0 = 25;
        pdf.save();
        if (total <= 0) {
          pdf.circle(cx, cy, R).fill("#EAF1FA");
          pdf.circle(cx, cy, r0).fill("#FFFFFF");
          pdf.font(fonts.regular).fontSize(7.5).fillColor(muted).text("Aucune donnée", x0 + 110, cy - 4, { width: cellW - 125 });
        } else {
          let a = -Math.PI / 2;
          shown.forEach((x, i) => {
            const da = (x.value / total) * Math.PI * 2;
            const a1 = a + Math.min(da, Math.PI * 2 - 0.0001);
            pdf.path(sector(cx, cy, r0, R, a, a1)).fill(CHART_COLORS[i % CHART_COLORS.length]);
            a += da;
          });
          if (d.center) pdf.font(fonts.bold).fontSize(7.2).fillColor(navy).text(clean(d.center), cx - r0, cy - 4, { width: r0 * 2, align: "center", lineBreak: false });
          let ly = y + 28;
          const lx = x0 + 112;
          const lw = cellW - 128;
          shown.forEach((x, i) => {
            pdf.roundedRect(lx, ly + 1.5, 7, 7, 2).fill(CHART_COLORS[i % CHART_COLORS.length]);
            const pct = `${((x.value / total) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
            const aw = lw - 11;
            pdf.font(fonts.regular).fontSize(7).fillColor(ink).text(clean(x.label), lx + 11, ly, { width: aw * 0.44, lineBreak: false, ellipsis: true });
            fitText(clean(x.display), lx + 11 + aw * 0.44, ly, aw * 0.36, { font: fonts.monoBold, size: 6.8, minSize: 5.5, color: navy, align: "right" });
            pdf.font(fonts.regular).fontSize(6.4).fillColor(muted).text(pct, lx + 11 + aw * 0.8, ly + 0.3, { width: aw * 0.2, align: "right", lineBreak: false });
            ly += 13;
          });
        }
        pdf.restore();
      });
      y += cellH + 12;
    }
  };

  const drawTable = (tbl: ReportTableSection) => {
    y = ensure(y, 80);
    pdf.font(fonts.bold).fontSize(11).fillColor(navy).text(clean(tbl.title), ML, y, { width: CONTENT_W });
    y = pdf.y + 2;
    if (tbl.subtitle) {
      pdf.font(fonts.regular).fontSize(7.5).fillColor(muted).text(clean(tbl.subtitle), ML, y, { width: CONTENT_W });
      y = pdf.y + 4;
    } else {
      y += 4;
    }

    const nCols = Math.max(1, tbl.headers.length);
    const numSet = new Set(tbl.numericCols ?? []);
    let colWidths: number[];
    if (tbl.widths && tbl.widths.length === nCols) {
      const sum = tbl.widths.reduce((a, b) => a + b, 0) || 1;
      colWidths = tbl.widths.map((w) => (w / sum) * CONTENT_W);
    } else if (nCols === 2) {
      colWidths = [CONTENT_W * 0.72, CONTENT_W * 0.28];
    } else if (nCols === 1) {
      colWidths = [CONTENT_W];
    } else {
      const numCount = numSet.size;
      const textCount = nCols - numCount;
      const numW = Math.min(88, CONTENT_W / (nCols + 1));
      const textW = textCount > 0 ? (CONTENT_W - numCount * numW) / textCount : CONTENT_W / nCols;
      colWidths = Array.from({ length: nCols }, (_, c) => (numSet.has(c) ? numW : textW));
    }

    const drawHeader = (topY: number) => {
      pdf.font(fonts.bold).fontSize(7.2);
      const hh = Math.max(20, ...tbl.headers.map((h, c) => pdf.heightOfString(clean(h), { width: colWidths[c] - 12 }) + 10));
      pdf.save();
      pdf.roundedRect(ML, topY, CONTENT_W, hh, 4).fill(gradient(ML, topY, CONTENT_W));
      pdf.restore();
      let cx = ML;
      for (let c = 0; c < nCols; c++) {
        // Colonne colorée : fond plein de sa couleur, texte blanc.
        if (tbl.colColors?.[c]) pdf.save().rect(cx, topY, colWidths[c], hh).fill(tbl.colColors[c]).restore();
        pdf.font(fonts.bold).fontSize(7.2).fillColor("#FFFFFF")
          .text(clean(tbl.headers[c]), cx + 6, topY + 6, { width: colWidths[c] - 12, align: numSet.has(c) ? "right" : "left" });
        cx += colWidths[c];
      }
      return topY + hh;
    };

    y = drawHeader(y);

    if (tbl.rows.length === 0) {
      pdf.font(fonts.regular).fontSize(8.5).fillColor(muted).text("Aucune donnée sur la période.", ML, y + 10, { width: CONTENT_W, align: "center" });
      y += 30;
    } else {
      let zebra = 0;
      for (let rIdx = 0; rIdx < tbl.rows.length; rIdx++) {
        const row = tbl.rows[rIdx];
        const style: ReportRowStyle = tbl.rowStyles?.[rIdx] ?? "normal";
        const strong = style === "total" || style === "subtotal" || style === "opening" || style === "section";
        const fontFor = (c: number) => (numSet.has(c) ? (strong ? fonts.monoBold : fonts.mono) : (strong ? fonts.bold : fonts.regular));

        let maxH = style === "total" ? 20 : 17;
        if (style === "section") {
          pdf.font(fonts.bold).fontSize(7.8);
          maxH = Math.max(maxH, pdf.heightOfString(clean(String(row[0] ?? "")), { width: CONTENT_W - 12 }) + 8);
        } else {
          for (let c = 0; c < nCols; c++) {
            pdf.font(fontFor(c)).fontSize(7.8);
            const h = pdf.heightOfString(clean(String(row[c] ?? "")), { width: colWidths[c] - 12 }) + 8;
            if (h > maxH) maxH = h;
          }
        }

        if (y + maxH > BOTTOM_LIMIT) {
          y = newPage();
          pdf.font(fonts.bold).fontSize(9).fillColor(navy).text(clean(`${tbl.title} (suite)`), ML, y);
          y = pdf.y + 6;
          y = drawHeader(y);
        }

        pdf.save();
        if (style === "total") pdf.rect(ML, y, CONTENT_W, maxH).fill(gradient(ML, y, CONTENT_W));
        else if (style === "subtotal") pdf.rect(ML, y, CONTENT_W, maxH).fill("#DCEBFF");
        else if (style === "opening") pdf.rect(ML, y, CONTENT_W, maxH).fill(accentSoft);
        else if (style === "section") pdf.rect(ML, y, CONTENT_W, maxH).fill("#F1F5F9");
        else if (zebra++ % 2 === 1) pdf.rect(ML, y, CONTENT_W, maxH).fill(surface);
        pdf.restore();
        if (style !== "normal" && style !== "muted") zebra = 0;

        const color = style === "total" ? "#FFFFFF" : style === "muted" ? muted : style === "opening" ? accent : ink;
        if (style === "section") {
          pdf.font(fonts.bold).fontSize(7.8).fillColor(navy).text(clean(String(row[0] ?? "")), ML + 6, y + 4.5, { width: CONTENT_W - 12 });
        } else {
          let cx = ML;
          for (let c = 0; c < nCols; c++) {
            const colColor = style !== "total" ? tbl.colColors?.[c] : undefined;
            pdf.font(colColor ? (numSet.has(c) ? fonts.monoBold : fonts.bold) : fontFor(c)).fontSize(7.8).fillColor(colColor ?? color).text(clean(String(row[c] ?? "")), cx + 6, y + 4.5, {
              width: colWidths[c] - 12,
              align: numSet.has(c) ? "right" : "left",
            });
            cx += colWidths[c];
          }
        }

        pdf.save();
        pdf.moveTo(ML, y + maxH).lineTo(PAGE_W - MR, y + maxH).lineWidth(style === "subtotal" ? 0.8 : 0.4).strokeColor(style === "subtotal" ? "#94A3B8" : border).stroke();
        pdf.restore();
        y += maxH;
      }
    }
    if (tbl.footnote) {
      pdf.font(fonts.regular).fontSize(7).fillColor(muted).text(clean(tbl.footnote), ML, y + 4, { width: CONTENT_W });
      y = pdf.y;
    }
    y += 16;
  };

  for (const b of input.blocks ?? []) {
    switch (b.type) {
      case "pagebreak": y = newPage(); break;
      case "heading": drawHeading(b); break;
      case "callout": drawCallout(b); break;
      case "text": drawText(b); break;
      case "bars": drawBars(b); break;
      case "columns": drawColumns(b); break;
      case "area": drawArea(b); break;
      case "donuts": drawDonuts(b.items); break;
      case "table": drawTable(b); break;
    }
  }
  for (const tbl of input.tables ?? []) drawTable(tbl);
  for (const sec of input.textSections ?? []) drawText(sec);

  // ─── Visas et signatures ──────────────────────────────────────────────────
  if (input.signatures && input.signatures.length > 0) {
    const n = Math.min(3, input.signatures.length);
    const gap = 14;
    const w = (CONTENT_W - gap * (n - 1)) / n;
    const h = 70;
    y = ensure(y, h + 24);
    pdf.font(fonts.bold).fontSize(9).fillColor(navy).text("Visas", ML, y);
    y = pdf.y + 6;
    input.signatures.slice(0, n).forEach((role, i) => {
      const x = ML + i * (w + gap);
      pdf.save();
      pdf.roundedRect(x, y, w, h, 4).lineWidth(0.6).dash(3, { space: 2 }).strokeColor("#94A3B8").stroke();
      pdf.undash();
      pdf.restore();
      pdf.font(fonts.bold).fontSize(7.8).fillColor(navy).text(clean(role), x + 8, y + 7, { width: w - 16 });
      pdf.font(fonts.regular).fontSize(6.8).fillColor(muted).text("Nom, date et signature", x + 8, y + h - 14, { width: w - 16 });
    });
    y += h + 10;
  }

  // ─── Pied de page ─────────────────────────────────────────────────────────
  const now = new Date();
  const stamp = `${dateFr(now)} à ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
  const range = pdf.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    pdf.switchToPage(i);
    pdf.page.margins.bottom = 0; // évite toute pagination automatique en pied de page
    const fy = PAGE_H - 40;
    pdf.save();
    pdf.rect(0, PAGE_H - 5, PAGE_W, 5).fill(gradient(0, PAGE_H - 5, PAGE_W));
    pdf.moveTo(ML, fy).lineTo(PAGE_W - MR, fy).lineWidth(0.6).strokeColor(accentLine).stroke();
    const left = `${input.company.name} — Édité le ${stamp}${input.editedBy ? ` par ${input.editedBy}` : ""}`;
    fitText(left, ML, fy + 6, CONTENT_W * 0.44, { font: fonts.regular, size: 6.8, minSize: 5.5, color: muted });
    fitText(
      `${input.confidential ? "Confidentiel — usage interne · " : ""}SYSCOHADA révisé · AZsellpro+`,
      ML + CONTENT_W * 0.45, fy + 6, CONTENT_W * 0.4, { font: fonts.regular, size: 6.8, minSize: 5.5, color: muted, align: "center" },
    );
    fitText(`Page ${i + 1} / ${range.count}`, PAGE_W - MR - CONTENT_W * 0.14, fy + 6, CONTENT_W * 0.14, { font: fonts.bold, size: 6.8, color: muted, align: "right" });
    pdf.font(fonts.mono).fontSize(6).fillColor("#94A3B8")
      .text(`Empreinte des données : ${fingerprint}`, ML, fy + 17, { width: CONTENT_W, align: "right", lineBreak: false });
    pdf.restore();
  }

  pdf.end();
  return done;
}
