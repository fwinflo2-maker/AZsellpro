// ─── Moteur de calcul DSF — fonctions pures, sans accès base ────────────────
// Entrées : comptes, écritures postées, règles de correspondance, gabarits.
// Sorties : balance 6 colonnes, états (bilan, CR, TFT), contrôles, empreintes.

import crypto from "node:crypto";
import type { DsfItemDef, DsfSheetDef, DsfSheetKey } from "./templates";

// ─── Types d'entrée ─────────────────────────────────────────────────────────

export interface AccountRow {
  id: string;
  code: string;
  label: string;
  class: number;
}

/** Ligne d'écriture enrichie de sa date (pour la répartition ouverture/mouvements). */
export interface EntryLineRow {
  entryId: string;
  accountId: string;
  debit: number;
  credit: number;
  entryDate: Date;
}

/** Écriture regroupée (pour le TFT : ventilations par contrepartie). */
export interface EntryForTft {
  lines: { accountId: string; debit: number; credit: number }[];
}

export interface MappingRuleRow {
  accountCode: string;
  sheet: string;
  poste: string;
  sign: number;
  note?: string | null;
}

export interface FiscalPeriod {
  id: string;
  label: string;
  startDate: Date;
  endDate: Date;
}

// ─── Balance 6 colonnes ─────────────────────────────────────────────────────

