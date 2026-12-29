// ─── DSF — couche base : chargement, calcul orchestré, arrêtés ──────────────

import { isGodReadOnly } from "@/lib/god-readonly";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import {
  DSF_DEFAULT_MAPPINGS,
  DSF_FICHES_FIELDS,
  DSF_NOTES_CATALOG,
  DSF_SHEETS,
  DSF_TEMPLATE_VERSION,
  type DsfSheetKey,
} from "./templates";
import {
  compareSheets,
  computeBalance6,
  computeSheet,
  computeTft,
  resolveMappings,
  runControls,
  snapshotFingerprint,
  sourcesFingerprint,
  verifySnapshotFingerprintSafe,
  type AccountRow,
  type Anomaly,
  type Balance6Row,
  type ComparisonRow,
  type ControlsResult,
  type EntryForTft,
  type EntryLineRow,
  type FiscalPeriod,
  type MappingRuleRow,
  type SheetResult,
} from "./engine";
import { syncStockVariation } from "@/lib/stock-accounting";

const SHEET_KEYS: DsfSheetKey[] = ["BILAN_ACTIF", "BILAN_PASSIF", "COMPTE_RESULTAT", "TRESORERIE"];

// ─── Initialisation (gabarits, correspondances, notes) ──────────────────────

/**
 * Garantit la présence des gabarits DSF, des correspondances par défaut et du
 * catalogue de notes. Idempotent — n'écrase jamais les données existantes.
 */
export async function ensureDsfSetup(companyId: string): Promise<void> {
  if (await isGodReadOnly()) return;
  // Gabarits versionnés.
  for (const sheet of DSF_SHEETS) {
    const exists = await prisma.dsfTemplate.findFirst({
      where: { companyId, key: sheet.key, version: sheet.version },
      select: { id: true },
    });
    if (!exists) {
      await prisma.dsfTemplate.create({
        data: {
          companyId,
          key: sheet.key,
          version: sheet.version,
          isActive: true,
          payload: sheet as unknown as Prisma.InputJsonValue,
        },
      });
    }
  }
  const tplMetaExists = await prisma.dsfTemplate.findFirst({
    where: { companyId, key: "NOTES", version: DSF_TEMPLATE_VERSION },
    select: { id: true },
  });
  if (!tplMetaExists) {
    await prisma.dsfTemplate.create({
      data: {
        companyId,
        key: "NOTES",
        version: DSF_TEMPLATE_VERSION,
        isActive: true,
        payload: { notes: DSF_NOTES_CATALOG } as unknown as Prisma.InputJsonValue,
      },
    });
  }
  const fichesExists = await prisma.dsfTemplate.findFirst({
    where: { companyId, key: "FICHES", version: DSF_TEMPLATE_VERSION },
    select: { id: true },
  });
  if (!fichesExists) {
    await prisma.dsfTemplate.create({
      data: {
        companyId,
        key: "FICHES",
        version: DSF_TEMPLATE_VERSION,
        isActive: true,
        payload: { fields: DSF_FICHES_FIELDS } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  // Correspondances : purge des règles obsolètes (poste inconnu du gabarit
  // courant, ex. après évolution des gabarits) puis ajout des défauts manquants.
  // Les règles dont le poste est toujours valide sont conservées (personnalisations).
  // Seuls les codes « feuilles » (ni sous-total ni total ni valeur calculée)
  // peuvent recevoir des imputations — une règle vers un total serait ignorée.
  const validPostes = new Map<DsfSheetKey, Set<string>>(
    DSF_SHEETS.map((s) => [
      s.key,
      new Set(
        s.sections
          .flatMap((sec) => sec.items)
          .filter((i) => !i.sumOf && !i.computed)
          .map((i) => i.code),
      ),
    ]),
  );
  const existing = await prisma.dsfMappingRule.findMany({
    where: { companyId },
    select: { id: true, sheet: true, accountCode: true, poste: true },
  });
  const staleIds = existing
    .filter((r) => {
      const sheet = r.sheet as DsfSheetKey;
      const valid = validPostes.get(sheet);
      return valid !== undefined && r.poste !== "EXCL" && !valid.has(r.poste);
    })
    .map((r) => r.id);
  if (staleIds.length > 0) {
    await prisma.dsfMappingRule.deleteMany({ where: { id: { in: staleIds } } });
  }
  const covered = new Set(
    existing.filter((r) => !staleIds.includes(r.id)).map((r) => `${r.sheet}|${r.accountCode}`),
  );
  const toCreate = DSF_DEFAULT_MAPPINGS.filter((m) => !covered.has(`${m.sheet}|${m.accountCode}`));
  if (toCreate.length > 0) {
    await prisma.dsfMappingRule.createMany({
      data: toCreate.map((m) => ({
        companyId,
        accountCode: m.accountCode,
        sheet: m.sheet,
        poste: m.poste,
        sign: m.sign ?? 1,
        note: m.note ?? null,
      })),
    });
  }

  // Catalogue de notes (au niveau entreprise, réutilisable chaque exercice).
  const noteCount = await prisma.dsfNote.count({ where: { companyId, fiscalYearId: null } });
  if (noteCount === 0) {
    await prisma.dsfNote.createMany({
      data: DSF_NOTES_CATALOG.map((n, i) => ({
        companyId,
        fiscalYearId: null,
        ref: n.ref,
        title: n.title,
        body: null,
        sortOrder: i,
        isActive: true,
      })),
    });
  }
}

// ─── Chargement des données sources ─────────────────────────────────────────

interface LoadedData {
  accounts: AccountRow[];
  /** Toutes les lignes postées jusqu'à la fin de l'exercice N (pour N et N-1). */
  lines: EntryLineRow[];
  /** Écritures de l'exercice N (pour le TFT). */
  entriesN: EntryForTft[];
}

async function loadDsfData(companyId: string, yearN: FiscalPeriod): Promise<LoadedData> {
  const accounts = (await prisma.account.findMany({
    where: { companyId, isActive: true },
    select: { id: true, code: true, label: true, class: true },
  })) as AccountRow[];

  const linesRaw = await prisma.journalEntryLine.findMany({
    where: {
      entry: {
        companyId,
        isPosted: true,
        entryDate: { lte: yearN.endDate },
      },
    },
    select: {
      accountId: true,
      debit: true,
      credit: true,
      entryId: true,
      entry: { select: { entryDate: true } },
    },
  });
  const lines: EntryLineRow[] = linesRaw.map((l) => ({
    entryId: l.entryId,
    accountId: l.accountId,
    debit: Number(l.debit),
    credit: Number(l.credit),
    entryDate: l.entry.entryDate,
  }));

  const entriesRaw = await prisma.journalEntry.findMany({
    where: {
      companyId,
      isPosted: true,
      entryDate: { gte: yearN.startDate, lte: yearN.endDate },
    },
    select: {
      id: true,
      lines: { select: { accountId: true, debit: true, credit: true } },
    },
  });
  const entriesN: EntryForTft[] = entriesRaw.map((e) => ({
    lines: e.lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit), credit: Number(l.credit) })),
  }));

  return { accounts, lines, entriesN };
}

