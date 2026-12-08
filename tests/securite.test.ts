// Tests Prompt D — sécurité avancée.
// Exécution : npx tsx tests/securite.test.ts  (après npm run db:seed)
// Couvre : TOTP (2FA obligatoire), sessions révocables, restrictions de
// connexion, politique de mots de passe, codes de secours, chaîne d'audit.

import { prisma } from "@/lib/prisma";
import {
  generateTotpSecret, totpCode, verifyTotp, generateBackupCodes, hashBackupCode,
} from "@/lib/totp";
import {
  validatePassword, passwordExpired, checkLoginRestrictions,
  createUserSession, validateUserSession, revokeUserSession, revokeAllUserSessions,
  notifySecurity,
} from "@/lib/security";
import { logAudit } from "@/lib/audit";
import { verifyAuditChain } from "@/lib/security";

let failures = 0;
function check(name: string, cond: boolean) {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}`); }
}

async function main() {
  console.log("Prompt D — sécurité avancée");

  const company = await prisma.company.findFirst({ select: { id: true } });
  const adminUser = await prisma.user.findFirst({ where: { email: "admin@azsellpro.ci" } });
  const comptaUser = await prisma.user.findFirst({ where: { email: "comptable@azsellpro.ci" } });
  if (!company || !adminUser) throw new Error("Seed requis (npm run db:seed).");
  const companyId = company.id;

  // ─── 1. TOTP : secret, code valide, code invalide, codes de secours ─────
  const secret = generateTotpSecret();
  const code = totpCode(secret);
  check("TOTP : code généré accepté", verifyTotp(secret, code));
  const wrongCode = code === "000000" ? "111111" : "000000";
  check("TOTP : mauvais code refusé", !verifyTotp(secret, wrongCode));
  check("TOTP : code tronqué refusé", !verifyTotp(secret, code.slice(0, 5)));

  const backups = generateBackupCodes(8);
  check("Codes de secours : 8 générés, uniques", backups.length === 8 && new Set(backups).size === 8);
  check("Code de secours hashé vérifiable", hashBackupCode(backups[0]).length === 64);

  // Profils privilégiés imposent le 2FA (seed)
  const adminRole = await prisma.role.findUnique({ where: { id: "seed-role-admin" }, select: { requiresTwoFactor: true } });
  const dgRole = await prisma.user.findFirst({ where: { email: "dg@azsellpro.ci" }, include: { role: { select: { requiresTwoFactor: true } } } });
  check("Rôle Administrateur : 2FA obligatoire", adminRole?.requiresTwoFactor === true);
  check("Rôle Directeur général : 2FA facultative", dgRole?.role.requiresTwoFactor === false);

  // Un compte sans TOTP activé ne passe pas : verifyTotp sur un secret vide échoue
  check("Sans secret TOTP : aucun code accepté", !verifyTotp("", "123456"));

  // ─── 2. Sessions : création, validation, révocation immédiate ───────────
  const s1 = await createUserSession(adminUser.id, { ip: "127.0.0.1", userAgent: "test" });
  const s2 = await createUserSession(adminUser.id, { ip: "127.0.0.1", userAgent: "test2" });
  const v1 = await validateUserSession(s1.id, companyId);
  check("Session valide acceptée", v1.ok === true);

  await revokeUserSession(s1.id, adminUser.id);
  const v1b = await validateUserSession(s1.id, companyId);
  check("Session révoquée refusée immédiatement", !v1b.ok && v1b.reason === "revoked");

  const v2 = await validateUserSession(s2.id, companyId);
  check("Autre session du même utilisateur encore valide", v2.ok === true);

  await revokeAllUserSessions(adminUser.id);
  const v2b = await validateUserSession(s2.id, companyId);
  check("Révocation globale : toutes les sessions refusées", !v2b.ok);

  // Session d'un autre utilisateur ne peut pas être révoquée par userId erroné
  const otherUserId = comptaUser?.id ?? adminUser.id;
  const s3 = await createUserSession(otherUserId, { ip: "127.0.0.1" });
  await revokeUserSession(s3.id, adminUser.id); // userId différent → updateMany ne touche rien
  const v3 = await validateUserSession(s3.id, companyId);
  check("Révocation ciblée : userId erroné n'agit pas", v3.ok === true);
  await revokeAllUserSessions(otherUserId);

  // ─── 3. Restrictions de connexion : horaires + IP ───────────────────────
  const restricted = { allowedHoursStart: "08:00", allowedHoursEnd: "18:00", allowedIps: ["10.0.0.1", "192.168.*"] };
  check("Plage horaire respectée", checkLoginRestrictions(restricted, "10.0.0.1", new Date("2026-01-15T10:00:00")) === null);
  check("Hors horaires refusé", checkLoginRestrictions(restricted, "10.0.0.1", new Date("2026-01-15T23:00:00")) !== null);
  check("IP autorisée exacte", checkLoginRestrictions(restricted, "10.0.0.1", new Date("2026-01-15T10:00:00")) === null);
  check("IP wildcard acceptée", checkLoginRestrictions(restricted, "192.168.1.50", new Date("2026-01-15T10:00:00")) === null);
  check("IP refusée", checkLoginRestrictions(restricted, "8.8.8.8", new Date("2026-01-15T10:00:00")) !== null);
  check("Plage nocturne gérée", checkLoginRestrictions({ allowedHoursStart: "22:00", allowedHoursEnd: "06:00", allowedIps: [] }, "1.1.1.1", new Date("2026-01-15T02:00:00")) === null);
  check("Pas de restriction = autorisé", checkLoginRestrictions({ allowedHoursStart: null, allowedHoursEnd: null, allowedIps: [] }, "9.9.9.9") === null);

  // ─── 4. Politique de mots de passe ──────────────────────────────────────
  const policy = {
    minLength: 10, requireUpper: true, requireLower: true,
    requireDigit: true, requireSpecial: false, maxAgeDays: 90, historyCount: 3,
  };
  check("MDP faible refusé", validatePassword("abc", policy) !== null);
  check("MDP sans majuscule refusé", validatePassword("abcdefghij", policy) !== null);
  check("MDP conforme accepté", validatePassword("Abcdefgh1j", policy) === null);
  check("Expiration : null = expiré si maxAge", passwordExpired(null, 90) === true);
  check("Expiration : récent = OK", passwordExpired(new Date(), 90) === false);
  check("Expiration : maxAge=0 désactive", passwordExpired(null, 0) === false);

  // ─── 5. Chaîne d'audit : intégrité + détection d'altération ─────────────
  const before = await verifyAuditChain(companyId);
  check("Chaîne d'audit intègre avant test", before.ok === true);

  // Écritures chaînées
  await logAudit({ companyId, userId: adminUser.id, action: "create", entity: "TestSecu", entityId: "t1", detail: "test chain 1" });
  await logAudit({ companyId, userId: adminUser.id, action: "update", entity: "TestSecu", entityId: "t1", detail: "test chain 2" });
  const mid = await verifyAuditChain(companyId);
  check("Chaîne intègre après écritures", mid.ok === true && mid.checked >= 2);

  // Altération simulée : modification directe en base (hors application)
  const victim = await prisma.auditLog.findFirst({
    where: { companyId, hash: { not: null }, detail: "test chain 1" },
    orderBy: { createdAt: "desc" }, select: { id: true },
  });
  if (victim) {
    await prisma.auditLog.update({ where: { id: victim.id }, data: { detail: "ALTÉRÉ" } });
    const broken = await verifyAuditChain(companyId);
    check("Altération du journal détectée", broken.ok === false);
    // Restauration pour ne pas polluer les autres tests
    await prisma.auditLog.update({ where: { id: victim.id }, data: { detail: "test chain 1" } });
    const fixed = await verifyAuditChain(companyId);
    check("Chaîne restaurée après correction", fixed.ok === true);
  } else {
    check("Altération du journal détectée", false);
  }

  // Entrée legacy sans hash ne casse pas la vérification
  await prisma.auditLog.create({
    data: { companyId, userId: adminUser.id, action: "legacy", entity: "TestSecu", detail: "sans hash" },
  });
  await logAudit({ companyId, userId: adminUser.id, action: "update", entity: "TestSecu", detail: "après legacy" });
  const afterLegacy = await verifyAuditChain(companyId);
  check("Entrée legacy sans hash tolérée", afterLegacy.ok === true);

  // ─── 6. Alertes sécurité : notification admins ──────────────────────────
  await notifySecurity(companyId, "failed_logins", "Échecs de connexion répétés", "5 échecs sur admin@azsellpro.ci");
  const notif = await prisma.notification.findFirst({
    where: { companyId, type: "security", title: "Échecs de connexion répétés" },
    orderBy: { createdAt: "desc" }, select: { id: true },
  });
  check("Alerte sécurité notifie les admins", !!notif);

  console.log(failures === 0 ? "\nTous les tests Prompt D passent." : `\n${failures} test(s) en échec.`);
  await prisma.$disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
