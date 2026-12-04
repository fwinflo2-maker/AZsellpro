# Workflows métiers — AZsellpro+ (PROMPT 9)

Règles implémentées dans `src/lib/` et vérifiées par `scripts/test-workflows.mts` (51 assertions).

## Vente — `src/lib/sales.ts`

`Devis (DEV) → Commande (BC) → Livraison (BL) → Facture (FAC)`

- Chaque étape crée un document `DRAFT` rattaché au parent (`parentId`). Un seul document « suivant » par parent (anti-doublon).
- `validate` : QUOTE sans contrôle stock ; ORDER/DELIVERY vérifient la disponibilité **sans décrémenter** ; INVOICE débite le stock une seule fois + écriture VE (`411/701/444`) + contrôle plafond de crédit client.
- Paiements : `CustomerPayment` met à jour `paidAmount`/statut (`PARTIALLY_PAID`/`PAID`) + écriture `571|521|511 / 411`. Espèces → `CashMovement` sur la session ouverte de l'agence.
- Permissions : `sales:create` pour créer, `sales:validate` pour valider (contrôlé dans les Server Actions).

## Achat — `src/lib/purchases.ts`

`Commande (BCF, DRAFT) → ORDERED → réception partielle/complète → facture (FF) → paiement`

- `orderPurchaseOrder` : envoi fournisseur.
- `receivePurchaseOrder` : stock IN par ligne (reçu ≤ commandé − déjà reçu), mise à jour `received`, statut `PARTIALLY_RECEIVED`/`RECEIVED`, `StockMovement` motif `purchase`.
- `createSupplierInvoice` : sur les quantités reçues, écriture AC `601/445/401`, statut commande `INVOICED`. Une seule facturation par commande.
- `paySupplierInvoice` : `paidAmount`/`PARTIAL`/`PAID` + écriture `401 / compte de trésorerie`.

## Transfert — `src/lib/transfers.ts`

`REQUESTED → VALIDATED → SHIPPED (en transit) → RECEIVED`

- Source = agence de l'utilisateur (ou `sourceId` dans son périmètre) ; destination = n'importe quelle agence active.
- VALIDATED : le responsable autorisé approuve. SHIPPED : stock OUT source + `StockMovement` motif `transfer`. Réception : stock IN cible, `received` par ligne, **partielle acceptée** (reste SHIPPED) ; écarts → notification `alert` aux deux agences.
- Annulation possible uniquement avant expédition.
- `stock:validate` pour valider, `stock:edit` pour expédier/réceptionner, `stock:cancel` pour annuler.

## Caisse — `src/lib/cash.ts`

- `openCashSession` : une session OPEN max par caisse, fond initial.
- `addCashMovement` : décaissement exige un motif ; `recordCashReceipt` rattache les encaissements espèces des ventes.
- `closeCashSession` : solde théorique = fond + IN − OUT ; saisie comptage → `variance` ; écart ≠ 0 → notification `alert`. Permission `cash:close`.

## Notifications — `src/lib/notifications.ts`

- Ciblage : `userId` précis, `audience` = `role:<id>` ou `agency:<id>`, ou diffusion globale.
- `listNotifications` résout les audiences depuis le profil (rôle + agences du user).
- `/notifications` + cloche topbar (`/api/notifications/count`, poll 60 s) ; liens profonds vers les documents (permissions revérifiées à l'ouverture).

## Validation — `/validation`

File centralisée : documents DRAFT, transferts REQUESTED/SHIPPED, commandes DRAFT/ORDERED, caisses OPEN. Actions dispatchées par `validatePendingAction` avec revérification des permissions par module.

## Permissions côté serveur

- Chaque Server Action vérifie `ctx.can(module, action)` depuis `role_permissions` en base.
- Chaque page métier vérifie `can(module, "view")` → redirection `/dashboard` sinon.
- Isolation agence : `scopeAgencyIds(ctx)` borne toutes les requêtes ; documents/transferts hors périmètre → erreur.

## Traçabilité

Chaque opération sensible écrit un `AuditLog` (user, agence, action, entité, détail) — visible dans `/administration/journal`.

## Banque — `src/lib/bank.ts`

- Comptes bancaires par agence ou centraux (`agencyId` null) ; création avec solde d'ouverture → écriture BQ `521/101`.
- Opérations (`bankOperation`, transaction unique) :
  - **Dépôt** : `521` débit / `571` crédit (sortie de caisse).
  - **Retrait** : `571` débit / `521` crédit.
  - **Virement interne** : `521` cible débit / `521` source crédit — 2 `BankTransaction` (OUT/IN), solde insuffisant bloqué.
  - **Frais bancaires** : `631` débit / `521` crédit, solde diminué.
- Chaque opération : `BankTransaction` + `JournalEntry` (journal BQ, postée) + `AuditLog` + notification — jamais d'écriture en double.
- Rapprochement : `statementBalance`/`statementDate` par compte (solde du relevé saisi) → écart = relevé − écritures ; `BankTransaction.reconciled` pour le pointage ligne à ligne.
- Permissions : `bank:view` (DG), `bank:create`/`edit` (comptable, admin) — vérifiées côté serveur ; comptes hors périmètre agence bloqués.

## POS — `src/lib/pos.ts` + `/pos`

Encaissement comptoir en une seule opération : `createSalesDocument(INVOICE)` → `validateSalesDocument` (stock OUT + écriture VE 411/701/444) → `registerCustomerPayment` (écriture 571/521/511/411 + rattachage session de caisse si espèces). Client comptoir automatique (`COMPT-OIR`, crédit 0). Rendu monnaie calculé côté serveur. Catalogue = articles en stock dans l'agence (`posCatalog`). Permissions `pos:view`/`pos:create`.

## Inventaires — `src/lib/inventory.ts` + `/inventaires`

`createInventory` capture les quantités théoriques du stock de l'agence (lignes pré-remplies) → `setInventoryCounts` saisie des comptages (statut COUNTED) → `validateInventory` applique les écarts : `StockLevel` ajusté + `StockMovement` motif `inventory` + notification. `cancelInventory` possible avant validation. Permissions `stock:create`/`edit`/`validate`/`cancel`.

## Immobilisations — `src/lib/immobilisations.ts` + `/immobilisations`

`createAsset` : fiche + écriture OD d'acquisition (compte 21 ou 245 selon catégorie / crédit 101). `runMonthlyDepreciation` : amortissement linéaire mensuel, une ligne par (actif, année, mois) — contrainte unique anti-doublon + écriture OD 681/28, plafonnée à (coût − résiduel). `setAssetActive` active/désactive.

## Fiscalité — `src/lib/fiscalite.ts` + `/fiscalite`

Lecture seule : TVA collectée (crédit 444), déductible (débit 445), nette, retenues (447) — agrégées depuis les écritures postées sur la période (mois/année/tout) + taux `TaxRate` configurés.

## Comptabilité — `src/lib/compta.ts` + `/comptabilite`

Balance générale (débit/crédit/solde par compte), journal des écritures filtrable par journal, grand livre par compte — bornés au périmètre d'agences.

## Rapports — `src/lib/reports.ts` + `/rapports`

CA, achats, valeur du stock, créances, top articles, CA par agence, CA mensuel 12 mois, ancienneté des créances (non échues / 1-30 / 31-60 / >60 j), volumes documentaires — période mois/trimestre/année/tout.
