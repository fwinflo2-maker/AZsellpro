// Tests de compréhension d'Azi (assistant à règles) — aucune base de données requise.
// Exécution : npx tsx tests/azi.test.ts
// Chaque phrase doit retomber sur la bonne fiche d'aide. Ajouter ici toute question
// mal comprise relevée dans « Administration → Questions d'Azi ».

import { bestFaqId } from "@/lib/assistant";

const CASES: [string, string | string[] | null][] = [
  // Ventes
  ["comment créer une facture", "facture"],
  ["je veux faire une facture", "facture"],
  ["comment établir une fact", "facture"],
  ["comment faire un devis", "devis"],
  ["comment faire un proforma", "devis"],
  ["créer une commande client", "commande-client"],
  ["comment faire un avoir", "avoir"],
  ["annuler une facture avec un avoir", "avoir"],
  ["enregistrer le règlement d'un client", "reglement-client"],
  ["client a payé par chèque", "reglement-client"],
  ["comment créer un nouveau client", "client"],
  ["ajouter un client", "client"],
  ["portail client", "portail"],
  ["imprimer une facture", "imprimer-document"],
  ["comment imprimer un document", "imprimer-document"],
  // Caisse
  ["comment ouvrir la caisse", "ouvrir-caisse"],
  ["ouvrir ma caisse le matin", "ouvrir-caisse"],
  ["comment clôturer la caisse", "cloturer-caisse"],
  ["fermer la caisse en fin de journée", "cloturer-caisse"],
  ["écart de caisse", "ecart-caisse"],
  ["il manque de l'argent dans la caisse", "ecart-caisse"],
  ["sortie d'espèces de la caisse", "decaissement"],
  ["encaisser des espèces", "encaissement-especes"],
  ["point de vente", "pos"],
  // Stock
  ["comment créer un article", "article"],
  ["ajouter un produit", "article"],
  ["modifier le prix d'un article", "prix"],
  ["changer le prix de vente", "prix"],
  ["faire un inventaire", "inventaire"],
  ["comment compter le stock", "inventaire"],
  ["transférer du stock vers une autre agence", "transfert"],
  ["transfert entre agences", "transfert"],
  ["imprimer la liste des prix", "liste-prix"],
  ["gérer les catégories d'articles", "categorie"],
  ["créer une famille d'articles", "categorie"],
  ["rechercher un article", "recherche"],
  // Achats / fournisseurs
  ["créer un fournisseur", "fournisseur"],
  ["ajouter un fournisseur", "fournisseur"],
  // Banque
  ["encaissement banque", "encaissement-banque"],
  ["enregistrer un versement en banque", "encaissement-banque"],
  ["paiement par banque", "paiement-banque"],
  ["rapprochement bancaire", "rapprochement"],
  // Comptabilité
  ["saisir une écriture comptable", ["saisie-ecritures", "ecriture"]],
  ["saisie manuelle d'écriture", "saisie-ecritures"],
  ["déclaration de tva", "declaration-tva"],
  ["comment déclarer la tva", "declaration-tva"],
  ["dsf", "dsf"],
  ["états financiers de fin d'année", "bilan"],
  ["immobilisations", "immobilisations"],
  ["amortissement d'une immobilisation", "immobilisations"],
  ["système minimal de trésorerie", "smt"],
  ["smt très petite entreprise", "smt"],
  ["facture certifiée sfec", "sfec"],
  ["facture normalisée congo", "sfec"],
  // Créances
  ["relancer les clients impayés", ["relances", "creances"]],
  ["lettre de relance", "relances"],
  ["mise en demeure", "relances"],
  ["solde d'un client", "solde-tiers"],
  ["balance des clients", "solde-tiers"],
  ["créances et dettes", "creances"],
  ["balance âgée", "creances"],
  // Administration
  ["créer un utilisateur", "utilisateur"],
  ["profils et permissions", "profils"],
  ["circuit de validation", "circuits"],
  ["sauvegarde de la base", "sauvegarde"],
  ["journal d'audit", "audit"],
  ["paramétrage de la société", "parametrage"],
  ["alertes", "alertes"],
  // Présentation / marge
  ["c'est quoi azsellpro", "presentation"],
  ["à quoi sert le logiciel", "presentation"],
  ["comment voir ma marge", "marge"],
  // Langage parlé, abréviations, fautes de frappe
  ["comment faire une fact pour un clt", "facture"],
  ["je veux créer un bordereau de livraison", "commande-client"],
  ["comment faire un pro forma", "devis"],
  ["comment créer un fourn", "fournisseur"],
  ["comment faire un inventare", "inventaire"],
  ["comment cloturer la caisse du soir", "cloturer-caisse"],
  ["quel est le bénéfice", "marge"],
  ["comment faire une sauvgarde", "sauvegarde"],
  ["comment changer mon mot de passe", "mot-de-passe"],
  ["ajouter ma photo de profil", "photo"],
  ["mettre mon logo sur les factures", "logo"],
  ["importer des clients depuis excel", "import"],
  ["créer une agence", "agence"],
  ["écrire à un collègue", "message"],
  ["créer un groupe de discussion", "groupe"],
  ["valider une opération en attente", "validation"],
  ["travailler sans internet", "hors-ligne"],
  ["personnaliser mon écran d'accueil", "accueil"],
  ["créer un compte bancaire", "compte-bancaire"],
  ["faire un virement entre mes banques", "virement"],
  ["lettrer les écritures d'un client", "lettrage"],
  ["voir le grand livre", "grand-livre"],
  ["balance comptable", "balance"],
  ["retour d'un fournisseur de marchandise défectueuse", "retour-fournisseur"],
  ["enregistrer une facture d'achat", "facture-achat"],
  ["commander chez un fournisseur", "commande-fournisseur"],
  ["payer un fournisseur", "payer-fournisseur"],
  ["casse et perte de stock", "ajustement"],
  ["combien reste-t-il en stock", "stock-consult"],
  ["voir mes notifications", "notifications"],
];

let fail = 0;
for (const [q, want] of CASES) {
  const got = bestFaqId(q);
  const ok = Array.isArray(want) ? want.includes(got ?? "") : got === want;
  if (!ok) { fail++; console.log(`✗ « ${q} » → ${got ?? "aucune"} (attendu : ${want ?? "aucune"})`); }
}
console.log(`${CASES.length - fail}/${CASES.length} questions comprises.`);
if (fail) process.exitCode = 1;
