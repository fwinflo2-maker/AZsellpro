// ─── DSF — exports CSV (ouverts par Excel : séparateur « ; », BOM UTF-8) ────

import type { Balance6Row, ComparisonRow, SheetResult } from "./engine";

const num = (v: number | null | undefined) =>
  v == null ? "" : String(Math.round(v * 100) / 100).replace(".", ",");

const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;

export function balance6Csv(rows: Balance6Row[], label: string): string {
  const header = [
    "Compte", "Libellé", "Classe",
    "Ouverture débit", "Ouverture crédit",
    "Mouvements débit", "Mouvements crédit",
    "Clôture débit", "Clôture crédit", "Solde clôture",
  ];
  const lines = rows.map((r) =>
    [r.code, r.label, r.class, r.openDebit, r.openCredit, r.movDebit, r.movCredit, r.closeDebit, r.closeCredit, r.net]
      .map((v) => (typeof v === "number" ? num(v) : esc(String(v))))
      .join(";"),
  );
  const totD = rows.reduce((s, r) => s + r.movDebit, 0);
  const totC = rows.reduce((s, r) => s + r.movCredit, 0);
  lines.push(["", "TOTAUX", "", "", "", num(totD), num(totC), "", "", ""].join(";"));
  return "\uFEFF" + [esc(label), header.join(";"), ...lines].join("\n");
}

export function balanceCompareCsv(rowsN: Balance6Row[], rowsN1: Balance6Row[] | null, labelN: string, labelN1: string | null): string {
  const header = [
    "Compte", "Libellé",
    `${labelN} ouverture D`, `${labelN} ouverture C`, `${labelN} mvt D`, `${labelN} mvt C`, `${labelN} clôture D`, `${labelN} clôture C`,
    ...(labelN1 ? [`${labelN1} clôture D`, `${labelN1} clôture C`] : []),
    "Solde N", "Solde N-1", "Variation",
  ];
  const byCode = new Map((rowsN1 ?? []).map((r) => [r.code, r]));
  const lines = rowsN.map((r) => {
    const p = byCode.get(r.code);
    return [
      r.code, r.label,
      num(r.openDebit), num(r.openCredit), num(r.movDebit), num(r.movCredit), num(r.closeDebit), num(r.closeCredit),
      ...(labelN1 ? [num(p?.closeDebit), num(p?.closeCredit)] : []),
      num(r.net), num(p?.net), p ? num(r.net - p.net) : "",
    ].map((v, i) => (i < 2 ? esc(String(v)) : v)).join(";");
  });
  return "\uFEFF" + [esc(`Balance ${labelN}${labelN1 ? ` vs ${labelN1}` : ""}`), header.join(";"), ...lines].join("\n");
}

export function sheetCsv(sheet: SheetResult, labelN: string, sheetN1?: SheetResult | null): string {
  const header = [
    "Section", "Code", "Poste",
    `${labelN} N`, ...(sheetN1 ? [`${labelN} N-1`, "Variation", "Variation %"] : []),
  ];
  const byCode = new Map((sheetN1?.items ?? []).map((i) => [i.code, i]));
  const lines = sheet.items.map((i) => {
    const p = byCode.get(i.code);
    const variation = i.amount != null && p?.amount != null ? i.amount - p.amount : null;
    const pct = variation != null && p?.amount ? (variation / Math.abs(p.amount)) * 100 : null;
    return [
      i.section, i.code, i.label,
      num(i.amount),
      ...(sheetN1 ? [num(p?.amount ?? null), num(variation), pct == null ? "" : `${Math.round(pct * 100) / 100} %`] : []),
    ].map((v, idx) => (idx < 3 ? esc(String(v)) : v)).join(";");
  });
  return "\uFEFF" + [esc(sheet.title), header.join(";"), ...lines].join("\n");
}

export function comparisonCsv(rows: ComparisonRow[], labelN: string, labelN1: string): string {
  const header = ["État", "Code", "Poste", `${labelN}`, labelN1, "Variation", "Variation %"];
  const lines = rows.map((r) =>
    [r.sheet, r.itemCode, r.label, num(r.n), num(r.n1), num(r.variation), r.variationPct == null ? "" : `${r.variationPct} %`]
      .map((v, i) => (i < 3 ? esc(String(v)) : v))
      .join(";"),
  );
  return "\uFEFF" + [esc(`Comparaison ${labelN} / ${labelN1}`), header.join(";"), ...lines].join("\n");
}

export function notesCsv(notes: { ref: string; title: string; body: string | null }[]): string {
  const lines = notes.map((n) => [n.ref, n.title, n.body ?? ""].map((v) => esc(v)).join(";"));
  return "\uFEFF" + ["Référence;Note;Texte"].concat(lines).join("\n");
}
