import { test } from "node:test";
import assert from "node:assert/strict";
import { subscriptionState } from "../src/lib/subscription";

const sub = (expiresAt: string) => ({ plan: "Annuel", expiresAt, note: "" });

test("état d'un abonnement selon son échéance", () => {
  assert.equal(subscriptionState(null, "2026-12-07"), "none");
  assert.equal(subscriptionState(sub(""), "2026-12-07"), "ok");
  assert.equal(subscriptionState(sub("2026-12-06"), "2026-12-07"), "expired");
  assert.equal(subscriptionState(sub("2026-12-07"), "2026-12-07"), "soon");
  assert.equal(subscriptionState(sub("2026-12-22"), "2026-12-07"), "soon");
  assert.equal(subscriptionState(sub("2026-12-23"), "2026-12-07"), "ok");
});
