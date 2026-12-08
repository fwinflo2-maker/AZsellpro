import { prisma } from "@/lib/prisma";
import { postJournalEntry } from "@/lib/accounting";
import { nextReference } from "@/lib/refs";
import { logAudit } from "@/lib/audit";

/**
 * Immobilisations (PROMPT 9 §15) : fiches d'immobilisations, amortissement
 * linéaire mensuel, écritures 681/28 générées une seule fois par mois
 * (contrainte unique assetId+year+month — anti-doublon).
 */

export interface AssetContext {
  companyId: string;
  userId?: string | null;
}

const num = (v: unknown) => Number(v ?? 0);

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Comptes SYSCOHADA révisé d'une catégorie d'immobilisation, du plus précis
 * au plus général (le premier compte existant dans le plan est retenu) :
 * compte d'actif (2x), amortissements (28x) et dotation (681x).
 */
export function assetAccounts(category?: string | null): { asset: string[]; amort: string[]; dotation: string[] } {
  const corporelle = { dotation: ["6813", "681"] };
  switch (category) {
    case "LOGICIEL":
      return { asset: ["213", "21"], amort: ["2813", "281", "28"], dotation: ["6812", "681"] };
    case "CONSTRUCTION":
      return { asset: ["231", "23"], amort: ["2831", "283", "28"], ...corporelle };
    case "VEHICULE":
      return { asset: ["245", "24"], amort: ["2845", "284", "28"], ...corporelle };
    case "INFORMATIQUE":
      return { asset: ["2442", "244", "24"], amort: ["2844", "284", "28"], ...corporelle };
    case "MOBILIER":
      return { asset: ["2444", "244", "24"], amort: ["2844", "284", "28"], ...corporelle };
    case "MATERIEL":
      return { asset: ["241", "24"], amort: ["2841", "284", "28"], ...corporelle };
    default:
      return { asset: ["248", "24"], amort: ["2848", "284", "28"], ...corporelle };
  }
}

/** Contrepartie d'une acquisition selon le mode de financement. */
export function fundingAccounts(funding?: string | null): string[] {
  switch (funding) {
    case "BANQUE": return ["521", "52"];
    case "CAISSE": return ["571", "57"];
    case "APPORT": return ["101", "104"];
    default: return ["481", "4811", "48"]; // Fournisseurs d'investissements
  }
}

/** Premier code de la liste présent (et actif) dans le plan de la société. */
async function firstExistingAccount(tx: Tx, companyId: string, candidates: string[]): Promise<string> {
  const found = await tx.account.findMany({ where: { companyId, code: { in: candidates }, isActive: true }, select: { code: true } });
  const codes = new Set(found.map((a) => a.code));
  const hit = candidates.find((c) => codes.has(c));
  if (!hit) {
    throw new Error(`Aucun des comptes SYSCOHADA ${candidates.join(" / ")} n'existe dans le plan comptable. Importez le plan SYSCOHADA révisé (Paramétrage → Comptabilité).`);
  }
  return hit;
}

export async function listAssets(companyId: string, agencyIds: string[]) {
  const assets = await prisma.fixedAsset.findMany({
    where: { companyId, OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] },
    include: { depreciations: { orderBy: [{ year: "desc" }, { month: "desc" }] } },
    orderBy: { acquisitionDate: "desc" },
  });
  const agencyCodes = new Map(
    (await prisma.agency.findMany({
      where: { id: { in: assets.map((a) => a.agencyId).filter((x): x is string => !!x) } },
      select: { id: true, code: true },
    })).map((a) => [a.id, a.code]),
  );

  return assets.map((a) => {
    const depreciated = a.depreciations.reduce((s, d) => s + num(d.amount), 0);
    const netValue = num(a.acquisitionCost) - depreciated;
    const monthly = Math.max(0, (num(a.acquisitionCost) - num(a.residualValue)) / Math.max(1, a.usefulLifeMonths));
    return {
      id: a.id,
      code: a.code,
      label: a.label,
      category: a.category,
      acquisitionDate: a.acquisitionDate,
      acquisitionCost: num(a.acquisitionCost),
      usefulLifeMonths: a.usefulLifeMonths,
      residualValue: num(a.residualValue),
      method: a.method,
      agencyCode: (a.agencyId && agencyCodes.get(a.agencyId)) || "Siège",
      isActive: a.isActive,
      depreciated,
      netValue,
      monthly,
      monthsDone: a.depreciations.length,
    };
  });
}

