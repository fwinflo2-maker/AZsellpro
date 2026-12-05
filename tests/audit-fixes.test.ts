import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { checkRateLimit, peekRateLimit, resetRateLimit } from "../src/lib/rate-limit";
import { nextLettrageCode, matchAutoLettrageGroups } from "../src/lib/compta-lettrage";
import { resolveBackupPath, assertBackupCompanyMatch } from "../src/lib/backup-guard";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

// 1. Rate limiter (SEC-05)
test("rate-limit: autorise puis bloque après max, et réinitialise sur reset", () => {
  const key = `test-login-${Date.now()}`;
  const max = 3;
  const windowMs = 60_000;

  assert.equal(peekRateLimit(key, max, windowMs).allowed, true);
  assert.equal(checkRateLimit(key, max, windowMs).remaining, 2);
  assert.equal(checkRateLimit(key, max, windowMs).remaining, 1);
  const third = checkRateLimit(key, max, windowMs);
  assert.equal(third.allowed, true);
  assert.equal(third.remaining, 0);

  const fourth = checkRateLimit(key, max, windowMs);
  assert.equal(fourth.allowed, false);
  assert.ok(fourth.retryAfterSeconds >= 1);
  assert.equal(peekRateLimit(key, max, windowMs).allowed, false);

  resetRateLimit(key);
  assert.equal(peekRateLimit(key, max, windowMs).allowed, true);
});

// 2. Lettrage comptable (AN-08)
test("lettrage: génération séquentielle AA..ZZ..AAA", () => {
  assert.equal(nextLettrageCode([]), "AA");
  assert.equal(nextLettrageCode(["AA", "AB"]), "AC");
  assert.equal(nextLettrageCode(["AA", "AC"]), "AB");
  const allAZ = Array.from({ length: 26 }, (_, i) => "A" + String.fromCharCode(65 + i));
  assert.equal(nextLettrageCode(allAZ), "BA");
});

test("lettrage: regroupement automatique par référence (EXT- incluse) et montant exact", () => {
  const groups = matchAutoLettrageGroups([
    { id: "l1", reference: "FA-001", debit: 100_000, credit: 0 },
    { id: "l2", reference: "EXT-FA-001", debit: 0, credit: 100_000 },
    { id: "l3", reference: "FA-002", debit: 45_000, credit: 0 },
    { id: "l4", reference: "REG-99", debit: 0, credit: 45_000 },
    { id: "l5", reference: "FA-003", debit: 80_000, credit: 0 },
    { id: "l6", reference: "PART-1", debit: 0, credit: 30_000 },
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0], ["l1", "l2"]);
  assert.deepEqual(groups[1], ["l3", "l4"]);
});

// 3. Garde-fou path traversal & cross-tenant sur sauvegardes (SEC-01)
test("backup-guard: bloque les chemins sortant de backups/ et les sociétés tierces", () => {
  const root = "/tmp/az-test";
  const backupDir = path.join(root, "backups");
  const ok = resolveBackupPath(backupDir, "backups/azsellpro-abc.json", root);
  assert.equal(ok, path.resolve(backupDir, "azsellpro-abc.json"));

  assert.throws(() => resolveBackupPath(backupDir, "../etc/passwd", root));
  assert.throws(() => resolveBackupPath(backupDir, "../../secret.json", root));
  assert.throws(() => resolveBackupPath(backupDir, "/etc/passwd", root));

  assert.doesNotThrow(() => assertBackupCompanyMatch("comp-1", "comp-1"));
  assert.throws(() => assertBackupCompanyMatch("comp-2", "comp-1"));
});

// 4. Vérifications statiques anti-régression multi-tenant (SEC-01..SEC-04)
test("multi-tenant: backups.ts sans findMany({}) non filtré et sans fuite de secrets", () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), "src/lib/backups.ts"), "utf8");
  assert.equal(/\.findMany\(\s*\{\s*\}\s*\)/.test(src), false, "backups.ts ne doit contenir aucun findMany({})");
  assert.equal(src.includes("dumpCompanyTables"), true);
  assert.equal(src.includes("passwordHash: false"), false);
  // Vérifie que la requête user utilise explicitement select sans passwordHash/totpSecret
  const userSelectIdx = src.indexOf("prisma.user.findMany");
  assert.ok(userSelectIdx >= 0);
  const snippet = src.slice(userSelectIdx, userSelectIdx + 400);
  assert.equal(snippet.includes("select:"), true);
  assert.equal(snippet.includes("passwordHash"), false);
  assert.equal(snippet.includes("totpSecret"), false);
});

test("multi-tenant: tiers.ts et parametrage/actions.ts vérifient companyId avant update", () => {
  const tiersSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/tiers.ts"), "utf8");
  assert.ok(tiersSrc.includes("where: { id, companyId: ctx.companyId }"));
  assert.ok(tiersSrc.includes("Client introuvable."));
  assert.ok(tiersSrc.includes("Fournisseur introuvable."));

  const paramSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/(app)/administration/parametrage/actions.ts"),
    "utf8",
  );
  const checks = paramSrc.match(/companyId:\s*ctx\.companyId!/g) ?? [];
  assert.ok(checks.length >= 6, `Attendu >= 6 contrôles companyId dans parametrage/actions.ts, trouvé ${checks.length}`);

  const stocksSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/(app)/stocks/actions.ts"), "utf8");
  assert.ok(stocksSrc.includes("where: { id: { in: itemIds }, companyId: ctx.companyId! }"));
});

test(".env.example existe et ne contient aucun vrai secret", () => {
  const envExample = fs.readFileSync(path.resolve(process.cwd(), ".env.example"), "utf8");
  assert.ok(envExample.includes("DATABASE_URL="));
  assert.ok(envExample.includes("127.0.0.1:3306"));
  assert.ok(envExample.includes("SESSION_SECRET="));
  assert.equal(/srv\d+\.hstgr\.io/i.test(envExample), false);
});

console.log(`\nToutes les assertions audit-fixes ont réussi (${passed} tests).`);