async function loadMappingRules(companyId: string): Promise<MappingRuleRow[]> {
  const rows = await prisma.dsfMappingRule.findMany({ where: { companyId } });
  return rows.map((r) => ({
    accountCode: r.accountCode,
    sheet: r.sheet,
    poste: r.poste,
    sign: r.sign,
    note: r.note,
  }));
}

// ─── Calcul orchestré ───────────────────────────────────────────────────────

export interface DsfComputation {
  fiscalYearN: FiscalPeriod;
  fiscalYearN1: FiscalPeriod | null;
  balanceN: Balance6Row[];
  balanceN1: Balance6Row[] | null;
  sheetsN: SheetResult[];
  sheetsN1: SheetResult[] | null;
  comparison: ComparisonRow[] | null;
  controls: ControlsResult;
  /** Empreinte des données sources (écritures postées). */
  sourcesHash: string;
  /** Versions de gabarits utilisées. */
  templateVersions: Record<string, string>;
  /** Gabarits chargés (pour l'impression et les exports). */
  sheets: typeof DSF_SHEETS;
}

/** Exercice N-1 : le plus récent exercice terminé avant le début de N. */
export async function findPreviousFiscalYear(companyId: string, yearN: FiscalPeriod): Promise<FiscalPeriod | null> {
  const prev = await prisma.fiscalYear.findFirst({
    where: { companyId, endDate: { lt: yearN.startDate } },
    orderBy: { endDate: "desc" },
    select: { id: true, label: true, startDate: true, endDate: true },
  });
  return prev;
}

/**
 * Calcule l'ensemble des états pour l'exercice N (et N-1 en pro forma).
 * Ne persiste rien — utilisé pour l'affichage et pour figer l'arrêté.
 */
