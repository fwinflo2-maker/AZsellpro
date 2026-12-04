// Tests Prompt A — droits fins et droits spéciaux.
// Exécution : npx tsx tests/permissions.test.ts
// Couvre les cas exigés par le cahier des charges :
//   - un responsable des achats (plafond 2 000 000 FCFA) ne peut pas approuver 3 000 000 ;
//   - l'auditeur ne peut rien modifier ;
//   - un agent de recouvrement n'accède qu'aux tiers et aux relances.

import {
  can,
  hasSpecialRight,
  resolvePermissions,
  resolveSpecialRights,
  specialRightLimit,
  withinApprovalLimit,
  withinDiscountLimit,
} from "@/lib/permissions";
import { isSpecialRightCode, SPECIAL_RIGHT_CODES } from "@/lib/profiles";
import type { PermModule } from "@/lib/profiles";

let failures = 0;
function check(name: string, cond: boolean) {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}`); }
}

// ─── Scénarios des profils seedés ───────────────────────────────────────────

const VIEW_ONLY_ACTIONS = ["view", "export", "print"];

// Profil « Responsable des achats » : purchases RWVV + APPROUVER_JUSQU_A ≤ 2M.
const respAchatsPerms = resolvePermissions(
  [
    { module: "purchases", action: "view" }, { module: "purchases", action: "create" },
    { module: "purchases", action: "edit" }, { module: "purchases", action: "export" },
    { module: "purchases", action: "print" }, { module: "purchases", action: "validate" },
    { module: "stock", action: "view" }, { module: "stock", action: "create" },
    { module: "stock", action: "edit" }, { module: "stock", action: "export" },
    { module: "stock", action: "print" },
    { module: "tiers", action: "view" }, { module: "tiers", action: "export" },
  ].map((g) => g),
);
const respAchatsRights = resolveSpecialRights([
  { code: "APPROVER_JUSQU_A", numericLimit: 2_000_000 },
  { code: "VOIR_PRIX_ACHAT" },
]);

// Profil « Auditeur » : tous les modules en lecture seule.
const auditeurPerms = resolvePermissions(
  ["sales", "purchases", "stock", "cash", "bank", "accounting", "pos", "tax", "reports", "administration", "tiers", "immobilisations"]
    .flatMap((m) => VIEW_ONLY_ACTIONS.map((a) => ({ module: m, action: a }))),
);

// Profil « Agent de recouvrement » : tiers uniquement.
const recouvrementPerms = resolvePermissions([
  { module: "tiers", action: "view" }, { module: "tiers", action: "create" },
  { module: "tiers", action: "edit" }, { module: "tiers", action: "export" },
  { module: "tiers", action: "print" },
]);

// Profil « Commercial » : remise plafonnée à 5 %.
const commercialRights = resolveSpecialRights([{ code: "REMISE_MAX", numericLimit: 5 }]);

console.log("Prompt A — droits spéciaux et profils");

// ─── Codes de droits spéciaux ───────────────────────────────────────────────

check("les 8 codes de droits spéciaux sont reconnus", SPECIAL_RIGHT_CODES.every((c) => isSpecialRightCode(c)));
check("un code inconnu est rejeté", !isSpecialRightCode("DROIT_INCONNU"));

// ── Plafond d'approbation : 3 000 000 > 2 000 000 ───────────────────────────

check("approbation 1 500 000 FCFA autorisée (≤ 2M)", withinApprovalLimit(respAchatsRights, 1_500_000));
check("approbation 2 000 000 FCFA autorisée (= limite)", withinApprovalLimit(respAchatsRights, 2_000_000));
check("approbation 3 000 000 FCFA REFUSÉE (> 2M)", !withinApprovalLimit(respAchatsRights, 3_000_000));
check("hasSpecial APPROUVER_JUSQU_A", hasSpecialRight(respAchatsRights, "APPROVER_JUSQU_A"));
check("limite lue = 2 000 000", specialRightLimit(respAchatsRights, "APPROVER_JUSQU_A") === 2_000_000);
check("VOIR_PRIX_ACHAT accordé au responsable achats", hasSpecialRight(respAchatsRights, "VOIR_PRIX_ACHAT"));

// Sans droit APPROUVER_JUSQU_A → comportement historique (pas de plafond spécial).
check("sans droit spécial, tout montant passe", withinApprovalLimit(new Map(), 99_000_000));
// Droit accordé sans limite → tout montant passe.
check("droit sans limite = illimité", withinApprovalLimit(resolveSpecialRights([{ code: "APPROVER_JUSQU_A" }]), 99_000_000));

// Surcharge utilisateur : granted=false retire le plafond.
const revoked = resolveSpecialRights(
  [{ code: "APPROVER_JUSQU_A", numericLimit: 2_000_000 }],
  [{ code: "APPROVER_JUSQU_A", granted: false }],
);
check("surcharge granted=false retire le droit", !hasSpecialRight(revoked, "APPROVER_JUSQU_A"));

// Surcharge agence : limite resserrée sur une agence.
const tightened = resolveSpecialRights(
  [{ code: "APPROVER_JUSQU_A", numericLimit: 2_000_000 }],
  [],
  [{ code: "APPROVER_JUSQU_A", numericLimit: 500_000, granted: true }],
);
check("surcharge agence remplace la limite (500k)", !withinApprovalLimit(tightened, 600_000));

// ── Plafond de remise ───────────────────────────────────────────────────────

check("remise 5 % autorisée (= plafond)", withinDiscountLimit(commercialRights, 5));
check("remise 4,9 % autorisée", withinDiscountLimit(commercialRights, 4.9));
check("remise 12 % REFUSÉE (> 5%)", !withinDiscountLimit(commercialRights, 12));
check("sans droit REMISE_MAX → pas de plafond", withinDiscountLimit(new Map(), 50));

// ── Auditeur : lecture seule partout ────────────────────────────────────────

const MODULES: PermModule[] = ["sales", "purchases", "stock", "cash", "bank", "accounting", "pos", "tax", "reports", "administration", "tiers", "immobilisations"];
const WRITE_ACTIONS = ["create", "edit", "delete", "validate", "reject", "cancel", "close", "reopen"] as const;
let auditorWrites = 0;
for (const m of MODULES) {
  check(`auditeur peut voir ${m}`, can(auditeurPerms, m, "view"));
  check(`auditeur peut exporter ${m}`, can(auditeurPerms, m, "export"));
  for (const a of WRITE_ACTIONS) {
    if (can(auditeurPerms, m, a as never)) auditorWrites++;
  }
}
check("l'auditeur ne peut RIEN modifier (0 droit d'écriture)", auditorWrites === 0);
check("l'auditeur n'a aucun droit spécial", resolveSpecialRights([]).size === 0);

// ── Agent de recouvrement : tiers uniquement ────────────────────────────────

check("recouvrement : view tiers OK", can(recouvrementPerms, "tiers", "view"));
check("recouvrement : create tiers OK", can(recouvrementPerms, "tiers", "create"));
check("recouvrement : edit tiers OK", can(recouvrementPerms, "tiers", "edit"));
for (const m of MODULES.filter((x) => x !== "tiers")) {
  check(`recouvrement : aucun accès ${m}`, !can(recouvrementPerms, m, "view"));
}
check("recouvrement ne peut pas supprimer de tiers", !can(recouvrementPerms, "tiers", "delete"));

// ─── Responsable achats : peut valider les achats, pas la compta ────────────

check("resp. achats : validate purchases OK", can(respAchatsPerms, "purchases", "validate"));
check("resp. achats : pas de comptabilité", !can(respAchatsPerms, "accounting", "view"));
check("resp. achats : pas d'administration", !can(respAchatsPerms, "administration", "view"));

console.log(failures === 0 ? "\nTous les tests Prompt A passent ✔" : `\n${failures} test(s) en échec ✘`);
process.exit(failures === 0 ? 0 : 1);
