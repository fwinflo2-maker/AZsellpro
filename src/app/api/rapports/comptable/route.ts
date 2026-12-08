import { pdfResponse } from "@/lib/pdf/pdf-response";
import { NextResponse } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import { buildAccountStatement, buildGeneralBalance, CLASS_LABELS } from "@/lib/reports/accounting-reports";

/**
 * États comptables PDF calculés côté serveur (aucune donnée transmise par le
 * navigateur n'est imprimée) :
 *   GET /api/rapports/comptable?type=grand-livre&compte=<id>[&ex=<id>][&agence=CODE]
 *   GET /api/rapports/comptable?type=balance[&ex=<id>][&agence=CODE]
 */
export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("accounting", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const companyId = ctx.companyId;

  const url = new URL(request.url);
  const type = url.searchParams.get("type") ?? "balance";
  const inline = url.searchParams.get("inline") === "1";

  // Exercice : demandé, sinon le plus récent.
  const exId = url.searchParams.get("ex");
  const fy = exId
    ? await prisma.fiscalYear.findFirst({ where: { id: exId, companyId } })
    : await prisma.fiscalYear.findFirst({ where: { companyId }, orderBy: { startDate: "desc" } });
  if (!fy) return NextResponse.json({ error: "Aucun exercice comptable défini." }, { status: 404 });
  const period = { startDate: fy.startDate, endDate: fy.endDate };

  // Périmètre analytique, borné aux agences autorisées (même règle que /comptabilite).
  const scopeIds = scopeAgencyIds(ctx);
  const agencies = scopeIds.length
    ? await prisma.agency.findMany({ where: { id: { in: scopeIds } }, select: { id: true, code: true, name: true } })
    : [];
  const agencyParam = url.searchParams.get("agence");
  const agencyFilter = agencyParam && agencyParam !== "ALL" ? agencies.find((a) => a.code === agencyParam) ?? null : null;
  const analyticIds = agencyFilter ? [agencyFilter.id] : ctx.profile.scope === "all" ? undefined : scopeIds;
  const scopeLabel = agencyFilter ? `${agencyFilter.code} — ${agencyFilter.name}` : analyticIds ? "Agences autorisées" : "Toutes agences (consolidé)";

  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });
  const companyInfo = {
    name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
    address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
  };
  const periodLabel = `Du ${dateFr(fy.startDate)} au ${dateFr(fy.endDate)}`;
  const fyStatus = fy.status === "OPEN" ? "Exercice ouvert — état provisoire" : "Exercice clôturé — état définitif";
  const editedBy = ctx.dbUser?.name ?? null;
  const signed = (n: number) => (n === 0 ? "0" : `${amount(Math.abs(Math.round(n)))} ${n > 0 ? "D" : "C"}`);

  let buffer: Buffer;
  let filename: string;

  if (type === "grand-livre") {
    const accountId = url.searchParams.get("compte");
    if (!accountId) return NextResponse.json({ error: "Compte requis." }, { status: 400 });
    const st = await buildAccountStatement(companyId, accountId, analyticIds, period);
    if (!st) return NextResponse.json({ error: "Compte introuvable." }, { status: 404 });

    const rows: (string | number)[][] = [];
    const styles: ReportRowStyle[] = [];
    rows.push([dateFr(fy.startDate), "AN", "—", "Solde d'ouverture (report à nouveau)", "", st.opening.balance > 0 ? amount(st.opening.balance) : "", st.opening.balance < 0 ? amount(-st.opening.balance) : "", signed(st.opening.balance)]);
    styles.push("opening");
    for (const r of st.rows) {
      rows.push([dateFr(r.date), r.journal, r.reference ?? "—", r.label, r.lettrage ?? "", r.debit ? amount(r.debit) : "", r.credit ? amount(r.credit) : "", signed(r.balance)]);
      styles.push("normal");
    }
    rows.push(["", "", "", `Total des mouvements de l'exercice (${st.movements.count} écriture(s))`, "", amount(st.movements.debit), amount(st.movements.credit), ""]);
    styles.push("subtotal");
    rows.push(["", "", "", "Solde de clôture", "", st.closing.debit ? amount(st.closing.debit) : "", st.closing.credit ? amount(st.closing.credit) : "", signed(st.closing.balance)]);
    styles.push("total");

    const nature = st.closing.balance > 0 ? "débiteur" : st.closing.balance < 0 ? "créditeur" : "soldé";
    buffer = await generateExecutiveReportPdf({
      company: companyInfo,
      title: "GRAND LIVRE DU COMPTE",
      subtitle: `${st.account.code} — ${st.account.label}`,
      badge: fy.label.toUpperCase(),
      orientation: "landscape",
      editedBy,
      confidential: true,
      meta: [
        ["Compte", `${st.account.code} — ${st.account.label}`],
        ["Classe", `${st.account.class} — ${CLASS_LABELS[st.account.class] ?? ""}`],
        ["Période", periodLabel],
        ["Périmètre", scopeLabel],
        ["Statut", fyStatus],
        ["Référentiel", "SYSCOHADA révisé"],
      ],
      kpis: [
        { label: "Solde d'ouverture", value: signed(st.opening.balance), sub: "Report à nouveau" },
        { label: "Mouvements débit", value: amount(st.movements.debit), sub: `${st.movements.count} écriture(s)` },
        { label: "Mouvements crédit", value: amount(st.movements.credit) },
        { label: "Solde de clôture", value: signed(st.closing.balance), sub: `Solde ${nature}`, tone: "neutral" },
      ],
      blocks: [
        {
          type: "table",
          title: "Détail des écritures",
          subtitle: "Montants en FCFA · Solde progressif : D = débiteur, C = créditeur · AN = à-nouveau",
          headers: ["Date", "Jnl", "Pièce", "Libellé", "Let.", "Débit", "Crédit", "Solde"],
          widths: [9, 5, 11, 37, 5, 11, 11, 11],
          numericCols: [5, 6, 7],
          rows,
          rowStyles: styles,
          footnote: st.truncated ? "Attention : édition limitée aux 3 000 premières écritures de l'exercice — affinez par agence." : undefined,
        },
        ...(st.account.class >= 6 && st.account.class <= 8
          ? []
          : [{
              type: "callout" as const,
              tone: "info" as const,
              title: "Contrôle de cohérence",
              body: `Solde d'ouverture ${signed(st.opening.balance)} + débits ${amount(st.movements.debit)} − crédits ${amount(st.movements.credit)} = solde de clôture ${signed(st.closing.balance)}.`,
            }]),
      ],
      signatures: ["Établi par — Le Comptable", "Vérifié par — Le Chef comptable / DAF"],
    });
    filename = `grand-livre-${st.account.code}-${fy.label}`;
  } else {
    const bal = await buildGeneralBalance(companyId, analyticIds, period);
    const rows: (string | number)[][] = [];
    const styles: ReportRowStyle[] = [];
    const fmt = (n: number) => (n ? amount(Math.round(n)) : "");
    const classes = [...new Set(bal.rows.map((r) => r.class))].sort((a, b) => a - b);
    for (const cls of classes) {
      const list = bal.rows.filter((r) => r.class === cls);
      rows.push([`Classe ${cls} — ${CLASS_LABELS[cls] ?? ""}`]);
      styles.push("section");
      for (const r of list) {
        rows.push([r.code, r.label, fmt(r.openingD), fmt(r.openingC), fmt(r.moveD), fmt(r.moveC), fmt(r.closingD), fmt(r.closingC)]);
        styles.push("normal");
      }
      const s = (k: "openingD" | "openingC" | "moveD" | "moveC" | "closingD" | "closingC") => list.reduce((a, r) => a + r[k], 0);
      rows.push(["", `Total classe ${cls}`, fmt(s("openingD")), fmt(s("openingC")), fmt(s("moveD")), fmt(s("moveC")), fmt(s("closingD")), fmt(s("closingC"))]);
      styles.push("subtotal");
    }
    const t = bal.totals;
    rows.push(["", "TOTAL GÉNÉRAL", amount(Math.round(t.openingD)), amount(Math.round(t.openingC)), amount(Math.round(t.moveD)), amount(Math.round(t.moveC)), amount(Math.round(t.closingD)), amount(Math.round(t.closingC))]);
    styles.push("total");

    const result = bal.rows.filter((r) => r.class >= 6 && r.class <= 8).reduce((s, r) => s + r.closingC - r.closingD, 0);
    buffer = await generateExecutiveReportPdf({
      company: companyInfo,
      title: "BALANCE GÉNÉRALE",
      subtitle: "Balance à six colonnes — SYSCOHADA révisé",
      badge: fy.label.toUpperCase(),
      orientation: "landscape",
      editedBy,
      confidential: true,
      meta: [
        ["Période", periodLabel],
        ["Périmètre", scopeLabel],
        ["Statut", fyStatus],
        ["Comptes mouvementés", String(bal.rows.length)],
        ["Équilibre", bal.balanced ? "Balance équilibrée" : "DÉSÉQUILIBRE — à analyser"],
        ["Référentiel", "SYSCOHADA révisé"],
      ],
      kpis: [
        { label: "Mouvements débit", value: amount(Math.round(t.moveD)) },
        { label: "Mouvements crédit", value: amount(Math.round(t.moveC)) },
        { label: "Équilibre", value: bal.balanced ? "Équilibrée" : "Déséquilibrée", sub: bal.balanced ? "Débit = crédit" : `Écart ${amount(Math.round(t.moveD - t.moveC))}`, tone: bal.balanced ? "up" : "alert" },
        { label: "Résultat provisoire", value: amount(Math.round(result)), sub: result >= 0 ? "Bénéfice (classes 6-8)" : "Perte (classes 6-8)", tone: result >= 0 ? "up" : "down" },
      ],
      blocks: [
        ...(!bal.balanced
          ? [{ type: "callout" as const, tone: "danger" as const, title: "Balance déséquilibrée", body: "Le total des débits diffère du total des crédits. Lancez la révision comptable (contrôle des écritures déséquilibrées) avant toute exploitation de cet état." }]
          : []),
        {
          type: "table",
          title: "Balance des comptes",
          subtitle: "Montants en FCFA · Comptes de gestion (classes 6 à 8) remis à zéro à l'ouverture de l'exercice · 130 = résultat antérieur en instance d'affectation",
          headers: ["Compte", "Intitulé", "Ouverture débit", "Ouverture crédit", "Mouvements débit", "Mouvements crédit", "Solde débiteur", "Solde créditeur"],
          widths: [7, 27, 11, 11, 11, 11, 11, 11],
          numericCols: [2, 3, 4, 5, 6, 7],
          rows,
          rowStyles: styles,
        },
      ],
      signatures: ["Établi par — Le Comptable", "Vérifié par — Le Chef comptable / DAF", "Approuvé par — La Direction générale"],
    });
    filename = `balance-generale-${fy.label}`;
  }

  const safe = filename.replace(/[^\w-]+/g, "-");
  return pdfResponse(buffer, `${inline ? "inline" : "attachment"}; filename="${safe}.pdf"`);
}
