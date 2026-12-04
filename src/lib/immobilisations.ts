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

    // Acquisition : débit immobilisation / crédit 281 (ou 101 si apport)
    // On comptabilise via le compte d'immobilisation le plus proche : 245 Matériel de transport
    // ou 21 Immobilisations corporelles selon la catégorie.
    const immoAccount = input.category === "VEHICULE" ? "245" : "21";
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
        { accountCode: "101", credit: input.acquisitionCost, agencyId: input.agencyId || null },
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
 * Passe l'amortissement linéaire du mois courant pour tous les actifs
 * (ou un actif précis). Idempotent : une ligne par (asset, année, mois).
 */
export async function runMonthlyDepreciation(ctx: AssetContext, assetId?: string) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const firstDay = new Date(year, month - 1, 1);

  const assets = await prisma.fixedAsset.findMany({
    where: {
      companyId: ctx.companyId,
      isActive: true,
      ...(assetId ? { id: assetId } : {}),
      acquisitionDate: { lte: firstDay },
    },
    include: { depreciations: true },
  });

  let posted = 0;
  let skipped = 0;
  const results: { code: string; amount: number; entry?: boolean }[] = [];

  for (const asset of assets) {
    const alreadyDone = asset.depreciations.some((d) => d.year === year && d.month === month);
    if (alreadyDone) { skipped++; continue; }

    const total = num(asset.acquisitionCost) - num(asset.residualValue);
    const monthly = total / Math.max(1, asset.usefulLifeMonths);
    // Plafond : ne jamais amortir au-delà de (coût − résiduel)
    const depreciatedSoFar = asset.depreciations.reduce((s, d) => s + num(d.amount), 0);
    const remaining = Math.max(0, total - depreciatedSoFar);
    const amount = Math.min(Math.round(monthly * 100) / 100, Math.round(remaining * 100) / 100);
    if (amount <= 0) { skipped++; continue; }

    try {
      await prisma.$transaction(async (tx) => {
        await tx.fixedAssetDepreciation.create({
          data: { assetId: asset.id, year, month, amount },
        });
        const entry = await postJournalEntry(tx, {
          companyId: ctx.companyId,
          journalCode: "OD",
          entryDate: firstDay,
          reference: `AMORT-${asset.code}-${year}${String(month).padStart(2, "0")}`,
          label: `Amortissement ${asset.code} — ${month}/${year}`,
          sourceType: "manual",
          sourceId: asset.id,
          createdById: ctx.userId ?? null,
          lines: [
            { accountCode: "681", debit: amount },
            { accountCode: "28", credit: amount },
          ],
        });
        await tx.fixedAssetDepreciation.updateMany({
          where: { assetId: asset.id, year, month },
          data: { entryId: entry.id },
        });
      });
      posted++;
      results.push({ code: asset.code, amount });
    } catch {
      skipped++; // doublon concurrent — contrainte unique
    }
  }

  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.userId ?? null,
    action: "create",
    entity: "fixed_asset",
    detail: `Amortissements ${year}-${String(month).padStart(2, "0")} : ${posted} écriture(s), ${skipped} ignorée(s)`,
  });

  return { year, month, posted, skipped, results };
}

export async function setAssetActive(ctx: AssetContext, assetId: string, isActive: boolean) {
  const asset = await prisma.fixedAsset.findFirst({ where: { id: assetId, companyId: ctx.companyId } });
  if (!asset) throw new Error("Immobilisation introuvable.");
  return prisma.fixedAsset.update({ where: { id: assetId }, data: { isActive } });
}
