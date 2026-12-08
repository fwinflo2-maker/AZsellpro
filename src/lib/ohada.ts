// Plan comptable OHADA (révisé) — nomenclature standard importable.
// Format : [code, libellé, classe]. L'import est idempotent (upsert par code).

import { OHADA_STANDARD, LEGACY_PLAN_LABELS } from "@/lib/ohada-plan";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

export interface OhadaImportResult {
  created: number;
  skipped: number;
  /** Comptes dont l'ancien libellé erroné a été remplacé par le libellé SYSCOHADA révisé. */
  relabeled: number;
  /** Comptes mouvementés portant un ancien libellé erroné : reclassement manuel requis. */
  warnings: string[];
  errors: string[];
}

/**
 * Importe la nomenclature OHADA standard : crée les comptes absents et
 * rattache les subdivisions au compte parent le plus proche existant.
 * Idempotent — les comptes existants ne sont jamais écrasés.
 */
export async function importOhadaStandard(
  ctx: { companyId: string; dbUser?: { id: string } | null },
): Promise<OhadaImportResult> {
  const result: OhadaImportResult = { created: 0, skipped: 0, relabeled: 0, warnings: [], errors: [] };

  const existing = await prisma.account.findMany({
    where: { companyId: ctx.companyId },
    select: { id: true, code: true, label: true },
  });
  const codes = new Set(existing.map((a) => a.code));
  const idByCode = new Map(existing.map((a) => [a.code, a.id]));

  // Tri par longueur de code pour que les parents soient créés avant les enfants.
  const sorted = [...OHADA_STANDARD].sort((a, b) => a[0].length - b[0].length || a[0].localeCompare(b[0]));

  for (const [code, label, cls] of sorted) {
    if (codes.has(code)) {
      result.skipped++;
      // Correction des libellés erronés des versions précédentes du plan
      // intégré — uniquement si le libellé n'a pas été personnalisé.
      const current = existing.find((a) => a.code === code);
      if (current && LEGACY_PLAN_LABELS[code] === current.label && current.label !== label) {
        const used = await prisma.journalEntryLine.count({ where: { accountId: current.id } });
        if (used > 0) {
          result.warnings.push(`${code} « ${current.label} » est mouvementé : libellé SYSCOHADA révisé = « ${label} ». Vérifiez et reclassez les écritures si nécessaire.`);
        } else {
          await prisma.account.update({ where: { id: current.id }, data: { label, class: cls } });
          result.relabeled++;
        }
      }
      continue;
    }
    // Parent = plus long préfixe existant (ou créé dans cette passe).
    let parentCode: string | null = null;
    for (let len = code.length - 1; len >= 2; len--) {
      const prefix = code.slice(0, len);
      if (codes.has(prefix)) { parentCode = prefix; break; }
    }
    try {
      const account = await prisma.account.create({
        data: {
          companyId: ctx.companyId,
          code, label, class: cls,
          parentId: parentCode ? idByCode.get(parentCode) ?? null : null,
        },
      });
      codes.add(code);
      idByCode.set(code, account.id);
      result.created++;
    } catch (e) {
      result.errors.push(`${code} : ${e instanceof Error ? e.message : "erreur"}`);
    }
  }

  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.dbUser?.id ?? null,
    action: "import",
    entity: "account",
    detail: `Import plan comptable SYSCOHADA révisé : ${result.created} créés, ${result.skipped} existants, ${result.relabeled} libellé(s) corrigé(s), ${result.warnings.length} avertissement(s), ${result.errors.length} erreur(s)`,
  });
  return result;
}

/** Compte par défaut pour une clé de paramétrage (ex. "sales.revenue" → "701"). */
export async function resolveAccountCode(companyId: string, settingKey: string, fallback: string): Promise<string> {
  const { getSetting } = await import("@/lib/settings");
  const s = await getSetting(companyId, `account.${settingKey}`);
  if (s && typeof s.value === "string" && s.value.trim()) return s.value.trim();
  return fallback;
}
