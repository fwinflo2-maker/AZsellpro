import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const demoCompanyId = "seed-company";
const demoSuperAdminEmail = "superadmin@azsellpro.ci";
const execute = process.argv.includes("--execute");

async function main() {
  const [users, superadmin] = await Promise.all([
    prisma.user.count({ where: { companyId: demoCompanyId } }),
    prisma.superAdmin.findUnique({ where: { email: demoSuperAdminEmail }, select: { id: true, email: true } }),
  ]);
  console.log(`Comptes métier de la société de démonstration (${demoCompanyId}) : ${users}`);
  console.log(`Superadmin de démonstration (${demoSuperAdminEmail}) : ${superadmin ? "présent" : "absent"}`);

  if (!execute) {
    console.log("Mode aperçu : aucune donnée supprimée. Sauvegardez la base puis relancez avec --execute et CONFIRM_DEMO_ACCOUNT_REMOVAL=seed-company.");
    return;
  }
  if (process.env.CONFIRM_DEMO_ACCOUNT_REMOVAL !== demoCompanyId) {
    throw new Error("Suppression refusée : définir CONFIRM_DEMO_ACCOUNT_REMOVAL=seed-company après sauvegarde et vérification de la base cible.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.deleteMany({ where: { companyId: demoCompanyId } });
    if (superadmin) await tx.superAdmin.delete({ where: { id: superadmin.id } });
  });
  console.log("Comptes de démonstration supprimés. Les données métier de la société de démonstration n'ont pas été supprimées.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
