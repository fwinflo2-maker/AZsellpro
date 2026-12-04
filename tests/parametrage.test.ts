// Tests Prompt E — paramétrage entreprise.
// Exécution : npx tsx tests/parametrage.test.ts  (après npm run db:seed)
// Couvre : numérotation sans trou ni doublon en usage simultané,
// remise à zéro annuelle, exercice clôturé refusant les écritures.

import { prisma } from "@/lib/prisma";
import { nextReference } from "@/lib/refs";
import { postJournalEntry } from "@/lib/accounting";

let failures = 0;
function check(name: string, cond: boolean) {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}`); }
}

async function main() {
  console.log("Prompt E — paramétrage entreprise");

  const company = await prisma.company.findFirst({ select: { id: true } });
  if (!company) throw new Error("Seed requis (npm run db:seed).");
  const companyId = company.id;

  // ─── 1. Numérotation concurrente : sans trou ni doublon ────────────────
  const docType = `TST${Date.now() % 100000}`;
  const CONCURRENCY = 8;
  const refs = await Promise.all(
    Array.from({ length: CONCURRENCY }, () =>
      prisma.$transaction((tx) => nextReference(tx, companyId, docType, null)),
    ),
  );
  const unique = new Set(refs);
  check(`${CONCURRENCY} références concurrentes distinctes`, unique.size === CONCURRENCY);
  const numbers = refs.map((r) => Number(r.split("-").pop())).sort((a, b) => a - b);
  check("numéros consécutifs (1..N)", numbers.every((n, i) => n === i + 1));

  // ─── 2. Remise à zéro annuelle ─────────────────────────────────────────
  const year = new Date().getFullYear();
  const seq = await prisma.documentSequence.findUnique({
    where: { companyId_docType_agencyId: { companyId, docType, agencyId: "" } },
  });
  await prisma.documentSequence.update({
    where: { id: seq!.id },
    data: { nextNumber: 42, lastResetYear: year - 1 },
  });
  const resetRef = await prisma.$transaction((tx) => nextReference(tx, companyId, docType, null));
  check(`remise à zéro annuelle → ${docType}-${year}-00001`, resetRef === `${docType}-${year}-00001`);

  // ─── 3. Exercice clôturé refuse les écritures ──────────────────────────
  const journal = await prisma.journal.findFirst({ where: { companyId, code: "OD", isActive: true } })
    ?? await prisma.journal.findFirst({ where: { companyId, isActive: true } });
  check("un journal actif existe", journal !== null);
  const acc411 = await prisma.account.findFirst({ where: { companyId, code: "411" } });
  const acc701 = await prisma.account.findFirst({ where: { companyId, code: "701" } });
  check("comptes OHADA 411/701 présents", acc411 !== null && acc701 !== null);

  const closedStart = new Date(`${year - 1}-06-01`);
  const closedEnd = new Date(`${year - 1}-06-30`);
  const closedYear = await prisma.fiscalYear.create({
    data: { companyId, label: `TEST-CLOSED-${year - 1}`, startDate: closedStart, endDate: closedEnd, status: "CLOSED" },
  });
  try {
    let threw = false;
    try {
      await prisma.$transaction((tx) =>
        postJournalEntry(tx, {
          companyId, journalCode: journal!.code, entryDate: new Date(`${year - 1}-06-15`),
          label: "TEST écriture exercice clôturé",
          lines: [
            { accountCode: "411", debit: 1000 },
            { accountCode: "701", credit: 1000 },
          ],
        }),
      );
    } catch {
      threw = true;
    }
    check("écriture refusée sur exercice clôturé", threw);
  } finally {
    await prisma.journalEntry.deleteMany({ where: { companyId, label: "TEST écriture exercice clôturé" } });
    await prisma.fiscalYear.delete({ where: { id: closedYear.id } });
  }

  // ─── 4. Paramètres : setSetting versionne + audite ─────────────────────
  const { getSetting, setSetting } = await import("@/lib/settings");
  const before = await getSetting(companyId, "test.param");
  await setSetting({ companyId, dbUser: null }, "test.param", "v1");
  await setSetting({ companyId, dbUser: null }, "test.param", "v2");
  const after = await getSetting(companyId, "test.param");
  check("paramètre persisté", after?.value === "v2");
  check("paramètre versionné", (after?.version ?? 0) === (before ? before.version + 2 : 2));
  const audit = await prisma.auditLog.findFirst({
    where: { companyId, entity: "company_setting", detail: { contains: "test.param" } },
    orderBy: { createdAt: "desc" },
  });
  check("modification du paramètre auditée", audit !== null);

  // Nettoyage
  await prisma.companySetting.deleteMany({ where: { companyId, key: "test.param" } });
  await prisma.documentSequence.delete({ where: { companyId_docType_agencyId: { companyId, docType, agencyId: "" } } });

  if (failures > 0) {
    console.error(`\n${failures} test(s) en échec.`);
    process.exit(1);
  }
  console.log("\nTous les tests Prompt E passent.");
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