export async function computeDsf(
  companyId: string,
  yearN: FiscalPeriod,
  opts: { includePrevious?: boolean } = {},
): Promise<DsfComputation> {
  await syncStockVariation(companyId);
  await ensureDsfSetup(companyId);
  const yearN1 = opts.includePrevious === false ? null : await findPreviousFiscalYear(companyId, yearN);
  const [{ accounts, lines, entriesN }, rules] = await Promise.all([
    loadDsfData(companyId, yearN),
    loadMappingRules(companyId),
  ]);

  const balanceN = computeBalance6(accounts, lines, yearN);
  const balanceN1 = yearN1 ? computeBalance6(accounts, lines, yearN1) : null;

  const mappingN = resolveMappings(accounts, rules, SHEET_KEYS, balanceN);
  const mappingN1 = balanceN1 ? resolveMappings(accounts, rules, SHEET_KEYS, balanceN1) : null;

  // CR d'abord (le résultat alimente le bilan). On y ajoute le solde des
  // comptes de résultat de la classe 1 (13x) : si l'entreprise a viré le
  // résultat à la clôture, les comptes 6/7 sont soldés et le résultat vit
  // dans le compte 13 — les deux mécanismes coexistent sans double comptage
  // (le compte 13 est EXCL de la table de correspondance passif).
  const reportResult = (bal: Balance6Row[]) => {
    const s = bal
      .filter((b) => b.class === 1 && b.code.startsWith("13"))
      .reduce((acc, b) => acc + b.net, 0);
    return Math.round(-s * 100) / 100;
  };
  const crN = computeSheet(DSF_SHEETS[2], balanceN, mappingN, { sheetKey: "COMPTE_RESULTAT" });
  const resultNetN = (crN.totals["RNET"] ?? 0) + reportResult(balanceN);
  const tftNraw = computeTft(accounts, entriesN, balanceN, mappingN);
  const bilanActifN = computeSheet(DSF_SHEETS[0], balanceN, mappingN, { sheetKey: "BILAN_ACTIF", resultNet: resultNetN });
  const bilanPassifN = computeSheet(DSF_SHEETS[1], balanceN, mappingN, { sheetKey: "BILAN_PASSIF", resultNet: resultNetN });
  const tftN = computeSheet(DSF_SHEETS[3], balanceN, mappingN, { sheetKey: "TRESORERIE", tft: tftNraw });
  const sheetsN = [bilanActifN, bilanPassifN, crN, tftN];

  let sheetsN1: SheetResult[] | null = null;
  let comparison: ComparisonRow[] | null = null;
  if (balanceN1 && yearN1 && mappingN1) {
    // Écritures de N-1 pour le TFT pro forma.
    const entriesN1Raw = await prisma.journalEntry.findMany({
      where: {
        companyId,
        isPosted: true,
        entryDate: { gte: yearN1.startDate, lte: yearN1.endDate },
      },
      select: { lines: { select: { accountId: true, debit: true, credit: true } } },
    });
    const entriesN1: EntryForTft[] = entriesN1Raw.map((e) => ({
      lines: e.lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit), credit: Number(l.credit) })),
    }));
    const crN1 = computeSheet(DSF_SHEETS[2], balanceN1, mappingN1, { sheetKey: "COMPTE_RESULTAT" });
    const resultNetN1 = (crN1.totals["RNET"] ?? 0) + reportResult(balanceN1);
    const tftN1raw = computeTft(accounts, entriesN1, balanceN1, mappingN1);
    sheetsN1 = [
      computeSheet(DSF_SHEETS[0], balanceN1, mappingN1, { sheetKey: "BILAN_ACTIF", resultNet: resultNetN1 }),
      computeSheet(DSF_SHEETS[1], balanceN1, mappingN1, { sheetKey: "BILAN_PASSIF", resultNet: resultNetN1 }),
      crN1,
      computeSheet(DSF_SHEETS[3], balanceN1, mappingN1, { sheetKey: "TRESORERIE", tft: tftN1raw }),
    ];
    comparison = compareSheets(sheetsN, sheetsN1);
  }

  const controls = runControls({
    balance: balanceN,
    bilanActif: bilanActifN,
    bilanPassif: bilanPassifN,
    cr: crN,
    tft: tftNraw,
    mapping: mappingN,
    accounts,
  });

  const templateVersions = Object.fromEntries(DSF_SHEETS.map((s) => [s.key, s.version]));

  return {
    fiscalYearN: yearN,
    fiscalYearN1: yearN1,
    balanceN,
    balanceN1,
    sheetsN,
    sheetsN1,
    comparison,
    controls,
    sourcesHash: sourcesFingerprint(
      lines.map((l) => ({ entryId: l.entryId, accountId: l.accountId, debit: l.debit, credit: l.credit })),
    ),
    templateVersions,
    sheets: DSF_SHEETS,
  };
}