export async function createAsset(
  ctx: AssetContext,
  input: {
    code?: string; label: string; category?: string;
    acquisitionDate: Date; acquisitionCost: number;
    usefulLifeMonths: number; residualValue?: number;
    agencyId?: string | null;
    /** Financement : FOURNISSEUR (481, défaut), BANQUE (521), CAISSE (571), APPORT (101). */
    funding?: string | null;
  },
) {
  if (!(input.acquisitionCost > 0)) throw new Error("Coût d'acquisition invalide.");
  if (!(input.usefulLifeMonths > 0)) throw new Error("Durée d'amortissement invalide.");
  const label = input.label.trim();
  if (!label) throw new Error("Libellé obligatoire.");

  return prisma.$transaction(async (tx) => {
    // Code saisi ou numéro automatique IMM-AAAA-NNNNN
    const code = input.code?.trim().toUpperCase() || await nextReference(tx, ctx.companyId, "IMM");
    const exists = await tx.fixedAsset.findFirst({ where: { companyId: ctx.companyId, code } });
    if (exists) throw new Error(`Une immobilisation « ${code} » existe déjà.`);

    const asset = await tx.fixedAsset.create({
      data: {
        companyId: ctx.companyId,
        agencyId: input.agencyId || null,
        code, label,
        category: input.category ?? null,
        acquisitionDate: input.acquisitionDate,
        acquisitionCost: input.acquisitionCost,
        usefulLifeMonths: input.usefulLifeMonths,
        residualValue: input.residualValue ?? 0,
        method: "LINEAR",
      },
    });

    // Acquisition SYSCOHADA révisé : débit compte d'immobilisation de la
    // catégorie (2442 informatique, 2444 mobilier, 245 transport, 231
    // bâtiments, 213 logiciels…) / crédit 481 Fournisseurs d'investissements
    // (ou 521 Banque, 571 Caisse, 101 Capital en cas d'apport en nature).
    const accounts = assetAccounts(input.category);
    const immoAccount = await firstExistingAccount(tx, ctx.companyId, accounts.asset);
    const fundingAccount = await firstExistingAccount(tx, ctx.companyId, fundingAccounts(input.funding));
    await postJournalEntry(tx, {
      companyId: ctx.companyId,
      journalCode: "OD",
      reference: code,
      label: `Acquisition ${label} (${code})`,
      sourceType: "manual",
      sourceId: asset.id,
      agencyId: input.agencyId || null,
      createdById: ctx.userId ?? null,
      lines: [
        { accountCode: immoAccount, debit: input.acquisitionCost, agencyId: input.agencyId || null },
        { accountCode: fundingAccount, credit: input.acquisitionCost, agencyId: input.agencyId || null },
      ],
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: input.agencyId || null,
        action: "create",
        entity: "fixed_asset",
        entityId: asset.id,
        detail: `Immobilisation ${code} « ${label} » — ${input.acquisitionCost} FCFA`,
      }, tx);
    return asset;
  });
}

/**
 * Mois d'amortissement dus pour un actif, du premier mois suivant la mise
 * en service (prorata temporis mensuel) jusqu'au mois courant inclus, hors
 * mois déjà passés. Fonction pure.
 */
export function dueDepreciationMonths(
  acquisitionDate: Date,
  done: { year: number; month: number }[],
  now: Date,
): { year: number; month: number }[] {
  // Premier mois amorti : le mois d'acquisition si elle a lieu le 1er,
  // sinon le mois suivant.
  let y = acquisitionDate.getFullYear();
  let m = acquisitionDate.getMonth() + (acquisitionDate.getDate() === 1 ? 0 : 1);
  if (m > 11) { m = 0; y++; }
  const doneSet = new Set(done.map((d) => `${d.year}-${d.month}`));
  const out: { year: number; month: number }[] = [];
  const endKey = now.getFullYear() * 12 + now.getMonth();
  while (y * 12 + m <= endKey) {
    if (!doneSet.has(`${y}-${m + 1}`)) out.push({ year: y, month: m + 1 });
    m++;
    if (m > 11) { m = 0; y++; }
  }
  return out;
}

