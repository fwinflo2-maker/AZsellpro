# Runbook d'exécution — Agent de codage local Windows (Electron + Hostinger)

Ce runbook guide étape par étape l'agent de codage local sur **Windows** pour construire l'application Desktop **AZsellpro+** avec **Electron**, en conservant **toutes les données hébergées sur Hostinger** (MariaDB/MySQL derrière l'API HTTPS Next.js Hostinger).

Références techniques :
- `docs/ELECTRON-WINDOWS-GUIDE.md` (architecture Electron, `preload.ts`, `electron-builder.yml`, `safeStorage`, SQLite)
- `docs/TAURI-WINDOWS-GUIDE.md` (contrats JSON détaillés du Lot 1 `/api/auth/*` et `/api/sync/*`)
- `docs/AUDIT-2026-12-04.md` (état d'audit complet ERP)
- `.env.example` (variables serveur Hostinger)

---

## Règles impératives

1. **Branche Git** : travailler sur `arena/15501bb3-azsellpro`.
2. **Données sur Hostinger uniquement** : Electron ne se connecte **jamais** au port `3306` MySQL ; toute communication passe en **HTTPS** vers le serveur Next.js Hostinger (`127.0.0.1:3306` côté serveur).
3. **Zéro secret dans Git** : jamais de `.env`, mots de passe, jetons, ou `.pfx` commité.
4. **Pont UI unique** : `src/lib/platform.ts` (`isElectron()`, `onBootStep()`, `window.azElectron`) est déjà prêt. Aucun composant React ne doit importer `electron`.
5. **Preuve obligatoire** : chaque étape se termine par des commandes réelles (`tsc`, `lint`, `build`, tests, packaging Electron).

---

## Étape 0 — Préparer le poste Windows & synchroniser le dépôt

1. Vérifier **Node.js 22 LTS**, **npm 10+**, **Git**.
2. Synchroniser la branche :
   ```powershell
   git fetch origin
   git checkout arena/15501bb3-azsellpro
   git pull origin arena/15501bb3-azsellpro
   npm ci
   npx prisma generate
   ```

---

## Étape 1 — Préparer et vérifier le serveur Hostinger (Lot 1 déjà prêt)

1. Sur Hostinger, renseigner `.env` à partir de `.env.example` (avec `DATABASE_URL` sur `127.0.0.1:3306`, `SESSION_SECRET`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `CORS_ORIGINS="app://azsellpro,https://votre-domaine.exemple"`).
2. Appliquer le schéma Prisma sur MySQL Hostinger :
   ```powershell
   npx prisma db push
   ```
3. Vérifier `npm run build` et `npm run start` côté serveur Hostinger.
4. Confirmer l'accès HTTPS sur :
   - `POST /api/auth/token` & `POST /api/auth/refresh`
   - `GET /api/sync/pull` & `POST /api/sync/push` & `POST /api/sync/ranges`
   - `GET /api/devices` & `POST /api/devices/[id]/revoke` (écran `/administration/securite`).

---

## Étape 2 — Créer le socle Electron (Option 1 : connecté Hostinger + natif Windows)

1. Installer les dépendances Electron :
   ```powershell
   npm install -D electron electron-builder @types/node
   npm install electron-updater
   ```
2. Créer le dossier `electron/` (`tsconfig.electron.json`, `electron/main.ts`, `electron/preload.ts`, `electron/splash.html`) et `electron-builder.yml` selon `docs/ELECTRON-WINDOWS-GUIDE.md` (§ 3).
3. Configurer `BrowserWindow` avec :
   - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true` ;
   - Filtrage strict `will-navigate` / `setWindowOpenHandler` sur le domaine HTTPS Hostinger configuré ;
   - Fenêtre splash + fenêtre principale cachée jusqu'à confirmation de disponibilité Hostinger ;
   - Stockage de l'URL serveur et des jetons via `electron.safeStorage` (Windows DPAPI).
4. Brancher le pont `window.azElectron` dans `electron/preload.ts` (déjà reconnu par `src/lib/platform.ts`).
5. Ajouter l'impression POS silencieuse (`webContents.print({ silent: true })`), l'export PDF natif (`dialog.showSaveDialog`), et le verrouillage instance unique (`requestSingleInstanceLock`).
6. Ajouter les scripts dans `package.json` (`electron:dev`, `electron:build`, `dist:win`) et tester en local contre Hostinger.

---

## Étape 3 — Ajouter le mode hors ligne POS SQLite (Option 2, si coupures Internet en agence)

1. Installer `better-sqlite3` (`npm install better-sqlite3 && npm install -D @types/better-sqlite3`).
2. Créer `electron/sqlite-db.ts` (les 7 tables définies dans `docs/ELECTRON-WINDOWS-GUIDE.md` § 3.5) et `electron/sync-worker.ts` :
   - Authentification sur Hostinger via `POST /api/auth/token` (`platform: "electron-windows"`) et rotation via `POST /api/auth/refresh`.
   - En cas de `403 DEVICE_REVOKED` ou `TOKEN_REUSE_REVOKED` : purger SQLite local + jetons `safeStorage` et rouvrir la connexion.
   - Pull incrémental via `GET /api/sync/pull` et allocation de plages anti-collision via `POST /api/sync/ranges`.
   - File hors ligne `sync_queue` vidée par lots via `POST /api/sync/push` avec `idempotencyKey` UUID v4.

---

## Étape 4 — Générer l'installateur Windows (`.exe` / `.msi`)

1. Compiler TypeScript Electron + packager Windows :
   ```powershell
   npm run dist:win
   ```
   Sorties attendues dans `dist-desktop/` :
   - `AZsellpro+ Setup 1.0.0.exe` (NSIS)
   - `AZsellpro+ 1.0.0.msi` (MSI)
2. (Production) Signer avec certificat Authenticode (EV Code Signing / Azure Trusted Signing) et configurer `electron-updater` — sans jamais commiter de clé privée.

---

## Étape 5 — Recette obligatoire avant déploiement en agence

1. **Démarrage & connexion Hostinger** : splash fluide, connexion compte réel, consultation données Hostinger.
2. **Zéro accès MySQL direct** : vérifier l'absence de port `3306` / `DATABASE_URL` dans l'application Electron.
3. **Impression & PDF** : ticket POS 80 mm et facture A4 PDF fonctionnels sous Windows.
4. **(Si Option 2 activée) Coupure réseau POS** : vente encaissée hors ligne, push rejoué 2 fois -> 1 seule facture sur Hostinger ; 2 PC hors ligne -> numéros distincts via `NumberRange`.
5. **Révocation depuis Hostinger** : révoquer le poste dans `/administration/securite` -> blocage immédiat du poste Windows (`403 DEVICE_REVOKED`).