// ─── Arrêté de la liasse ────────────────────────────────────────────────────

export interface ArreterResult {
  ok: boolean;
  error?: string;
  statementId?: string;
  proformaId?: string;
}

/**
 * Arrête la liasse d'un exercice : fige les états calculés (instantané +
 * empreintes), crée aussi la version PROFORMA de l'exercice N-1.
 * Exige le droit spécial CLOTURER_PERIODE (vérifié en amont) et une balance
 * sans anomalie bloquante.
 */
export async function arreterLiasse(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  fiscalYearId: string,
): Promise<ArreterResult> {
  const year = await prisma.fiscalYear.findFirst({ where: { id: fiscalYearId, companyId: ctx.companyId } });
  if (!year) return { ok: false, error: "Exercice introuvable." };

  const existing = await prisma.dsfStatement.findFirst({
    where: { companyId: ctx.companyId, fiscalYearId, kind: "LIASSE" },
    select: { id: true },
  });
  if (existing) return { ok: false, error: "Une liasse est déjà arrêtée pour cet exercice." };

  const period: FiscalPeriod = { id: year.id, label: year.label, startDate: year.startDate, endDate: year.endDate };
  const comp = await computeDsf(ctx.companyId, period);

  if (comp.controls.hasErrors) {
    const errs = comp.controls.anomalies.filter((a) => a.severity === "error").map((a) => a.message).join(" ");
    return { ok: false, error: `Arrêté impossible — anomalies bloquantes : ${errs}` };
  }

  const now = new Date();
  const buildSnapshot = (c: DsfComputation, kind: string) => ({
    kind,
    fiscalYear: { id: c.fiscalYearN.id, label: c.fiscalYearN.label, startDate: c.fiscalYearN.startDate, endDate: c.fiscalYearN.endDate },
    fiscalYearN1: c.fiscalYearN1
      ? { id: c.fiscalYearN1.id, label: c.fiscalYearN1.label, startDate: c.fiscalYearN1.startDate, endDate: c.fiscalYearN1.endDate }
      : null,
    sheets: c.sheetsN.map((s) => ({ key: s.key, title: s.title, version: s.version, disclaimer: s.disclaimer, items: s.items, totals: s.totals })),
    sheetsN1: c.sheetsN1?.map((s) => ({ key: s.key, items: s.items, totals: s.totals })),
    comparison: c.comparison,
    controls: { checks: c.controls.checks, anomalies: c.controls.anomalies },
    templateVersions: c.templateVersions,
    computedAt: now.toISOString(),
  });

  return prisma.$transaction(async (tx) => {
    const snapshot = buildSnapshot(comp, "LIASSE");
    const stmt = await tx.dsfStatement.create({
      data: {
        companyId: ctx.companyId,
        fiscalYearId,
        kind: "LIASSE",
        status: "ARRETE",
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        fingerprint: snapshotFingerprint(snapshot),
        sourcesHash: comp.sourcesHash,
        templateVersions: comp.templateVersions as unknown as Prisma.InputJsonValue,
        arreteAt: now,
        arreteById: ctx.dbUser?.id ?? null,
      },
    });

    // Version pro forma de l'exercice N-1 (mêmes règles, données N-1).
    let proformaId: string | undefined;
    if (comp.fiscalYearN1 && comp.sheetsN1) {
      const snapN1 = {
        kind: "PROFORMA",
        fiscalYear: { id: comp.fiscalYearN1.id, label: comp.fiscalYearN1.label, startDate: comp.fiscalYearN1.startDate, endDate: comp.fiscalYearN1.endDate },
        sheets: comp.sheetsN1.map((s) => ({ key: s.key, title: s.title, version: s.version, disclaimer: s.disclaimer, items: s.items, totals: s.totals })),
        templateVersions: comp.templateVersions,
        computedAt: now.toISOString(),
      };
      const pro = await tx.dsfStatement.upsert({
        where: { companyId_fiscalYearId_kind: { companyId: ctx.companyId, fiscalYearId: comp.fiscalYearN1.id, kind: "PROFORMA" } },
        create: {
          companyId: ctx.companyId,
          fiscalYearId: comp.fiscalYearN1.id,
          kind: "PROFORMA",
          status: "ARRETE",
          snapshot: snapN1 as unknown as Prisma.InputJsonValue,
          fingerprint: snapshotFingerprint(snapN1),
          sourcesHash: comp.sourcesHash,
          templateVersions: comp.templateVersions as unknown as Prisma.InputJsonValue,
          arreteAt: now,
          arreteById: ctx.dbUser?.id ?? null,
        },
        update: {},
      });
      proformaId = pro.id;
    }

    await logAudit(
      {
        companyId: ctx.companyId,
        userId: ctx.dbUser?.id ?? null,
        action: "arrete",
        entity: "dsf_statement",
        entityId: stmt.id,
        detail: `Liasse DSF arrêtée — exercice ${year.label} (empreinte ${stmt.fingerprint.slice(0, 12)}…)${proformaId ? " + pro forma N-1" : ""}`,
      },
      tx,
    );
    return { ok: true, statementId: stmt.id, proformaId };
  });
}

