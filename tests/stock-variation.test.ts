import { test } from "node:test";
import assert from "node:assert/strict";
import { stockTargets, type ValuedMovement } from "../src/lib/stock-variation";

const move = (direction: string, quantity: number, reason: string, extra: Partial<ValuedMovement> = {}): ValuedMovement => ({
  agencyId: "a", createdAt: new Date("2026-12-07T10:00:00Z"), direction, quantity, unitCost: 100, reason, reference: null, ...extra,
});

test("valeur nette par agence et par jour", () => {
  const t = stockTargets([move("IN", 10, "purchase"), move("OUT", 4, "sale"), move("IN", 1, "credit_note"), move("OUT", 2, "adjustment")]);
  assert.deepEqual([...t], [["a|2026-12-07|variation", 500]]);
});

test("stock de départ à part, transferts ignorés, jour au fuseau local", () => {
  const t = stockTargets([
    move("IN", 5, "initial"),
    move("IN", 2, "adjustment", { reference: "OUVERTURE-stock.csv" }),
    move("OUT", 3, "transfer"),
    move("OUT", 1, "sale", { createdAt: new Date("2026-12-07T23:30:00Z") }),
  ]);
  assert.equal(t.get("a|2026-12-07|ouverture"), 700);
  assert.equal(t.get("a|2026-12-08|variation"), -100);
  assert.equal(t.size, 2);
});
