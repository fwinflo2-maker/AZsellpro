import assert from "node:assert/strict";
import { detectExpense } from "../src/lib/expense-accounts";

const cases: [string, string | null][] = [
  ["carburant", "6053"], ["Achat Gasoil groupe", "6053"], ["Loyer boutique décembre", "622"], ["Facture d'électricité", "6052"],
  ["eau", "6051"], ["fournitures de bureau", "6055"], ["Taxi", "618"], ["Réparation climatiseur", "624"], ["crédit téléphonique MTN", "628"],
  ["avance sur salaire Paul", "421"], ["salaire Marie", "661"], ["Assurance véhicule", "625"], ["xyz", null], ["bureau", null],
];
for (const [reason, code] of cases) assert.equal(detectExpense(reason).account?.code ?? null, code, reason);
assert.ok(detectExpense("versement en banque").elsewhere);
console.log(`✓ ${cases.length + 1} motifs reconnus`);

import { detectReceipt } from "../src/lib/expense-accounts";
for (const [reason, code] of [["apport du gérant", "462"], ["prestation installation", "706"], ["recette diverse", "758"], ["remboursement avance Paul", "421"]]) {
  assert.equal(detectReceipt(reason).account?.code ?? null, code, reason);
}
assert.ok(detectReceipt("retrait banque").elsewhere);
assert.ok(detectReceipt("vente comptoir").elsewhere);
console.log("✓ encaissements reconnus");
