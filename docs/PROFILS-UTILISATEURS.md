# Espaces de travail par profil — Référentiel fonctionnel

Les 8 prompts métier définissant l'espace de travail de chaque profil utilisateur.
Référence : PROMPT MAÎTRE §5 (8 profils + matrice des droits) et §12 (3 lots).

> **Profils système créés à l'inscription (onboarding)** : toute nouvelle entreprise démarre avec trois profils —
> **Utilisateur d'agence** (interface opérationnelle commune, agence uniquement), **Directeur d'agence**
> (supervision de son agence : espace `/direction/equipe`, comptes et activité des utilisateurs de l'agence)
> et **Coordinateur d'entreprise** (tous modules + espace direction consolidé multi-agences).
> Les 8 profils ci-dessous restent le référentiel fonctionnel cible ; les profils personnalisés
> peuvent être créés depuis `/administration/permissions`.

| # | Profil | Périmètre | Modules visibles (matrice) |
|---|--------|-----------|----------------------------|
| 1 | Administrateur | Toute la plateforme | Tous + administration |
| 2 | Directeur général | Consolidé toutes agences | Ventes, achats, stocks, caisse(consult), banque, compta(consult), POS, fiscalité, rapports — PAS administration utilisateurs |
| 3 | Responsable d'agence | Son agence uniquement | Ventes, achats, stocks, caisse, POS, rapports — PAS banque/compta central |
| 4 | Comptable | Entreprise | Caisse, banque, comptabilité, fiscalité, rapports |
| 5 | Caissier | Son agence / ses caisses | Caisse, POS |
| 6 | Gestionnaire de stock | Son agence / dépôt | Stocks (+ consultation achats), rapports |
| 7 | Acheteur | Approvisionnements | Achats, stocks (consult), rapports — PAS paiements bancaires directs |
| 8 | Commercial | Son agence / ses clients | Ventes (devis, commandes, factures), stocks (consultation) — PAS achats/banque/compta/admin |

## Exigences transverses (tous profils)

- Permissions granulaires : consulter, créer, modifier, supprimer, valider, rejeter, annuler, exporter, imprimer, clôturer, rouvrir — sur 3 dimensions : profil × agence × opération.
- Isolation stricte des données par agence pour les profils terrain ; consolidation pour DG/admin.
- Toute opération sensible tracée (journal d'audit : utilisateur, date, agence, document).
- Les opérations comptables validées ne sont jamais supprimées — correction par écriture contre-passation.
- Les dashboards sont par profil : chacun voit les indicateurs de son métier, pas une vue générique.

## Détail par profil

### 1. Administrateur
Dashboard central : nb agences/dépôts/PDV, utilisateurs, connectés, modules actifs, opérations en attente, alertes sécurité, état serveur/BDD/sauvegardes, historique connexions.
Administration : CRUD agences (création, modification, activation/désactivation, suppression logique), dépôts, PDV, responsables, caisses, utilisateurs, modules par type d'agence.
Utilisateurs : création, modification, suspension/réactivation, reset mot de passe, affectation agences + profils, permissions individuelles, sessions, historique connexions.
Permissions : droits par profil × module × agence × opération (11 actions).
Supervision globale en lecture sur tous les modules.
Sécurité : journal d'audit, historique opérations/modifications, traçabilité validations, sessions, sauvegardes, restauration, journal tentatives connexion.

### 2. Directeur général
Dashboard direction : CA global/par agence, marge, résultat par agence, dépenses, créances, dettes, trésorerie, soldes banques/caisses, valeur stocks, opérations en attente, alertes.
Multi-agences : consultation et comparaison des agences (graphiques).
Supervision commerciale : ventes par agence/commercial, meilleurs clients/produits, marges, impayés, évolution CA.
Supervision achats : par agence, commandes, réceptions, dépenses, dettes, échéances.
Supervision stocks : global, par agence, dépôt, ruptures, sous-seuil, transferts, valeur.
Supervision financière : trésorerie, créances, dettes, soldes, résultats.
Supervision comptable (consultation) : journaux, grand livre, balance, bilan, compte de résultat, analytique par agence.
Décisions : file d'opérations en attente avec droits de validation limités.
INTERDIT : administration technique des utilisateurs et permissions.

### 3. Responsable d'agence
Dashboard agence : CA jour/mois, nb ventes, achats, dépenses, marge, créances, valeur stock, ruptures, soldes caisses, opérations en attente, performance commerciaux.
Commercial : ventes, factures, commandes, clients, remises, impayés.
Achats : demandes, création, commandes, réceptions, fournisseurs.
Stocks : stocks agence, mouvements, demande de transfert, inventaires, ruptures, réapprovisionnement.
Caisses : caisses agence, encaissements, décaissements autorisés, soldes, clôtures, écarts.
Personnel : utilisateurs de l'agence, activité commerciaux/caissiers/stock.
Rapports : journalier, hebdomadaire, mensuel.
INTERDIT : administration centrale, banque, comptabilité centrale. Données limitées à son agence.

### 4. Comptable
Dashboard : nb écritures, débit, crédit, balance, créances, dettes, soldes banques/caisses, rapprochements en attente, écritures à contrôler, résultat provisoire.
Comptabilité SYSCOHADA : plan OHADA, journaux, saisie manuelle autorisée, grand livre, balance générale/auxiliaire, lettrage, analytique, bilan, compte de résultat, TFT.
Écritures : consultation générées, création manuelle autorisée, contrôle débit/crédit, correction par procédure, validation selon permissions, traçabilité.
Banque : comptes, opérations autorisées, rapprochement, virements, dépôts, écarts, import relevés (option).
Caisse : mouvements, clôtures, écarts, justificatifs, décaissements — NE devient PAS caissier.
Clôture : journaux, balance, lettrage, comptes, travaux de clôture, états financiers, exercices.
Rapports : export PDF/Excel des états autorisés.

### 5. Caissier
Dashboard : caisse attribuée, session, ouverture, fond initial, total encaissements, décaissements autorisés, solde théorique, opérations, tickets en attente, état.
Ouverture : caisse autorisée, fond initial, numéro de session.
Encaissements : ventes, factures, paiements partiels, espèces/Mobile Money/chèques, paiements multiples.
POS tactile : recherche, scan code-barres, catalogue, prix, quantités, panier, remises autorisées, total, montant reçu, monnaie, impression ticket.
Décaissements : uniquement autorisés, motif + justificatif.
Clôture : mouvements, comptage physique, solde théorique vs physique, écarts auto, justification, validation si requise, rapport.
Historique : toutes ses opérations.
INTERDIT : modifier écritures comptables, stocks, paramètres autres caisses. Opérations validées protégées.

### 6. Gestionnaire de stock
Dashboard : nb articles, valeur stock, quantités, ruptures, sous-seuil, entrées/sorties jour, transferts en cours, inventaires en attente, anomalies.
Articles : fiches, références, codes-barres, catégories, unités, seuils, prix/valorisation selon droits.
Entrées : réceptions, vérification quantités, enregistrement, association commandes, écarts, historique.
Sorties : ventes (générées par ventes validées — JAMAIS ressaisies), transferts, sorties autorisées avec justificatifs, historique.
Inventaires : lancement autorisé, comptage, écart vs théorique, rapport, proposition ajustement, validation par autorisé.
Transferts : demande, source/destination, articles, quantités, préparation, expédition, réception, confirmation, suivi statut.
Alertes : ruptures, stocks faibles, écarts inventaire, transferts en attente, réceptions non confirmées.
INTERDIT : soldes bancaires, caisses, écritures comptables. Ajustements encadrés par permissions/validations.

### 7. Acheteur
Dashboard : demandes, en attente, commandes cours/validées/réceptionnées/en retard, montant achats, fournisseurs actifs, besoins réappro.
Demandes d'achat : création, articles, quantités, motif, agence, priorité, soumission validation.
Fournisseurs : consultation, création selon droits, coordonnées, conditions, historique commandes, comparaison offres.
Commandes : création, fournisseur, articles, quantités, prix, remises, délais, conditions, BC, suivi validation.
Réception : commandes, livraisons, réception totale/partielle selon droits, écarts, retours, association factures.
Analyse : historique, comparaison prix, classement fournisseurs, délais, évolution coûts, réapprovisionnement.
Circuit : soumission aux responsables autorisés.
INTERDIT : paiements bancaires directs, modification écritures comptables.

### 8. Commercial
Dashboard : objectifs, CA personnel, clients, prospects, devis en attente, commandes, ventes, impayés, performance période, classement.
Clients : prospects, fiches selon permissions, coordonnées, historique échanges/ventes, besoins, infos commerciales.
Devis : création, client, articles, quantités, prix/remises autorisés, totaux, PDF, envoi, suivi statut.
Commandes : création, consultation, confirmation selon permissions, disponibilités, livraison, historique.
Ventes/facturation : documents autorisés, factures, paiements, avoirs, retours, impression/export PDF.
Stocks : quantités disponibles pour la vente, prix, stock agence, dispo autres agences selon permissions, alertes rupture — LECTURE SEULE.
Performance : rapports journalier/mensuel, ventes par client/article, CA, taux transformation devis, objectifs.
INTERDIT : achats, banque, comptabilité, administration générale.
