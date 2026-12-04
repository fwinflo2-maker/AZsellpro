import { prisma } from "../src/lib/prisma";
async function main() {
  const company = await prisma.company.findFirst({ where: { isActive: true } });
  if (!company) throw new Error("no company");
  const exists = await prisma.account.findFirst({ where: { companyId: company.id, code: "631" } });
  if (!exists) await prisma.account.create({ data: { companyId: company.id, code: "631", label: "Frais bancaires", class: 6 } });
  console.log("OK");
}
main().finally(() => prisma.$disconnect());