export interface Balance6Row {
  accountId: string;
  code: string;
  label: string;
  class: number;
  openDebit: number;
  openCredit: number;
  movDebit: number;
  movCredit: number;
  closeDebit: number;
  closeCredit: number;
  /** Solde débiteur (+) ou créditeur (−) en clôture. */
  net: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Balance en 6 colonnes pour un exercice [start, end] :
 * - soldes d'ouverture = écritures antérieures au début de l'exercice ;
 * - mouvements = écritures de l'exercice ;
 * - soldes de clôture = ouverture + mouvements.
 * `lines` doit contenir TOUTES les lignes postées jusqu'à end (tri indifférent).
 */
export function computeBalance6(
  accounts: AccountRow[],
  lines: EntryLineRow[],
  period: { startDate: Date; endDate: Date },
): Balance6Row[] {
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const rows = new Map<string, Balance6Row>();
  const ensure = (accountId: string): Balance6Row | null => {
    const acc = accById.get(accountId);
    if (!acc) return null;
    let row = rows.get(accountId);
    if (!row) {
      row = {
        accountId, code: acc.code, label: acc.label, class: acc.class,
        openDebit: 0, openCredit: 0, movDebit: 0, movCredit: 0,
        closeDebit: 0, closeCredit: 0, net: 0,
      };
      rows.set(accountId, row);
    }
    return row;
  };

  for (const l of lines) {
    const row = ensure(l.accountId);
    if (!row) continue;
    const inPeriod = l.entryDate >= period.startDate && l.entryDate <= period.endDate;
    if (inPeriod) {
      row.movDebit += l.debit;
      row.movCredit += l.credit;
    } else if (l.entryDate < period.startDate) {
      row.openDebit += l.debit;
      row.openCredit += l.credit;
    }
    // Les lignes postérieures à endDate sont ignorées (snapshot à date).
  }

  const out: Balance6Row[] = [];
  for (const row of rows.values()) {
    row.openDebit = r2(row.openDebit);
    row.openCredit = r2(row.openCredit);
    row.movDebit = r2(row.movDebit);
    row.movCredit = r2(row.movCredit);
    row.closeDebit = r2(row.openDebit + row.movDebit);
    row.closeCredit = r2(row.openCredit + row.movCredit);
    row.net = r2(row.closeDebit - row.closeCredit);
    out.push(row);
  }
  return out.sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
}

// ─── Table de correspondance ────────────────────────────────────────────────

export interface ResolvedMapping {
  /** accountId → { sheet → { poste, sign } } ; poste "EXCL" = exclu de l'état. */
  byAccountSheet: Map<string, Map<string, { poste: string; sign: number; note: string | null }>>;
  /** Comptes mouvementés sans correspondance, par feuille. */
  unmapped: Map<string, { accountId: string; code: string; label: string; class: number; net: number }[]>;
}

/**
 * Résout les règles : pour chaque compte et chaque feuille, la règle au
 * préfixe le plus long gagne. Une règle « EXCL » exclut le compte de la feuille.
 */
export function resolveMappings(
  accounts: AccountRow[],
  rules: MappingRuleRow[],
  sheets: DsfSheetKey[],
  balance: Balance6Row[],
): ResolvedMapping {
  const byAccountSheet = new Map<string, Map<string, { poste: string; sign: number; note: string | null }>>();
  const netByAccount = new Map(balance.map((b) => [b.accountId, b.net]));
  const unmapped = new Map<string, { accountId: string; code: string; label: string; class: number; net: number }[]>();

  // Index des règles par feuille, triées par longueur de préfixe décroissante.
  const rulesBySheet = new Map<string, MappingRuleRow[]>();
  for (const sheet of sheets) {
    rulesBySheet.set(
      sheet,
      rules
        .filter((r) => r.sheet === sheet)
        .sort((a, b) => b.accountCode.length - a.accountCode.length),
    );
  }

  for (const acc of accounts) {
    const net = netByAccount.get(acc.id) ?? 0;
    if (net === 0) continue; // compte non mouvementé : ignoré partout
    const sheetMap = new Map<string, { poste: string; sign: number; note: string | null }>();
    byAccountSheet.set(acc.id, sheetMap);
    for (const sheet of sheets) {
      const sheetRules = rulesBySheet.get(sheet) ?? [];
      const rule = sheetRules.find((r) => acc.code.startsWith(r.accountCode));
      if (!rule) {
        const list = unmapped.get(sheet) ?? [];
        list.push({ accountId: acc.id, code: acc.code, label: acc.label, class: acc.class, net });
        unmapped.set(sheet, list);
        continue;
      }
      if (rule.poste === "EXCL") continue;
      sheetMap.set(sheet, { poste: rule.poste, sign: rule.sign || 1, note: rule.note ?? null });
    }
  }
  return { byAccountSheet, unmapped };
}

// ─── Calcul d'un état ───────────────────────────────────────────────────────

export interface SheetItemResult {
  code: string;
  label: string;
  /** Montant calculé (null si non déterminé). */
  amount: number | null;
  kind: "poste" | "sous_total" | "total" | "computed";
  section: string;
  /** Comptes contributifs (pour l'exploration). */
  accounts: { accountId: string; code: string; label: string; contribution: number }[] | null;
}

export interface SheetResult {
  key: DsfSheetKey;
  title: string;
  version: string;
  disclaimer?: string;
  items: SheetItemResult[];
  /** Totaux de contrôle par code d'item (ex. TA, TP, RNET). */
  totals: Record<string, number>;
}

/**
 * Calcule un état à partir de la balance et des correspondances.
 * `resultNet` = résultat net du compte de résultat (injecté dans le bilan).
 * `tft` = résultat du tableau des flux (injecté dans l'état TRESORERIE).
 */
export function computeSheet(
  sheet: DsfSheetDef,
  balance: Balance6Row[],
  mapping: ResolvedMapping,
  opts: {
    sheetKey: DsfSheetKey;
    resultNet?: number;
    tft?: { ouverture: number; cloture: number; flows: Record<string, number> };
    /** Comptes à inclure dans le détail (exploration) — défaut : tous. */
    detailAccounts?: boolean;
  },
): SheetResult {
  const { sheetKey } = opts;
  const amounts = new Map<string, number>();
  const contributors = new Map<string, { accountId: string; code: string; label: string; contribution: number }[]>();

  const add = (poste: string, value: number, acc: Balance6Row, contribution: number) => {
    amounts.set(poste, (amounts.get(poste) ?? 0) + value);
    if (opts.detailAccounts !== false) {
      const list = contributors.get(poste) ?? [];
      list.push({ accountId: acc.accountId, code: acc.code, label: acc.label, contribution: r2(contribution) });
      contributors.set(poste, list);
    }
  };

  for (const row of balance) {
    const rule = mapping.byAccountSheet.get(row.accountId)?.get(sheetKey);
    if (!rule) continue;
    let value: number;
    if (sheetKey === "BILAN_ACTIF") {
      // Classes 4-5 (tiers, trésorerie) : seul le solde débiteur va à l'actif ;
      // le solde créditeur du même compte rejoint le passif s'il y est mappé.
      if ((row.class === 4 || row.class === 5) && row.net <= 0) continue;
      value = row.net * rule.sign; // actif : solde débiteur positif
    } else if (sheetKey === "BILAN_PASSIF") {
      if ((row.class === 4 || row.class === 5) && -row.net <= 0) continue;
      value = -row.net * rule.sign; // passif : solde créditeur positif
    } else if (sheetKey === "COMPTE_RESULTAT") {
      // Classe 7 = produits (créditeur) ; autres classes = charges (débiteur).
      value = (row.class === 7 ? -row.net : row.net) * rule.sign;
    } else {
      continue; // TRESORERIE : calcul dédié (contreparties)
    }
    if (value === 0) continue;
    add(rule.poste, value, row, value);
  }

  // Injecter les valeurs calculées.
  const resultNet = opts.resultNet ?? 0;
  if (sheetKey === "BILAN_PASSIF") {
    // Résultat signé : bénéfice créditeur, perte débiteur (montant négatif).
    amounts.set("RES", resultNet);
  }
  if (sheetKey === "TRESORERIE" && opts.tft) {
    amounts.set("TRS_OUV", opts.tft.ouverture);
    amounts.set("TRS_FIN", opts.tft.cloture);
    for (const [code, v] of Object.entries(opts.tft.flows)) amounts.set(code, v);
  }

  // Résoudre les items : sous-totaux puis totaux (ordre de déclaration = dépendances déjà ordonnées).
  const values = new Map<string, number>();
  const items: SheetItemResult[] = [];
  const totals: Record<string, number> = {};

  for (const section of sheet.sections) {
    for (const item of section.items) {
      const result = resolveItem(item, amounts, values, section.title, contributors);
      items.push(result);
      values.set(item.code, result.amount ?? 0);
      totals[item.code] = result.amount ?? 0;
    }
  }

  return { key: sheetKey, title: sheet.title, version: sheet.version, disclaimer: sheet.disclaimer, items, totals };
}

function resolveItem(
  item: DsfItemDef,
  amounts: Map<string, number>,
  values: Map<string, number>,
  section: string,
  contributors: Map<string, { accountId: string; code: string; label: string; contribution: number }[]>,
): SheetItemResult {
  const kind = item.sumOf ? (item.bold ? "total" : "sous_total") : item.computed ? "computed" : "poste";
  let amount: number | null = null;

  if (item.computed === "RESULTAT_BENEFICE") {
    // Injecté en amont dans `amounts` (clé RES, signée).
    amount = r2(amounts.get("RES") ?? 0);
  } else if (item.computed === "TRESORERIE_OUV" || item.computed === "TRESORERIE_FIN") {
    amount = r2(amounts.get(item.code) ?? 0);
  } else if (item.sumOf) {
    let sum = 0;
    for (const code of item.sumOf) sum += values.get(code) ?? amounts.get(code) ?? 0;
    for (const code of item.less ?? []) sum -= values.get(code) ?? amounts.get(code) ?? 0;
    amount = r2(sum);
  } else {
    amount = r2(amounts.get(item.code) ?? 0);
    // Poste sans correspondance ni flux : null si jamais alimenté.
    if (!amounts.has(item.code) && item.computed === undefined) amount = null;
  }

  return {
    code: item.code,
    label: item.label,
    amount,
    kind,
    section,
    accounts: contributors.get(item.code) ?? null,
  };
}

// ─── Tableau des flux de trésorerie ─────────────────────────────────────────

const TREASURY_CLASSES = new Set([5]);

/**
 * TFT méthode directe simplifiée : pour chaque écriture, le mouvement net de
 * trésorerie (classe 5) est ventilé entre les catégories (F_EXP / F_INV /
 * F_FIN) au prorata des montants des comptes de contrepartie.
 * `posteOf` = résolution mapping TRESORERIE par accountId (défaut : classe).
 */
export function computeTft(
  accounts: AccountRow[],
  entries: EntryForTft[],
  balance: Balance6Row[],
  mapping: ResolvedMapping,
): { ouverture: number; cloture: number; flows: Record<string, number>; detail: { category: string; amount: number }[] } {
  const classById = new Map(accounts.map((a) => [a.id, a.class]));
  const treasuryIds = new Set(accounts.filter((a) => TREASURY_CLASSES.has(a.class)).map((a) => a.id));

  const flows: Record<string, number> = {};
  const detail: { entryId?: string; category: string; amount: number }[] = [];

  for (const entry of entries) {
    // Mouvement net de trésorerie de l'écriture (débit − crédit sur classe 5).
    let treasuryNet = 0;
    const counterpart = new Map<string, number>(); // accountId → poids
    for (const l of entry.lines) {
      const cls = classById.get(l.accountId);
      if (cls === undefined) continue;
      if (TREASURY_CLASSES.has(cls)) {
        treasuryNet += l.debit - l.credit;
      } else {
        const w = Math.abs(l.debit - l.credit) || (l.debit + l.credit);
        counterpart.set(l.accountId, (counterpart.get(l.accountId) ?? 0) + w);
      }
    }
    if (Math.abs(treasuryNet) < 0.005 || counterpart.size === 0) continue;

    const totalWeight = [...counterpart.values()].reduce((s, w) => s + w, 0);
    if (totalWeight <= 0) continue;

    // Ventiler le flux de trésorerie au prorata des contreparties.
    const perCategory = new Map<string, number>();
    for (const [accountId, weight] of counterpart) {
      const rule = mapping.byAccountSheet.get(accountId)?.get("TRESORERIE");
      const cls = classById.get(accountId) ?? 0;
      const category = rule && rule.poste !== "EXCL" ? rule.poste : cls === 2 ? "F_INV" : cls === 1 ? "F_FIN" : "F_EXP";
      perCategory.set(category, (perCategory.get(category) ?? 0) + treasuryNet * (weight / totalWeight));
    }
    for (const [cat, amount] of perCategory) {
      flows[cat] = r2((flows[cat] ?? 0) + amount);
      detail.push({ category: cat, amount: r2(amount) });
    }
  }

  // Ouverture = soldes nets des comptes de trésorerie à l'ouverture de
  // l'exercice (balance 6 colonnes) ; clôture = soldes nets en clôture.
  const ouverture = r2(
    balance.filter((b) => treasuryIds.has(b.accountId)).reduce((s, b) => s + (b.openDebit - b.openCredit), 0),
  );
  const cloture = r2(balance.filter((b) => treasuryIds.has(b.accountId)).reduce((s, b) => s + b.net, 0));
  return { ouverture, cloture, flows, detail };
}

// ─── Contrôles automatiques ─────────────────────────────────────────────────

export interface Anomaly {
  code: string;
  severity: "error" | "warning";
  message: string;
  /** Feuille et code d'item concernés (pour le lien d'exploration). */
  sheet?: DsfSheetKey;
  itemCode?: string;
  /** Comptes concernés. */
  accountCodes?: string[];
}

export interface ControlsResult {
  anomalies: Anomaly[];
  hasErrors: boolean;
  checks: { code: string; ok: boolean; detail: string }[];
}

export function runControls(input: {
  balance: Balance6Row[];
  bilanActif: SheetResult;
  bilanPassif: SheetResult;
  cr: SheetResult;
  tft: { ouverture: number; cloture: number; flows: Record<string, number> };
  mapping: ResolvedMapping;
  accounts: AccountRow[];
}): ControlsResult {
  const anomalies: Anomaly[] = [];
  const checks: { code: string; ok: boolean; detail: string }[] = [];

  // 1. Équilibre de la balance (totaux débit = crédit sur mouvements).
  const totMovD = r2(input.balance.reduce((s, b) => s + b.movDebit, 0));
  const totMovC = r2(input.balance.reduce((s, b) => s + b.movCredit, 0));
  const totOpenD = r2(input.balance.reduce((s, b) => s + b.openDebit, 0));
  const totOpenC = r2(input.balance.reduce((s, b) => s + b.openCredit, 0));
  const balanceOk = Math.abs(totMovD - totMovC) < 0.01 && Math.abs(totOpenD - totOpenC) < 0.01;
  checks.push({ code: "EQUILIBRE_BALANCE", ok: balanceOk, detail: `Mouvements D ${totMovD} / C ${totMovC} ; ouverture D ${totOpenD} / C ${totOpenC}` });
  if (!balanceOk) {
    anomalies.push({
      code: "EQUILIBRE_BALANCE", severity: "error",
      message: `Balance déséquilibrée : mouvements débit ${totMovD} ≠ crédit ${totMovC} (ouverture ${totOpenD} ≠ ${totOpenC}).`,
    });
  }

  // 2. Égalité actif = passif.
  const actif = input.bilanActif.totals["TA"] ?? 0;
  const passif = input.bilanPassif.totals["TP"] ?? 0;
  const bilanOk = Math.abs(actif - passif) < 0.01;
  checks.push({ code: "BILAN_EQUILIBRE", ok: bilanOk, detail: `Actif ${actif} / Passif ${passif}` });
  if (!bilanOk) {
    anomalies.push({
      code: "BILAN_EQUILIBRE", severity: "error",
      message: `Bilan déséquilibré : actif ${actif} ≠ passif ${passif} (écart ${r2(actif - passif)}). Vérifier la table de correspondance et les comptes non mappés.`,
      sheet: "BILAN_ACTIF", itemCode: "TA",
    });
  }

  // 3. Cohérence résultat CR ↔ bilan.
  const crNet = input.cr.totals["RNET"] ?? 0;
  const bilanResult = input.bilanPassif.totals["RES"] ?? 0;
  const resultOk = Math.abs(crNet - bilanResult) < 0.01;
  checks.push({ code: "RESULTAT_COHERENCE", ok: resultOk, detail: `CR ${crNet} / bilan ${bilanResult}` });
  if (!resultOk) {
    anomalies.push({
      code: "RESULTAT_COHERENCE", severity: "error",
      message: `Résultat incohérent : compte de résultat ${crNet} ≠ résultat repris au bilan ${bilanResult}.`,
      sheet: "COMPTE_RESULTAT", itemCode: "RNET",
    });
  }

  // 4. Cohérence TFT : ouverture + flux = clôture, et clôture = trésorerie du bilan.
  const variation = r2(Object.values(input.tft.flows).reduce((s, v) => s + v, 0));
  const tftInternal = Math.abs(input.tft.ouverture + variation - input.tft.cloture) < 0.01;
  checks.push({ code: "TFT_INTERNE", ok: tftInternal, detail: `Ouverture ${input.tft.ouverture} + variation ${variation} = ${r2(input.tft.ouverture + variation)} / clôture ${input.tft.cloture}` });
  if (!tftInternal) {
    anomalies.push({ code: "TFT_INTERNE", severity: "error", message: "Le tableau des flux ne boucle pas : ouverture + flux ≠ clôture.", sheet: "TRESORERIE", itemCode: "TRS_FIN" });
  }
  // Trésorerie nette du bilan = trésorerie-actif − trésorerie-passif.
  const tresoActif = input.bilanActif.items.find((i) => i.code === "TRS")?.amount ?? null;
  const tresoPassif = input.bilanPassif.items.find((i) => i.code === "TRP")?.amount ?? null;
  const tresoNetBilan = tresoActif == null && tresoPassif == null ? null : (tresoActif ?? 0) - (tresoPassif ?? 0);
  const tftVsBilanOk = tresoNetBilan != null && Math.abs(input.tft.cloture - tresoNetBilan) < 0.01;
  checks.push({ code: "TFT_VS_BILAN", ok: tftVsBilanOk, detail: `TFT clôture ${input.tft.cloture} / trésorerie nette bilan ${tresoNetBilan}` });
  if (!tftVsBilanOk) {
    anomalies.push({
      code: "TFT_VS_BILAN", severity: "warning",
      message: `Trésorerie nette à la clôture (TFT ${input.tft.cloture}) ≠ trésorerie nette du bilan (${tresoNetBilan}). Des comptes de trésorerie sont peut-être mal répartis entre actif et passif.`,
      sheet: "TRESORERIE", itemCode: "TRS_FIN",
    });
  }

  // 5. Comptes mouvementés non mappés (avertissements).
  for (const [sheet, list] of input.mapping.unmapped) {
    const relevant = list.filter((u) => {
      if (sheet === "COMPTE_RESULTAT") return u.class === 6 || u.class === 7 || u.class === 8;
      if (sheet === "BILAN_ACTIF" || sheet === "BILAN_PASSIF") return u.class >= 1 && u.class <= 5;
      return false; // TRESORERIE : contreparties sans règle → catégorie par défaut
    });
    if (relevant.length === 0) continue;
    anomalies.push({
      code: "COMPTES_NON_MAPPES", severity: "warning",
      message: `${relevant.length} compte(s) non mappé(s) pour ${sheet} : ${relevant.slice(0, 8).map((u) => u.code).join(", ")}${relevant.length > 8 ? "…" : ""}.`,
      sheet: sheet as DsfSheetKey,
      accountCodes: relevant.map((u) => u.code),
    });
  }

  return { anomalies, hasErrors: anomalies.some((a) => a.severity === "error"), checks };
}

// ─── Comparaison N / N-1 ────────────────────────────────────────────────────

export interface ComparisonRow {
  sheet: DsfSheetKey;
  itemCode: string;
  label: string;
  section: string;
  n: number | null;
  n1: number | null;
  variation: number | null;
  variationPct: number | null;
}

export function compareSheets(
  sheetsN: SheetResult[],
  sheetsN1: SheetResult[],
): ComparisonRow[] {
  const rows: ComparisonRow[] = [];
  for (const sn of sheetsN) {
    const s1 = sheetsN1.find((s) => s.key === sn.key);
    for (const item of sn.items) {
      const prev = s1?.items.find((i) => i.code === item.code);
      const n = item.amount;
      const n1 = prev?.amount ?? null;
      const variation = n != null && n1 != null ? r2(n - n1) : null;
      const variationPct = variation != null && n1 != null && Math.abs(n1) > 0.005 ? r2((variation / Math.abs(n1)) * 10000) / 100 : null;
      rows.push({
        sheet: sn.key, itemCode: item.code, label: item.label, section: item.section,
        n, n1, variation, variationPct,
      });
    }
  }
  return rows;
}

// ─── Empreintes ─────────────────────────────────────────────────────────────

/** JSON canonique (clés triées) pour des empreintes stables.
 *  On normalise d'abord par un aller-retour JSON : Dates, Decimal et
 *  undefined sont convertis exactement comme Prisma les stocke dans la
 *  colonne Json — l'empreinte est donc identique avant et après relecture. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(JSON.parse(JSON.stringify(value))));
}

function sortKeys(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      out[k] = sortKeys((v as Record<string, unknown>)[k]);
    }
    return out;
  }
  return v;
}

export function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

/** Empreinte du snapshot figé (tout le contenu de l'état arrêté). */
export function snapshotFingerprint(snapshot: unknown): string {
  return sha256(canonicalJson(snapshot));
}

/** Le snapshot correspond-il à l'empreinte enregistrée ? */
export function verifySnapshotFingerprintSafe(snapshot: unknown, fingerprint: string): boolean {
  return snapshotFingerprint(snapshot) === fingerprint;
}

/** Empreinte des données sources : lignes d'écritures comptabilisées. */
export function sourcesFingerprint(lines: { entryId: string; accountId: string; debit: number; credit: number }[]): string {
  const canon = lines
    .map((l) => `${l.entryId}|${l.accountId}|${r2(l.debit)}|${r2(l.credit)}`)
    .sort()
    .join("\n");
  return sha256(canon);
}