/**
 * Passe l'amortissement linéaire de tous les mois dus (rattrapage des mois
 * non passés inclus) pour tous les actifs actifs, ou un actif précis.
 * Idempotent : une ligne par (actif, année, mois) — contrainte unique.
 * Écriture SYSCOHADA : débit 6813 (corporelles) / 6812 (incorporelles),
 * crédit 28x correspondant au compte d'actif (2844, 2845, 2831, 2813…).
 * Les mois tombant dans un exercice clôturé sont ignorés (signalés).
 */
export async function runMonthlyDepreciation(ctx: AssetContext, assetId?: string) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const assets = await prisma.fixedAsset.findMany({
    where: {
      companyId: ctx.companyId,
      isActive: true,
      ...(assetId ? { id: assetId } : {}),
      acquisitionDate: { lte: now },
    },
    include: { depreciations: true },
  });

  let posted = 0;
  let skipped = 0;
  const results: { code: string; amount: number; period: string; entry?: boolean }[] = [];
  const errors: string[] = [];

  for (const asset of assets) {
    const total = num(asset.acquisitionCost) - num(asset.residualValue);
    const monthly = total / Math.max(1, asset.usefulLifeMonths);
    let depreciatedSoFar = asset.depreciations.reduce((s, d) => s + num(d.amount), 0);
    const due = dueDepreciationMonths(asset.acquisitionDate, asset.depreciations, now);
    if (due.length === 0) { skipped++; continue; }

    for (const d of due) {
      // Plafond : ne jamais amortir au-delà de (coût − valeur résiduelle)
      const remaining = Math.max(0, total - depreciatedSoFar);
      const amount = Math.min(Math.round(monthly * 100) / 100, Math.round(remaining * 100) / 100);
      if (amount <= 0) break;
      const firstDay = new Date(d.year, d.month - 1, 1);
      const period = `${d.year}-${String(d.month).padStart(2, "0")}`;
      try {
        await prisma.$transaction(async (tx) => {
          const accounts = assetAccounts(asset.category);
          const [dotation, amort] = await Promise.all([
            firstExistingAccount(tx, ctx.companyId, accounts.dotation),
            firstExistingAccount(tx, ctx.companyId, accounts.amort),
          ]);
          await tx.fixedAssetDepreciation.create({
            data: { assetId: asset.id, year: d.year, month: d.month, amount },
          });
          const entry = await postJournalEntry(tx, {
            companyId: ctx.companyId,
            journalCode: "OD",
            entryDate: firstDay,
            reference: `AMORT-${asset.code}-${d.year}${String(d.month).padStart(2, "0")}`,
            label: `Amortissement ${asset.code} — ${d.month}/${d.year}`,
            sourceType: "manual",
            sourceId: asset.id,
            agencyId: asset.agencyId,
            createdById: ctx.userId ?? null,
            lines: [
              { accountCode: dotation, debit: amount, agencyId: asset.agencyId },
              { accountCode: amort, credit: amount, agencyId: asset.agencyId },
            ],
          });
          await tx.fixedAssetDepreciation.updateMany({
            where: { assetId: asset.id, year: d.year, month: d.month },
            data: { entryId: entry.id },
          });
        });
        depreciatedSoFar += amount;
        posted++;
        results.push({ code: asset.code, amount, period });
      } catch (e) {
        skipped++; // doublon concurrent (contrainte unique) ou exercice clôturé
        const msg = e instanceof Error ? e.message : "erreur";
        if (!/Unique constraint/i.test(msg)) errors.push(`${asset.code} ${period} : ${msg}`);
      }
    }
  }

  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.userId ?? null,
    action: "create",
    entity: "fixed_asset",
    detail: `Amortissements jusqu'à ${year}-${String(month).padStart(2, "0")} : ${posted} écriture(s), ${skipped} ignorée(s)${errors.length ? ` — ${errors.slice(0, 3).join(" ; ")}` : ""}`,
  });

  return { year, month, posted, skipped, results, errors };
}

export async function setAssetActive(ctx: AssetContext, assetId: string, isActive: boolean) {
  const asset = await prisma.fixedAsset.findFirst({ where: { id: assetId, companyId: ctx.companyId } });
  if (!asset) throw new Error("Immobilisation introuvable.");
  return prisma.fixedAsset.update({ where: { id: assetId }, data: { isActive } });
}
