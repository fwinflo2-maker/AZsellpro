import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { dateFr } from "@/lib/format";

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

function clean(s: string): string {
  return s.replace(/[\u202f\u00a0]/g, " ");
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

export interface ReportTableSection {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  numericCols?: number[];
}

export interface ReportTextSection {
  title: string;
  paragraphs: { heading: string; body: string }[];
}

export async function generateExecutiveReportPdf(input: {
  company: ReportCompanyInfo;
  title: string;
  subtitle: string;
  badge: string;
  meta: [string, string][];
  disclaimer?: string;
  orientation?: "portrait" | "landscape";
  kpis?: { label: string; value: string }[];
  tables: ReportTableSection[];
  textSections?: ReportTextSection[];
}): Promise<Buffer> {
  const navy = "#0F172A";
  const accent = "#4338CA";
  const border = "#DCE3EE";
  const surface = "#F8FAFC";
  const ink = "#1E293B";
  const muted = "#64748B";

  const pdf = new PDFDocument({
    size: "A4",
    layout: input.orientation ?? "portrait",
    margins: { top: 36, bottom: 50, left: 40, right: 40 },
    bufferPages: true,
    info: {
      Title: `${input.title} — ${input.company.name}`,
      Author: input.company.name,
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

  const PAGE_W = pdf.page.width;
  const PAGE_H = pdf.page.height;
  const ML = 40;
  const MR = 40;
  const CONTENT_W = PAGE_W - ML - MR;
  const BOTTOM_LIMIT = PAGE_H - 56;

  const drawTopBar = () => {
    pdf.save();
    pdf.rect(0, 0, PAGE_W, 5).fill(navy);
    pdf.rect(0, 5, PAGE_W * 0.35, 2).fill(accent);
    pdf.restore();
  };
  drawTopBar();

  let y = 24;
  const logoBuf = resolveLogoBuffer(input.company.logoUrl ?? null);
  let textX = ML;
  if (logoBuf) {
    try {
      pdf.save();
      pdf.roundedRect(ML, y, 42, 42, 5).fillAndStroke("#FFFFFF", border);
      pdf.image(logoBuf, ML + 3, y + 3, { fit: [36, 36], align: "center", valign: "center" });
      pdf.restore();
      textX = ML + 52;
    } catch {
      textX = ML;
    }
  }

  pdf.font(fonts.bold).fontSize(13).fillColor(navy).text(clean(input.company.name), textX, y, { width: 260 });
  const legal = [input.company.legalForm, input.company.taxId ? `NIU : ${input.company.taxId}` : null, input.company.rccm ? `RCCM : ${input.company.rccm}` : null]
    .filter(Boolean)
    .join(" · ");
  if (legal) {
    pdf.font(fonts.regular).fontSize(7.5).fillColor(muted).text(clean(legal), textX, pdf.y + 2, { width: 260 });
  }

  pdf.font(fonts.bold).fontSize(16).fillColor(accent).text(clean(input.title), PAGE_W - MR - 210, y, { width: 210, align: "right" });
  pdf.font(fonts.monoBold).fontSize(8.5).fillColor(navy).text(clean(input.badge), PAGE_W - MR - 210, pdf.y + 3, { width: 210, align: "right" });
  pdf.font(fonts.regular).fontSize(7.5).fillColor(muted).text(clean(input.subtitle), PAGE_W - MR - 210, pdf.y + 2, { width: 210, align: "right" });

  y = Math.max(pdf.y, y + 46) + 12;
  pdf.moveTo(ML, y).lineTo(PAGE_W - MR, y).lineWidth(0.8).strokeColor(border).stroke();
  y += 12;

  // Cartouche méta
  if (input.meta.length > 0) {
    const colW = CONTENT_W / Math.min(3, input.meta.length);
    const boxH = 38;
    pdf.save();
    pdf.roundedRect(ML, y, CONTENT_W, boxH, 5).fillAndStroke(surface, border);
    pdf.restore();
    input.meta.slice(0, 3).forEach(([k, v], idx) => {
      const bx = ML + idx * colW + 12;
      pdf.font(fonts.bold).fontSize(7).fillColor(muted).text(clean(k.toUpperCase()), bx, y + 8, { width: colW - 20 });
      pdf.font(fonts.bold).fontSize(8.5).fillColor(navy).text(clean(v), bx, y + 19, { width: colW - 20 });
    });
    y += boxH + 10;
  }

  if (input.kpis && input.kpis.length > 0) {
    const kpiCount = Math.min(4, input.kpis.length);
    const kpiGap = 8;
    const kpiW = (CONTENT_W - kpiGap * (kpiCount - 1)) / kpiCount;
    const kpiH = 38;
    input.kpis.slice(0, kpiCount).forEach((kpi, idx) => {
      const kx = ML + idx * (kpiW + kpiGap);
      pdf.save();
      pdf.roundedRect(kx, y, kpiW, kpiH, 5).fillAndStroke("#EEF2FF", "#C7D2FE");
      pdf.restore();
      pdf.font(fonts.bold).fontSize(6.8).fillColor(accent).text(clean(kpi.label.toUpperCase()), kx + 9, y + 7, { width: kpiW - 18 });
      pdf.font(fonts.bold).fontSize(10).fillColor(navy).text(clean(kpi.value), kx + 9, y + 18, { width: kpiW - 18 });
    });
    y += kpiH + 10;
  }

  if (input.disclaimer) {
    pdf.font(fonts.regular).fontSize(7.8);
    const dh = pdf.heightOfString(clean(input.disclaimer), { width: CONTENT_W - 20 }) + 12;
    pdf.save();
    pdf.roundedRect(ML, y, CONTENT_W, dh, 4).fillAndStroke("#EEF2FF", border);
    pdf.fillColor(ink).text(clean(input.disclaimer), ML + 10, y + 6, { width: CONTENT_W - 20 });
    pdf.restore();
    y += dh + 12;
  }

  for (const tbl of input.tables) {
    if (y + 64 > BOTTOM_LIMIT) {
      pdf.addPage();
      drawTopBar();
      y = 28;
    }

    pdf.font(fonts.bold).fontSize(11).fillColor(navy).text(clean(tbl.title), ML, y);
    y = pdf.y + 2;
    if (tbl.subtitle) {
      pdf.font(fonts.regular).fontSize(7.5).fillColor(muted).text(clean(tbl.subtitle), ML, y);
      y = pdf.y + 4;
    } else {
      y += 4;
    }

    const nCols = Math.max(1, tbl.headers.length);
    const numSet = new Set(tbl.numericCols ?? []);
    // Largeurs intelligentes : première colonne plus large si texte + colonnes numériques compactes
    const colWidths: number[] = [];
    if (nCols === 2) {
      colWidths.push(CONTENT_W * 0.72, CONTENT_W * 0.28);
    } else if (nCols === 1) {
      colWidths.push(CONTENT_W);
    } else {
      const numCount = numSet.size;
      const textCount = nCols - numCount;
      const numW = Math.min(82, CONTENT_W / (nCols + 1));
      const textW = textCount > 0 ? (CONTENT_W - numCount * numW) / textCount : CONTENT_W / nCols;
      for (let c = 0; c < nCols; c++) {
        colWidths.push(numSet.has(c) ? numW : textW);
      }
    }

    const drawHeader = (topY: number) => {
      pdf.save();
      pdf.roundedRect(ML, topY, CONTENT_W, 20, 3).fill(navy);
      pdf.font(fonts.bold).fontSize(7.2).fillColor("#FFFFFF");
      let cx = ML;
      for (let c = 0; c < nCols; c++) {
        const w = colWidths[c];
        const align = numSet.has(c) ? "right" : "left";
        pdf.text(clean(tbl.headers[c]), cx + 6, topY + 6, { width: w - 12, align });
        cx += w;
      }
      pdf.restore();
      return topY + 20;
    };

    y = drawHeader(y);

    if (tbl.rows.length === 0) {
      pdf.font(fonts.regular).fontSize(8.5).fillColor(muted).text("Aucune donnée.", ML, y + 10, { width: CONTENT_W, align: "center" });
      y += 28;
    } else {
      for (let rIdx = 0; rIdx < tbl.rows.length; rIdx++) {
        const row = tbl.rows[rIdx];
        let maxH = 18;
        for (let c = 0; c < nCols; c++) {
          const val = clean(String(row[c] ?? ""));
          pdf.font(numSet.has(c) ? fonts.mono : fonts.regular).fontSize(7.8);
          const h = pdf.heightOfString(val, { width: colWidths[c] - 12 }) + 8;
          if (h > maxH) maxH = h;
        }

        if (y + maxH > BOTTOM_LIMIT) {
          pdf.addPage();
          drawTopBar();
          y = 28;
          pdf.font(fonts.bold).fontSize(9).fillColor(navy).text(clean(`${tbl.title} — Suite`), ML, y);
          y = pdf.y + 6;
          y = drawHeader(y);
        }

        if (rIdx % 2 === 1) {
          pdf.save();
          pdf.rect(ML, y, CONTENT_W, maxH).fill(surface);
          pdf.restore();
        }

        let cx = ML;
        for (let c = 0; c < nCols; c++) {
          const val = clean(String(row[c] ?? ""));
          const align = numSet.has(c) ? "right" : "left";
          pdf.font(numSet.has(c) ? fonts.mono : fonts.regular).fontSize(7.8).fillColor(ink).text(val, cx + 6, y + 4.5, {
            width: colWidths[c] - 12,
            align,
          });
          cx += colWidths[c];
        }

        pdf.save();
        pdf.moveTo(ML, y + maxH).lineTo(PAGE_W - MR, y + maxH).lineWidth(0.4).strokeColor(border).stroke();
        pdf.restore();
        y += maxH;
      }
    }
    y += 16;
  }

  for (const sec of input.textSections ?? []) {
    if (y + 50 > BOTTOM_LIMIT) {
      pdf.addPage();
      drawTopBar();
      y = 28;
    }
    pdf.font(fonts.bold).fontSize(11).fillColor(navy).text(clean(sec.title), ML, y);
    y = pdf.y + 8;
    for (const p of sec.paragraphs) {
      pdf.font(fonts.regular).fontSize(8);
      const bh = pdf.heightOfString(clean(p.body), { width: CONTENT_W - 16 }) + 22;
      if (y + bh > BOTTOM_LIMIT) {
        pdf.addPage();
        drawTopBar();
        y = 28;
      }
      pdf.font(fonts.bold).fontSize(8.5).fillColor(navy).text(clean(p.heading), ML, y);
      pdf.font(fonts.regular).fontSize(8).fillColor(ink).text(clean(p.body), ML, pdf.y + 2, { width: CONTENT_W, lineGap: 2 });
      y = pdf.y + 10;
    }
  }

  const range = pdf.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    pdf.switchToPage(i);
    const fy = PAGE_H - 36;
    pdf.save();
    pdf.moveTo(ML, fy).lineTo(PAGE_W - MR, fy).lineWidth(0.6).strokeColor(border).stroke();
    pdf.font(fonts.regular).fontSize(7).fillColor(muted);
    pdf.text(clean(`${input.company.name} — Édité le ${dateFr(new Date())}`), ML, fy + 8, { width: 220, align: "left" });
    pdf.text("Document généré par AZsellpro+", ML + 170, fy + 8, { width: 175, align: "center" });
    pdf.text(`Page ${i + 1} / ${range.count}`, PAGE_W - MR - 90, fy + 8, { width: 90, align: "right" });
    pdf.restore();
  }

  pdf.end();
  return done;
}
