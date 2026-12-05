import assert from "node:assert/strict";

import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from "../src/lib/jwt";
import { parseAllowedOrigins, resolveCorsOrigin } from "../src/lib/cors";
import {
  computeRangeBounds,
  formatRangeRef,
  hashFingerprint,
  reconcileOfflinePrice,
  validateSyncOpInput,
} from "../src/lib/sync-helpers";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

test("JWT: signature & vérification access/refresh + rejet altération, mauvais type et expiration", () => {
  const now = 1_700_000_000;
  const access = signAccessToken(
    { userId: "u1", companyId: "c1", deviceId: "d1", agencyId: "a1" },
    now,
  );
  const refresh = signRefreshToken({ userId: "u1", companyId: "c1", deviceId: "d1" }, now);

  const decodedAccess = verifyAccessToken(access, now + 60);
  assert.ok(decodedAccess);
  assert.equal(decodedAccess.sub, "u1");
  assert.equal(decodedAccess.cid, "c1");
  assert.equal(decodedAccess.did, "d1");
  assert.equal(decodedAccess.aid, "a1");

  const decodedRefresh = verifyRefreshToken(refresh, now + 60);
  assert.ok(decodedRefresh);
  assert.equal(decodedRefresh.did, "d1");

  // Mauvais type refusé
  assert.equal(verifyAccessToken(refresh, now + 60), null);
  assert.equal(verifyRefreshToken(access, now + 60), null);

  // Altération signature refusée
  const tampered = access.slice(0, -4) + "AAAA";
  assert.equal(verifyAccessToken(tampered, now + 60), null);

  // Expiration respectée
  assert.equal(verifyAccessToken(access, now + ACCESS_TTL_SECONDS + 1), null);
  assert.equal(verifyRefreshToken(refresh, now + REFRESH_TTL_SECONDS + 1), null);

  // hashToken déterministe SHA-256
  assert.equal(hashToken(refresh).length, 64);
  assert.equal(hashToken(refresh), hashToken(refresh));
});

test("CORS: autorise Electron, Tauri et les origines configurées, bloque * et origines inconnues", () => {
  const allowedProd = parseAllowedOrigins("app://azsellpro,tauri://localhost,https://erp.exemple.cg", "production");
  assert.equal(resolveCorsOrigin("app://azsellpro", allowedProd), "app://azsellpro");
  assert.equal(resolveCorsOrigin("tauri://localhost", allowedProd), "tauri://localhost");
  assert.equal(resolveCorsOrigin("https://erp.exemple.cg", allowedProd), "https://erp.exemple.cg");
  assert.equal(resolveCorsOrigin("*", allowedProd), null);
  assert.equal(resolveCorsOrigin("https://evil.attacker", allowedProd), null);
  assert.equal(resolveCorsOrigin(null, allowedProd), null);
});

test("Plages de numérotation anti-collision: bornes contiguës et formatage", () => {
  const r1 = computeRangeBounds(1, 100);
  assert.deepEqual(r1, { startNum: 1, endNum: 100, nextNum: 1 });
  const r2 = computeRangeBounds(r1.endNum + 1, 100);
  assert.deepEqual(r2, { startNum: 101, endNum: 200, nextNum: 101 });
  assert.equal(formatRangeRef("pos", 2026, r2.startNum), "POS-2026-00101");

  // Bornes bornées entre 10 et 500
  assert.equal(computeRangeBounds(1, 2).endNum, 10);
  assert.equal(computeRangeBounds(1, 9999).endNum, 500);
});

test("Sync validation & réconciliation prix serveur", () => {
  assert.equal(validateSyncOpInput(null).ok, false);
  assert.equal(validateSyncOpInput({ idempotencyKey: "k1", entity: "invalid", payload: {} }).ok, false);

  const ok = validateSyncOpInput({
    idempotencyKey: "pos-device1-001",
    entity: "pos_sale",
    payload: { lines: [{ itemId: "i1", quantity: 2 }] },
  });
  assert.equal(ok.ok, true);

  assert.deepEqual(reconcileOfflinePrice(5000, 5000), { authoritativePrice: 5000, mismatch: false });
  assert.deepEqual(reconcileOfflinePrice(5500, 5000), { authoritativePrice: 5500, mismatch: true });

  assert.equal(hashFingerprint("WIN-PC-001").length, 64);
});

console.log(`\nToutes les assertions sync-lot1 ont réussi (${passed} tests).`);