// ─── Lecture des versions arrêtées ──────────────────────────────────────────

export interface StatementIntegrity {
  ok: boolean;
  /** EMPREINTE_OK | EMPREINTE_CASSEE | SOURCES_MODIFIEES | NON_VERIFIE */
  status: string;
  detail?: string;
}

/** Vérifie l'empreinte du snapshot stocké (altération du snapshot). */
export function verifySnapshotFingerprint(snapshot: unknown, fingerprint: string): boolean {
  return verifySnapshotFingerprintSafe(snapshot, fingerprint);
}

/**
 * Intégrité complète : empreinte du snapshot + comparaison de l'empreinte
 * des sources (les écritures postées n'ont pas changé depuis l'arrêté).
 */
export async function checkStatementIntegrity(statementId: string): Promise<StatementIntegrity> {
  const stmt = await prisma.dsfStatement.findUnique({ where: { id: statementId } });
  if (!stmt) return { ok: false, status: "INTROUVABLE" };
  if (!verifySnapshotFingerprint(stmt.snapshot, stmt.fingerprint)) {
    return { ok: false, status: "EMPREINTE_CASSEE", detail: "Le snapshot stocké ne correspond plus à son empreinte." };
  }
  // Recalculer l'empreinte des sources à date d'arrêté : on compare au hash
  // stocké — toute écriture postée/annulée postérieure le fait diverger.
  const year = await prisma.fiscalYear.findUnique({ where: { id: stmt.fiscalYearId } });
  if (!year) return { ok: true, status: "NON_VERIFIE", detail: "Exercice source introuvable." };
  const { lines } = await loadDsfData(stmt.companyId, { id: year.id, label: year.label, startDate: year.startDate, endDate: year.endDate });
  const currentHash = sourcesFingerprint(
    lines.map((l) => ({ entryId: l.entryId, accountId: l.accountId, debit: l.debit, credit: l.credit })),
  );
  if (currentHash !== stmt.sourcesHash) {
    return { ok: false, status: "SOURCES_MODIFIEES", detail: "Des écritures ont été modifiées ou ajoutées depuis l'arrêté." };
  }
  return { ok: true, status: "OK" };
}

export async function listStatements(companyId: string) {
  return prisma.dsfStatement.findMany({
    where: { companyId },
    include: {
      fiscalYear: { select: { id: true, label: true, startDate: true, endDate: true } },
      validations: { orderBy: { createdAt: "desc" }, take: 5 },
    },
    orderBy: { arreteAt: "desc" },
  });
}

// ─── Validation expert-comptable ────────────────────────────────────────────

export async function addDsfValidation(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  input: { statementId: string; expertName: string; expertRole?: string; status: "VALIDE" | "ECART"; findings?: string },
) {
  const stmt = await prisma.dsfStatement.findFirst({ where: { id: input.statementId, companyId: ctx.companyId } });
  if (!stmt) throw new Error("Version arrêtée introuvable.");
  const v = await prisma.dsfValidation.create({
    data: {
      companyId: ctx.companyId,
      statementId: stmt.id,
      expertName: input.expertName.trim(),
      expertRole: input.expertRole?.trim() || null,
      status: input.status,
      findings: input.findings?.trim() || null,
    },
  });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.dbUser?.id ?? null,
    action: "validate",
    entity: "dsf_statement",
    entityId: stmt.id,
    detail: `Validation ${input.status} par ${input.expertName}${input.expertRole ? ` (${input.expertRole})` : ""}`,
  });
  return v;
}

