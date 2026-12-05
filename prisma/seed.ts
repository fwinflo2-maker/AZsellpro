// Initialisation sécurisée du compte plateforme Superadmin.
// Aucun tenant, utilisateur métier ni donnée de démonstration n'est créé par ce seed.
// Variables requises : AZP_SUPERADMIN_NAME, AZP_SUPERADMIN_EMAIL, AZP_SUPERADMIN_PASSWORD.
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const name = process.env.AZP_SUPERADMIN_NAME?.trim();
  const email = process.env.AZP_SUPERADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.AZP_SUPERADMIN_PASSWORD;

  if (!name || !email || !password) {
    throw new Error("Définir AZP_SUPERADMIN_NAME, AZP_SUPERADMIN_EMAIL et AZP_SUPERADMIN_PASSWORD pour initialiser le Superadmin.");
  }
  if (password.length < 16) {
    throw new Error("Le mot de passe Superadmin doit contenir au moins 16 caractères.");
  }

  const existing = await prisma.superAdmin.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    console.log(`Le Superadmin ${email} existe déjà ; aucun changement de mot de passe effectué.`);
    return;
  }

  await prisma.superAdmin.create({
    data: { name, email, passwordHash: await bcrypt.hash(password, 12), isActive: true },
  });
  console.log(`Compte Superadmin initialisé : ${email}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
