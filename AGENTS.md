# AZsellpro+ — ERP de gestion intégré multi-agences

Application web Next.js (App Router) + MySQL via Prisma. Référentiel comptable : SYSCOHADA révisé. Cahier des charges : `cahier-des-charges-erp-premium.pdf` (v1.1, 15 modules, 3 lots).

## Stack

- Next.js 16 (Turbopack, Cache Components activés — `new Date()`, `cookies()` etc. interdits au prerender ; utiliser `await connection()` + `export const instant = false` pour les pages dynamiques)
- React 19, TypeScript, Tailwind CSS v4
- Prisma 6 + MySQL (`DATABASE_URL` dans `.env`)
- lucide-react pour les icônes

## Commandes

- `npm run dev` — serveur de dev (http://localhost:3000)
- `npm run build` — build de production
- `npm run lint` — ESLint
- `npx prisma generate` — régénérer le client après modification du schéma
- `npx prisma db push` — synchroniser le schéma vers MySQL (adapter l'URL dans `.env`)

## Structure

- `src/app/(app)/` — pages de l'ERP (dashboard + 12 modules) sous le shell `AppShell`
- `src/components/` — `app-shell.tsx` (sidebar/topbar), `ui.tsx` (KpiCard, Card), `charts.tsx` (SVG), `module-page.tsx`
- `src/components/classic/` — interface « classique » de bureau (barre de menus, bandeau bleu + recherche Stock/Prix/Historique, raccourcis, barre d'état) utilisée par `src/app/(app)/layout.tsx` ; `app-shell.tsx` n'est plus monté
- `src/lib/classic-home.ts` — SOURCE UNIQUE des menus, raccourcis, tuiles d'accueil et indicateurs, avec leur règle d'accès (`ctx.can`, VOIR_MARGES…) ; filtrage côté serveur. Ajouter une fonction = ajouter une entrée ici.
- **Une fonction = une fenêtre** : chaque tuile/menu ouvre sa propre page (pas d'onglets ni de pop-up de saisie). Cadre commun `src/components/window.tsx` (`Window`, `Flash`, `Stat`, `fieldInput`, classes `.win-*` dans `globals.css`) : formulaire à gauche (`.win-split` / `.win-form`), liste de référence à droite. Fenêtres : `/articles`, `/stocks` (consultation), `/transferts`, `/prix`, `/ajustements`, `/inventaires`, `/clients`, `/fournisseurs`, `/achats` (suivi commandes), `/achats/nouvelle-commande`, `/achats/factures`, `/achats/retours`, `/achats/reglements`, `/ventes` (documents), `/ventes/{commandes,livraisons}/nouvelle`, `/ventes/devis/nouveau`, `/ventes/factures/nouvelle`, `/ventes/avoirs`, `/ventes/reglements`, `/caisses` (sessions), `/caisses/interrogation` (ventes ventilées et mouvements, administrateur/comptable), `/caisses/{encaissement,decaissement}`, `/banque` (comptes), `/banque/{encaissement,paiement,virement,nouveau-compte}`, `/comptabilite/{journal,grand-livre,balance,lettrage,bilan,resultat,flux}`. Les listes renvoient vers la fenêtre de l'action (`?facture=`, `?commande=`, `?id=`). Les anciennes URL à onglets (`?tab=`, `?vue=`, `?sens=`) redirigent vers la fenêtre correspondante. Les données partagées d'un domaine sont chargées par son `data.ts`.
- `src/lib/nav.ts` — définition des modules et de la navigation
- `src/lib/module-content.ts` — fonctionnalités affichées par module
- `src/lib/demo-data.ts` — données de démo (en attendant la connexion MySQL)
- `src/lib/format.ts` — formatage FCFA, dates, pourcentages
- `prisma/schema.prisma` — modèle complet des 15 modules

## Conventions

- UI en français, montants en FCFA (XOF), formatage via `src/lib/format.ts`
- Design system dans `src/app/globals.css` (classes sémantiques : `.card`, `.kpi`, `.tbl`, `.pill`…)
- Ne pas utiliser `new Date()` dans des composants prerendered sans `connection()`

## Ajouts déc. 2026

- `/administration/identite-visuelle` — logo + papier à en-tête (image, clé `document.header_image`) + textes d'en-tête/pied ; repris par `lib/pdf/document-pdf.ts` et `components/print-document.tsx` (la bannière remplace le bloc logo/raison sociale).
- `/mon-compte` — photo de profil, téléphone, mot de passe (mot de passe actuel exigé hors mot de passe temporaire). Nom et email non modifiables par l'utilisateur. Photos : `lib/user-avatar.ts` (clé `profile.avatar.<userId>` dans `company_settings`, pas de migration de schéma) ; affichage `components/user-avatar.tsx`.
- `/direction/performance` — performance par collaborateur (CA HT net des avoirs, encaissements, devis transformés, activité) avec photos ; calcul `lib/team-performance.ts`.
- Imports CSV / Excel .xlsx / Sage Saari (Paramétrage → Imports) : `lib/imports.ts` (alias d'en-têtes, CT_Type 0/1), `lib/xlsx-reader.ts`. Exports `/api/exports/{clients,fournisseurs,articles}?format=csv|excel|sage` (`lib/xlsx-writer.ts`).
- Superadmin : tableau de bord à icônes `ClassicGlyph`, listing `/superadmin/postes`.
- `/categories` — arborescence des catégories d'articles (`lib/categories.ts` ; suppression avec transfert des articles). Les imports d'articles acceptent une colonne `categorie`.
- Profils métiers (`lib/job-profiles.ts`) : DG, assistant, comptable, trésorier, contrôleur, auditeur, commercial, caissier, magasinier, acheteur, comptable d'agence — créés à l'onboarding et migrés au démarrage (`instrumentation.ts`, clé `profiles.catalog_version`).
- Accueil personnalisable (`/espace`, clé `profile.home.<userId>`) : ordre et masquage des tuiles autorisées.
- Comptes auxiliaires SYSCOHADA (`lib/tiers-accounts.ts`) : 411xxxx / 401xxxx créés à la première pièce sous le collectif (clés `aux.customer.<id>`, `aux.supplier.<id>`, interrupteur `accounting.auxiliary`). Les règlements reprennent le compte de la facture (`accountUsedBySource`) pour le lettrage ; les écritures antérieures restent sur 411/401.
- Balance tiers façon Sage (SYSCOHADA) : `lib/tiers-ledger.ts` rattache chaque ligne 411…/419 ou 401…/409 du grand livre à son tiers (compte auxiliaire, sinon pièce d'origine : facture, avoir, règlement, retour, `opening_customer|supplier`, extourne) — SOURCE UNIQUE des soldes tiers (fiches, accueil, balances). Fenêtres `/creances-dettes` (débit, crédit, solde débiteur / créditeur, contrôle vs balance générale, exports `/api/exports/balance-tiers?format=pdf|excel`), `/balance-agee` (total de ligne = solde comptable, colonne « Non ventilé »), `/releve-tiers?type=&id=` (relevé avec solde progressif, accessible sans droit comptable). Solde d'ouverture à la création d'un tiers : OD compte auxiliaire / 471, daté du 1er jour de l'exercice. Au bilan DSF, client créditeur → 419 (CLI_REC), fournisseur débiteur → 409 (F_DEB).
- Saisie manuelle d'écritures `/comptabilite/saisie` (`lib/manual-entry.ts`) : pièce équilibrée, exercice ouvert, tiers obligatoire sur 411…/419 et 401…/409 (imputation sur le compte auxiliaire), n° de pièce auto `<JNL>-<année>-<n>`, `sourceType: "manual"`.
- Relances clients `/relances` (`lib/dunning.ts`) : niveaux rappel / relance / mise en demeure selon le retard et l'historique (clé `relance.customer.<id>`), lettre PDF `/api/relances/[id]/pdf`, WhatsApp (`wa.me`), e-mail.
- SFEC — facturation électronique certifiée (Congo, DGID, décret 2026-101) : `lib/sfec.ts` (API `https://api.sfec.gouv.cg` / sandbox, en-tête `X-API-Key`, POST `/api/v1/invoices`). Config `sfec.config`, résultat par document `sfec.doc.<id>` (signature, code court, date, QR data-URI), identification fiscale client `customer.fiscal.<id>` (type, NIU, RCCM, assujetti). Certification automatique APRÈS `validateSalesDocument` (facture / avoir) sans bloquer la vente ; relance depuis `/facturation-certifiee`. Le bloc SFEC remplace le QR interne sur `print-document.tsx` et `document-pdf.ts` ; sans SFEC la mention est « Contrôle d'authenticité AZsellpro+ » (jamais « certifié »).
- SMT — système minimal de trésorerie `/comptabilite/smt` (`lib/smt.ts`, clé `accounting.smt`) : seuils 60 / 40 / 30 M FCFA, livre recettes-dépenses dérivé des mouvements de classe 5 (virements internes exclus), états SMT ; export `/api/exports/smt?du=&au=`.
- Portail client `/portail` (session séparée `azp_portal`, `lib/customer-portal.ts`, clés `portal.customer.<id>` / `portal.login.<email>`) : solde, factures, devis, avoirs, règlements, PDF via `/api/portail/documents/[id]/pdf`. Accès créé/réinitialisé/désactivé depuis la fiche client (`/clients?id=`), mot de passe provisoire affiché une seule fois.

- TVA par article : fiche `/articles` → Taxe (taux paramétrés, « Exonéré 0 % », « Autre taux… » qui crée/réutilise la taxe `EXO` / `TVA<taux>` via `vatRateIdForRate` dans `lib/inventory.ts`, option « appliquer à toute la catégorie »). Ventes/POS (`getItemTaxRates`) et factures/retours fournisseurs (`vatRateResolver` dans `lib/purchases.ts`) calculent la TVA ligne par ligne.
- Scène 3D WebGL (Three.js, chargée en `import()` dynamique) : `components/three/erp-scene.ts` (globe des agences, arcs de synchro, modules en orbite, anneau de CA) + `ErpScene3D.tsx` (repli si WebGL indisponible). Utilisée par le splash (thème sombre, `progress` du boot). La connexion utilise le logo `public/logo.jpg` en fond d'écran (classes `.login-wallpaper` / `.login-wall`), formulaire à droite.

- Création d'entreprise réservée au superadmin (`/superadmin` → « Créer une entreprise », `createCompanyAction` → `provisionCompany({ createdBySuperadmin: true })` : société active, administrateur = directeur général avec mot de passe provisoire). Inscription publique supprimée (`/api/onboarding/register` → 403, plus d'onglet sur `/connexion`). Un seul compte de direction générale par entreprise (`DIRECTOR_ROLE_NAMES` dans `lib/job-profiles.ts`, contrôle dans `saveUserAction`). Profil « Commercial » retiré du catalogue (v4).
- Vendeuses `/vendeuses` (`lib/sales-reps.ts`, tables `sales_reps`, `sales_rep_targets`, `sales_rep_documents`, `sales_rep_customers` créées au démarrage) : ce ne sont pas des comptes ; objectif journalier par défaut + objectif d'un jour ; vendeuse = commerciale ; elle amène le client comptoir (« Monsieur tout le monde ») : vendeuse obligatoire sur une vente au client comptoir (facture, POS) dès qu'il en existe une dans l'agence. Les clients enregistrés ne sont PAS liés aux vendeuses (`sales_rep_customers` inutilisée). Attribution : document → document d'origine. Lignes de vente HT : `loadSaleLines`.
- Acheteurs au comptoir (`lib/counter-buyers.ts`, tables `counter_buyers` / `counter_buyer_documents` créées avec celles des vendeuses) : nom de l'acheteur OBLIGATOIRE sur une vente au client comptoir (facture, POS), téléphone facultatif ; la pièce reste sur le client COMPT-OIR (compta inchangée) mais le nom remplace « client comptoir » à l'impression (`getPrintDocument`), au journal des ventes, au détail vendeuse et dans les listes / statistiques clients.
- Devis, commandes et livraisons au client comptoir : nom de l'acheteur obligatoire (sans vendeuse) ; à la conversion, acheteur et vendeuse suivent le nouveau document (`copyCounterLinks`). Un devis validé se convertit en commande OU directement en facture brouillon (stock sorti à la validation).
- États & rapports `/rapports/etats?etat=…` (`lib/report-builder.ts` = catalogue `REPORTS` + `runReport`, critères `lib/report-params.ts`), export `/api/rapports/etats?format=pdf|excel|csv` (PDF via `report-pdf.ts`), périmètre = toutes les agences autorisées (`reportAgencyIds`), formulaire `next/form` (navigation client, pas de rechargement ni de splash). Menu « Rapports » dans `classic-home.ts`.
- `/ajustements` = « Modifier le stock » : opération « Fixer le stock à » (quantité comptée → delta), lien depuis `/stocks` (`?article=`).
- CSS de saisie durci en fin de `globals.css` (cases à cocher dans `.field`, `.form-grid-2` en `minmax(0,1fr)` + 1 colonne < 640 px, `.cell-wrap`, `.tbl-compact`).

## Splash screen de démarrage (`src/components/boot/`)

- `SplashScreen.tsx` — orchestrateur visuel (canvas, hologramme, logo, barre, console, pied de page, erreur).
- `useBootSequence` (`src/hooks/`) — état de la séquence, progression, phases `booting → ready → exiting → done | error`.
- `lib/platform.ts` — SEUL fichier autorisé à connaître Tauri : `isTauri()`, `onBootStep(cb)` (écoute `app://boot-step` en Tauri, simulation navigateur sinon), scénario de test, sons WebAudio et marque agence (agence du profil connecté prioritaire, marque locale `azsellpro.local-branding` ensuite ; valeur neutre « Réseau multi-agences » avant connexion).
- `splash.config.ts` — réglages : `minDurationMs`, `particleDensity`, `dataColumns`, `showMap`, `sounds.enabled`, couleurs, branding.
- `src/i18n/fr.json` — tous les textes du splash.
- `/dev/splash` — page de prévisualisation (développement uniquement, 404 en prod).
- Polices embarquées : `public/fonts/*.woff2` (JetBrains Mono, Orbitron), déclarées dans `components/boot/splash.css`.

## Phase Tauri (desktop Windows) — à brancher plus tard

Contraintes déjà anticipées côté front ; **ne pas modifier les composants** au moment du portage :

- Fenêtre dédiée dans `tauri.conf.json` : splash sans bordure (`decorations: false`), 960×540, centrée, transparente si possible (`transparent: true`), non redimensionnable (`resizable: false`) et toujours au premier plan. La fenêtre principale reste masquée jusqu'à la fin du démarrage.
- `next.config.ts` : l'export desktop nécessite `output: 'export'` et `images: { unoptimized: true }`. **Ne pas activer l'export statique avant migration** : l'application web utilise actuellement des routes API (`src/app/**/route.ts`), des server actions et des pages dynamiques MySQL/Prisma incompatibles avec un export statique. Ces fonctions doivent être remplacées ou déplacées avant le portage Tauri.
- `@tauri-apps/api` est déclaré comme dépendance pour permettre la résolution du build ; le chargement Tauri reste différé et isolé dans `lib/platform.ts`. À l'intégration desktop, vérifier la version de l'API et le contrat Rust `app://boot-step`.
- Ressources du splash : polices sous `public/fonts/`, aucun CDN ; conserver `images.unoptimized`.
- Le noyau Rust émet `app://boot-step` à chaque transition, payload `{ id, label, status }` avec `status ∈ "running" | "ok" | "warning" | "error"`. IDs officiels : `kernel`, `sqlite`, `migrations`, `session`, `api`, `sync`, `plan`, `ready`. Les étapes `kernel`, `sqlite`, `migrations`, `session`, `plan` sont critiques : un `error` dessus bloque le démarrage (écran d'erreur) ; `api`/`sync` en `warning` basculent en MODE HORS LIGNE sans bloquer.
- Le frontend (`onBootStep` dans `lib/platform.ts`) écoute cet événement ; côté web il simule la même séquence — aucun composant ne change.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
- Assistant Azi (`components/assistant-robot.tsx`, `/api/assistant`, `lib/assistant.ts`) : moteur à règles SANS modèle d'IA — intentions, base `lib/help-content.ts` (source unique aussi de `/documentation`), chiffres direction via `directionSynthesis`/`teamPerformance`, recherche internet via l'API publique Wikipédia. Liens filtrés sur les menus autorisés. Ouverture depuis l'UI : `window.dispatchEvent(new CustomEvent("azi:ask", { detail: { question } }))` (`components/azi-ask-button.tsx`).
- Journal de gestion & statistiques `/statistiques` (`lib/management-stats.ts`) : ventes/achats, dépenses classe 6, brouillard de caisse, crédits (balance âgée), registres ventes/achats/TVA, répartitions. Graphiques SVG serveur `components/stat-charts.tsx` ; rapport PDF `/api/statistiques/pdf` (mêmes filtres) — l'impression passe par ce PDF.
- PDF : `lib/pdf/report-pdf.ts` (bandeau dégradé, blocs `columns`/`area`/`donuts`/`bars`/`table`) et `lib/pdf/document-pdf.ts` (couleur par type de document) ; polices DejaVu dans `lib/pdf/fonts`. Fixer `pdf.page.margins.bottom = 0` avant d'écrire un pied de page.
- Messagerie `/messagerie` (`lib/chat.ts`, tables créées au démarrage par `lib/schema-ensure.ts`).
- Objectifs par produit (`lib/sales-targets.ts`, table `sales_rep_product_targets`) : quantité d'un article par vendeuse sur une période, saisie sur `/vendeuses` ; taux d'atteinte sur `/statistiques` (direction), son PDF et les états « Atteinte des objectifs » / « Objectifs par produit ».
- PDF : toute route renvoie `pdfResponse` (`lib/pdf/pdf-response.ts`) ; les liens `<a href>` vers un PDF sont pris en charge par `components/pdf-downloads.tsx` (contrôle du fichier, enregistrement, impression).
- Dépenses de caisse (`lib/expense-accounts.ts`) : le motif du décaissement désigne le compte SYSCOHADA (modifiable à l'écran) ; `addCashMovement` passe l'écriture journal CA débit charge / crédit 571 (`sourceType: "cash_expense"`), reprise par le compte d'exploitation. Nouveau mot reconnu = l'ajouter à `EXPENSE_ACCOUNTS`.
- Comptes entreprise : le superadmin saisit seulement le nom de l'admin (`createCompanyAction`) ; `company.setup_pending` impose le formulaire société à la première connexion (`app/(app)/company-setup.tsx`). Identifiant de connexion = e-mail OU simple nom (`lib/login-id.ts`) ; l'admin modifie son nom et son identifiant sur `/mon-compte`.
- Tableau de bord superadmin (`lib/superadmin-overview.ts`) : indicateurs, connexions 30 j, comptes ouverts 12 mois, « à traiter », filtres, nouveau mot de passe administrateur, export `/superadmin/export` (CSV). Abonnement par entreprise (`lib/subscription.ts`, clé `platform.subscription`) indicatif, sans blocage. Annonce aux entreprises (`lib/announcement.ts`, clé `app.announcement`) affichée par `app/(app)/layout.tsx`.
- 2FA facultative pour l'administrateur de l'entreprise (profils `DIRECTOR_ROLE_NAMES`, `relaxAdminTwoFactor` au démarrage, une fois) ; elle reste exigée pour les profils qui la requièrent.
- Compte d'exploitation (`/rapports/etats?etat=compte-exploitation`) au format du compte de résultat SYSCOHADA (références TA…RS, soldes XA…XI, N / N-1) : `lib/exploitation-syscohada.ts`.
- Splash joué une seule fois par navigateur ouvert (script de `app/layout.tsx` + cookie `azp_booted`). Navigation interne : `next/link` et `next/form`, jamais `<a href>` ni `<form method="get">`.
- Variation de stock (inventaire permanent) : `lib/stock-accounting.ts` passe au journal OD 311 ↔ 6031 (stock de départ 311 ↔ 471), une écriture par agence et par jour, à partir de `stock_movements` (transferts ignorés), sur les exercices ouverts. Appelé au démarrage et avant chaque état comptable : un nouvel état qui lit les classes 3 / 6 doit appeler `syncStockVariation`. Tout nouveau chemin qui change le stock doit créer un mouvement.
- Caisse SYSCOHADA : encaissements manuels (`RECEIPT_ACCOUNTS`) et écarts de clôture (658 / 758) sont aussi comptabilisés au journal CA.
- Retours du client comptoir (`lib/counter-refunds.ts`) : l'avoir validé apparaît « à rembourser » en haut de `/caisses/decaissement` ; le remboursement sort de la session de caisse, passe l'écriture CA 411 / 571 et crée un règlement client NÉGATIF (`documentId` = avoir) — les encaissements sont nets des retours ; `paidAmount` de l'avoir = montant déjà rendu.
- Prix d'achat / vente : `/prix` (raccourci latéral « Prix », icône sur `/stocks`, `?article=`). L'administrateur (`DIRECTOR_ROLE_NAMES`) a le droit `VOIR_PRIX_ACHAT` (onboarding + `grantAdminPurchasePrices`, une fois). Une réception d'achat recalcule ensuite le prix d'achat en coût moyen pondéré.
- La clôture de caisse verse automatiquement tout le montant compté (siège par défaut, ou banque) : la caisse finit à zéro. Le théorique stocké sur la session est celui d'AVANT ce versement (`theoreticalAmount − mouvements` = montant envoyé).
- Choix d'un article : toujours `ComboSelect` (`components/combo-select.tsx`, recherche + liste complète, mêmes `<option>` qu'un `<select>`).
- L'administrateur modifie les documents de vente validés, date comprise (`lib/admin-invoice-edit.ts`) : facture = contre-passation stock + écriture puis nouvelle passation ; refus si certifiée SFEC, avoir lié, ou total sous l'encaissé. Mouvements de caisse manuels, règlements clients / fournisseurs, factures et commandes fournisseurs : `lib/admin-corrections.ts` (fiches `RECORDS` ; contre-passation, écart d'une session clôturée recomptabilisé).
- Versement de fin de journée `/caisses/decaissement?type=versement` (`lib/cash-transfers.ts`, clés `cash.transfer.<id>`) : la caissière déclare (585 / 571, sortie de caisse), la comptabilité ou la trésorerie confirme la réception (521 ou 571 siège / 585) ou annule tant que la caisse d'origine est ouverte. Destinations : banque, siège ou autre agence (`targetAgencyId`, reçu uniquement dans une caisse ouverte de cette agence ; la caissière de cette agence peut confirmer, sauf son propre envoi), aussi proposées à la clôture.
- Comptes bancaires (`/banque`) : modification des libellés (droit `bank edit`) et suppression (`bank delete`) — sans opération : supprimé, apport initial contre-passé ; avec historique : solde nul exigé puis `isActive=false`.
- RÈGLE : toute liste de fiches propose la modification ou la suppression. Suppression centralisée dans `lib/removal.ts` + `components/delete-button.tsx` (supprime ce qui n'a jamais servi, sinon archive ou refuse ; une pièce validée ne se supprime jamais). Nouveau type de fiche = l'ajouter là et dans `components/remove-actions.ts`.
- Doublons retirés (déc. 2026) : `/caisses-banque` et `/stocks/liste-prix` redirigent (resp. caisses/banque, rapport des prix de vente). `/banque/encaissement` = « Autre entrée en banque » (apport, emprunt, intérêts : 521 / compte de `RECEIPT_ACCOUNTS`). Tout dépôt d'espèces en banque passe par le versement vérifié ; ne pas recréer de dépôt direct 571 → 521. `/rapports` = « Tableaux de bord des ventes ».
- MODIFICATION AU CLIC (demande utilisateur, prime sur « pas de pop-up de saisie » pour la modification) : cliquer un élément existant ouvre une pop-up (`components/popup.tsx` : `Popup`, `rowEdit`). Fiches simples (compte bancaire, article, caisse, immobilisation, vendeuse) : `lib/record-edit.ts` + `components/record-editor.tsx` (`EditRow`, `EditName`) — nouveau type = une entrée dans `RECORDS`. Formulaires riches (tiers, articles, catégories) : le même formulaire s'affiche en `Popup` quand `editing`. Les pièces validées et mouvements ne se modifient pas.
- Paiement banque (`/banque/paiement`) : « Payer une charge » (6xx ou 421 / 521), « Retrait vers la caisse » (571 / 521 + entrée dans la session ouverte choisie), « Frais » (631 / 521).
- Brouillons modifiables au clic (`lib/draft-edit.ts` + `components/draft-editor.tsx`) : devis, commandes, livraisons, factures et commandes fournisseurs en DRAFT (pas les avoirs). Les demandes de validation du document sont annulées puis recréées sur le nouveau montant ; totaux de vente via `computeLines` + `applyDiscount` (`lib/sales.ts`).
- Données de l'entreprise `/administration/donnees` (menu Base de données) : sauvegarde JSON téléchargeable (`/api/sauvegardes/[id]`), réinitialisation des opérations ou suppression de toutes les données (`lib/data-reset.ts`, `wipeCompanyData`), restauration d'une sauvegarde serveur ou d'un fichier (`lib/data-restore.ts`, POST `/api/sauvegardes/restaurer`). Réservé à l'administrateur (`canResetData`), mot de passe + mot de confirmation, sauvegarde automatique avant chaque effacement/restauration, transaction tout ou rien. La restauration ne touche ni agences, ni utilisateurs, ni profils, ni audit ; nouveau modèle de données = l'ajouter au dump (`lib/backups.ts`), à `wipeCompanyData` et à `RESTORE_ORDER`.
- Relevé de compte unique `/releves?type=client|fournisseur|banque|caisse` (`lib/account-statement.ts`, export `/api/releves?format=pdf|excel`) ; `/releve-tiers` redirige. PDF des mouvements d'une session clôturée : `/api/caisses/cloture/[id]/pdf` (`buildSessionStatement`), bouton sur `/caisses`.
- Deux administrateurs par entreprise (`lib/principal-admin.ts`) : l'administrateur principal (profil système « Administrateur principal », nom « Système », créé depuis `/superadmin/entreprises/[id]`) a tout et reste invisible (entreprises existantes : leur administrateur actuel l'est devenu au démarrage, `promoteCurrentAdmins` ; nouvelles entreprises : le premier admin l'est dès la création) ; dès qu'il existe, la gestion des agences lui est réservée (`ctx.canManageAgencies`) et le directeur général fait le reste. RÈGLE : toute nouvelle liste d'utilisateurs, de profils ou d'audit côté entreprise filtre avec `hiddenUser`, `hiddenRole`, `visibleAudit`.
- Zone de danger (menu, `/administration/donnees`) : `canResetData` = administrateur principal dès qu'il existe, sinon direction générale. Les points de restauration sont aussi gardés en base (`lib/restore-points.ts`, table `restore_points`) car `backups/` ne survit pas forcément aux mises à jour.
- Capital social (`lib/capital.ts`) : apport en caisse (encaissement, compte 101) ou en banque (« Autre entrée »), plafonné au capital restant (capital − solde créditeur du 101).