// ─── Notes annexes ──────────────────────────────────────────────────────────

export async function listDsfNotes(companyId: string, fiscalYearId: string | null) {
  // Notes de l'exercice + notes modèle (fiscalYearId null) en appoint.
  const rows = await prisma.dsfNote.findMany({
    where: { companyId, isActive: true, OR: [{ fiscalYearId }, { fiscalYearId: null }] },
    orderBy: [{ sortOrder: "asc" }, { ref: "asc" }],
  });
  // Dédupliquer : la note d'exercice prime sur le modèle.
  const byRef = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const cur = byRef.get(r.ref);
    if (!cur || r.fiscalYearId) byRef.set(r.ref, r);
  }
  return [...byRef.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.ref.localeCompare(b.ref));
}

export async function upsertDsfNote(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  input: { id?: string; fiscalYearId?: string | null; ref: string; title: string; body?: string | null; sortOrder?: number },
) {
  const fiscalYearId = input.fiscalYearId ?? null;
  const data = {
    ref: input.ref.trim(),
    title: input.title.trim(),
    body: input.body?.trim() ? input.body : null,
    sortOrder: input.sortOrder ?? 0,
    fiscalYearId,
  };
  // fiscalYearId est nullable : MySQL traite les NULL comme distincts dans un
  // index unique — on recherche explicitement au lieu d'un upsert.
  const existing = await prisma.dsfNote.findFirst({
    where: { companyId: ctx.companyId, ref: data.ref, fiscalYearId },
  });
  const note = input.id
    ? await prisma.dsfNote.update({ where: { id: input.id }, data })
    : existing
      ? await prisma.dsfNote.update({ where: { id: existing.id }, data })
      : await prisma.dsfNote.create({ data: { companyId: ctx.companyId, ...data } });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.dbUser?.id ?? null,
    action: input.id ? "update" : "create",
    entity: "dsf_note",
    entityId: note.id,
    detail: `Note annexe ${data.ref} — ${data.title}`,
  });
  return note;
}

// ─── Correspondances ────────────────────────────────────────────────────────

export async function listDsfMappingRules(companyId: string) {
  return prisma.dsfMappingRule.findMany({
    where: { companyId },
    orderBy: [{ sheet: "asc" }, { accountCode: "asc" }, { poste: "asc" }],
  });
}

export async function upsertDsfMappingRule(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  input: { accountCode: string; sheet: string; poste: string; sign?: number; note?: string | null },
) {
  if (!SHEET_KEYS.includes(input.sheet as DsfSheetKey) && !["NOTES", "FICHES"].includes(input.sheet)) {
    throw new Error("Feuille invalide.");
  }
  const accountCode = input.accountCode.trim();
  if (!accountCode) throw new Error("Code compte requis.");
  const rule = await prisma.dsfMappingRule.upsert({
    where: {
      companyId_accountCode_sheet_poste: {
        companyId: ctx.companyId,
        accountCode,
        sheet: input.sheet,
        poste: input.poste,
      },
    },
    create: {
      companyId: ctx.companyId,
      accountCode,
      sheet: input.sheet,
      poste: input.poste,
      sign: input.sign === -1 ? -1 : 1,
      note: input.note?.trim() || null,
    },
    update: { sign: input.sign === -1 ? -1 : 1, note: input.note?.trim() || null },
  });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.dbUser?.id ?? null,
    action: "update",
    entity: "dsf_mapping_rule",
    entityId: rule.id,
    detail: `Correspondance ${accountCode} → ${input.sheet}/${input.poste}`,
  });
  return rule;
}

export async function deleteDsfMappingRule(ctx: { companyId: string; dbUser?: { id: string } | null }, id: string) {
  const rule = await prisma.dsfMappingRule.findFirst({ where: { id, companyId: ctx.companyId } });
  if (!rule) throw new Error("Règle introuvable.");
  await prisma.dsfMappingRule.delete({ where: { id } });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.dbUser?.id ?? null,
    action: "delete",
    entity: "dsf_mapping_rule",
    entityId: id,
    detail: `Correspondance ${rule.accountCode} → ${rule.sheet}/${rule.poste} supprimée`,
  });
}

export { SHEET_KEYS };
export type { Anomaly, Balance6Row, ControlsResult, SheetResult, ComparisonRow };
