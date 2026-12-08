// Rapport de gestion de la Direction générale — assemblage serveur de tous
// les indicateurs du périmètre autorisé, prêt pour l'édition PDF premium.

import {
  directionSynthesis, agencyComparison, directionTreasury,
  directionReceivablesPayables, directionStocks, evaluateDirectionAlerts,
} from "@/lib/direction";
import { getSupervision, resolvePeriod, previousPeriod } from "@/lib/supervision";
import { computeSig, loadSigRows, type SigResult } from "@/lib/reports/accounting-reports";
import { amount } from "@/lib/format";

export async function buildDirectionReport(
  companyId: string,
  agencyIds: string[],
  opts: { period?: string | null; agencyFilter?: string | null; consolidated: boolean },
) {
  const period = resolvePeriod(opts.period);
  const prev = previousPeriod(period, opts.period);
  const scopeIds = opts.agencyFilter && agencyIds.includes(opts.agencyFilter) ? [opts.agencyFilter] : agencyIds;
  // Lignes comptables : vue consolidée = toutes les lignes (siège inclus).
  const sigScope = opts.consolidated && !opts.agencyFilter ? undefined : scopeIds;

  const [synth, agencies, treasury, aged, stocks, alerts, sup, sigRows, sigPrevRows] = await Promise.all([
    directionSynthesis(companyId, agencyIds, opts.period, opts.agencyFilter),
    agencyComparison(companyId, scopeIds, opts.period),
    directionTreasury(companyId, scopeIds),
    directionReceivablesPayables(companyId, scopeIds),
    directionStocks(companyId, scopeIds),
    evaluateDirectionAlerts(companyId, scopeIds),
    getSupervision(companyId, { agencyIds, agencyFilter: opts.agencyFilter, period: opts.period }),
    loadSigRows(companyId, { gte: period.from, lt: period.to }, sigScope),
    loadSigRows(companyId, { gte: prev.from, lt: prev.to }, sigScope),
  ]);

  const sig = computeSig(sigRows);
  const sigPrev = computeSig(sigPrevRows);

  return { period, prev, synth, agencies, treasury, aged, stocks, alerts, sup, sig, sigPrev, commentary: buildCommentary({ synth, treasury, aged, stocks, alerts, sig, agencies }) };
}

export interface CommentaryInput {
  synth: Awaited<ReturnType<typeof directionSynthesis>>;
  treasury: Awaited<ReturnType<typeof directionTreasury>>;
  aged: Awaited<ReturnType<typeof directionReceivablesPayables>>;
  stocks: Awaited<ReturnType<typeof directionStocks>>;
  alerts: Awaited<ReturnType<typeof evaluateDirectionAlerts>>;
  agencies: Awaited<ReturnType<typeof agencyComparison>>;
  sig: SigResult;
}
export type CommentaryItem = { tone: "success" | "warning" | "danger" | "info"; title: string; body: string };

const f = (n: number) => `${amount(Math.round(n))} FCFA`;
const pctTxt = (n: number) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;

/**
 * Commentaire de gestion rédigé automatiquement à partir des chiffres
 * (déterministe — aucune donnée inventée). Chaque constat est assorti d'un
 * niveau : positif, vigilance ou alerte.
 */
export function buildCommentary(r: CommentaryInput): CommentaryItem[] {
  const out: CommentaryItem[] = [];
  const k = r.synth.kpis;
  const v = r.synth.variations;

  // Activité
  if (k.ca > 0) {
    const evo = v.ca == null ? "sans base de comparaison sur la période précédente" : `${v.ca >= 0 ? "en hausse" : "en baisse"} de ${pctTxt(Math.abs(v.ca))} par rapport à la période précédente`;
    out.push({
      tone: v.ca != null && v.ca < -10 ? "warning" : "success",
      title: "Activité commerciale",
      body: `Le chiffre d'affaires HT net s'établit à ${f(k.ca)} (${k.caCount} facture(s)), ${evo}.`
        + (k.margeRate != null ? ` La marge commerciale atteint ${f(k.marge)}, soit un taux de marge de ${pctTxt(k.margeRate)} du CA HT.` : ""),
    });
    if (k.margeRate != null && k.margeRate < 10) {
      out.push({ tone: "warning", title: "Taux de marge faible", body: `Un taux de marge de ${pctTxt(k.margeRate)} laisse peu de capacité à couvrir les charges de structure. Vérifier la politique tarifaire, les remises accordées et les coûts d'achat (CMUP).` });
    }
  } else {
    out.push({ tone: "info", title: "Activité commerciale", body: "Aucune facture validée sur la période : le chiffre d'affaires est nul." });
  }

  // Classement des agences
  const ranked = r.agencies.filter((a) => a.ca > 0);
  if (ranked.length > 1) {
    const total = ranked.reduce((s, a) => s + a.ca, 0);
    const top = ranked[0];
    const last = ranked[ranked.length - 1];
    out.push({
      tone: "info",
      title: "Contribution des agences",
      body: `${top.code} — ${top.name} réalise ${pctTxt((top.ca / total) * 100)} du CA du réseau (${f(top.ca)}) ; ${last.code} — ${last.name} ferme la marche avec ${f(last.ca)}.`,
    });
  }

  // Rentabilité comptable
  if (r.sig.chiffreAffaires !== 0 || r.sig.resultatNet !== 0) {
    out.push({
      tone: r.sig.resultatNet >= 0 ? "success" : "danger",
      title: "Rentabilité (comptabilité SYSCOHADA)",
      body: `Valeur ajoutée ${f(r.sig.valeurAjoutee)}, excédent brut d'exploitation ${f(r.sig.ebe)}, résultat des activités ordinaires ${f(r.sig.rao)} : le résultat net comptable de la période ressort à ${f(r.sig.resultatNet)} (${r.sig.resultatNet >= 0 ? "bénéfice" : "perte"}).`,
    });
  }

  // Trésorerie
  const t = r.treasury.forecast;
  out.push({
    tone: t.projected < 0 ? "danger" : t.projected < t.current * 0.5 ? "warning" : "success",
    title: "Trésorerie à 30 jours",
    body: `Disponibilités actuelles ${f(t.current)} (banques ${f(r.treasury.bankTotal)}, caisses ouvertes ${f(r.treasury.cashTotal)}). Encaissements attendus ${f(t.expectedIn)}, décaissements attendus ${f(t.expectedOut)} : trésorerie projetée ${f(t.projected)}.`
      + (t.projected < 0 ? " Un besoin de financement est à anticiper (relances clients, négociation des échéances fournisseurs, ligne de crédit)." : ""),
  });

  // Créances
  const late = r.aged.clientAging.filter((b) => ["31-60 j", "61-90 j", "+90 j"].includes(b.bucket)).reduce((s, b) => s + b.amount, 0);
  if (r.aged.totals.clients > 0) {
    const share = (late / r.aged.totals.clients) * 100;
    out.push({
      tone: share > 30 ? "danger" : share > 10 ? "warning" : "success",
      title: "Recouvrement clients",
      body: `Encours clients ${f(r.aged.totals.clients)}, dont ${f(late)} échus depuis plus de 30 jours (${pctTxt(share)}).`
        + (r.aged.creditExceeded.length ? ` ${r.aged.creditExceeded.length} client(s) dépassent leur plafond de crédit.` : ""),
    });
  }

  // Stocks
  if (r.stocks.totalValue > 0 || r.stocks.ruptures.length) {
    out.push({
      tone: r.stocks.ruptures.length > 0 || r.stocks.dormantCount > 0 ? "warning" : "success",
      title: "Stocks",
      body: `Stock valorisé au coût moyen pondéré : ${f(r.stocks.totalValue)}. ${r.stocks.ruptures.length} référence(s) en rupture, ${r.stocks.dormantCount} référence(s) sans mouvement depuis 90 jours.`,
    });
  }

  // Alertes configurées
  if (r.alerts.length) {
    out.push({
      tone: r.alerts.some((a) => a.severity === "CRITICAL") ? "danger" : "warning",
      title: `${r.alerts.length} alerte(s) de pilotage active(s)`,
      body: r.alerts.map((a) => `${a.label} : ${a.message}`).join(" · "),
    });
  }
  return out;
}

/** Lignes du compte de résultat synthétique (N et N-1) pour l'édition. */
export function sigTable(sig: SigResult, prev: SigResult) {
  const rows: { label: string; key: keyof SigResult; style: "normal" | "subtotal" | "total" }[] = [
    { label: "Chiffre d'affaires (70)", key: "chiffreAffaires", style: "normal" },
    { label: "dont ventes de marchandises (701)", key: "ventesMarchandises", style: "normal" },
    { label: "Marge commerciale (701 − 601 − 6031)", key: "margeCommerciale", style: "subtotal" },
    { label: "Valeur ajoutée", key: "valeurAjoutee", style: "subtotal" },
    { label: "Charges de personnel (66)", key: "chargesPersonnel", style: "normal" },
    { label: "Excédent brut d'exploitation (EBE)", key: "ebe", style: "subtotal" },
    { label: "Résultat d'exploitation", key: "resultatExploitation", style: "subtotal" },
    { label: "Résultat financier", key: "resultatFinancier", style: "normal" },
    { label: "Résultat des activités ordinaires (RAO)", key: "rao", style: "subtotal" },
    { label: "Résultat hors activités ordinaires (HAO)", key: "resultatHao", style: "normal" },
    { label: "Participation des travailleurs (87)", key: "participation", style: "normal" },
    { label: "Impôt sur le résultat (89)", key: "impot", style: "normal" },
    { label: "RÉSULTAT NET", key: "resultatNet", style: "total" },
  ];
  return rows.map((r) => {
    const n = sig[r.key];
    const p = prev[r.key];
    const evo = p !== 0 ? Math.round(((n - p) / Math.abs(p)) * 1000) / 10 : null;
    return { ...r, n, p, evo };
  });
}
