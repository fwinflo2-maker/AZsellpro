# Runbook d'exécution — Agent de codage local Windows (Tauri 2)

Ce document est le guide opérationnel étape par étape destiné à l'agent de codage travaillant sur un poste **Windows** (ou CI `windows-latest`) pour finaliser le client Desktop **AZsellpro+** et générer les installateurs `.exe` (NSIS) / `.msi`.

Il complète `docs/TAURI-WINDOWS-GUIDE.md` (spécifications techniques exactes : `tauri.conf.json`, `Cargo.toml`, DDL SQLite, contrat `app://boot-step`, contrats API `/api/auth/*` et `/api/sync/*`).

---

## Règles impératives

1. **Branche Git unique** : travailler sur `arena/15501bb3-azsellpro` (ne pas créer de branche parallèle sans consigne explicite).
2. **Isolation réseau stricte** : l'application Windows **ne se connecte jamais** à MySQL (`3306`). Toute communication passe en **HTTPS** vers le serveur Next.js Hostinger (`127.0.0.1:3306` côté serveur uniquement).
3. **Zéro secret dans Git** : ne jamais commiter `.env`, mots de passe, jetons, clés privées ou certificats `.pfx`. Utiliser `.env.example`.
4. **Isolation Tauri côté frontend** : tout import `@tauri-apps/api` doit rester encapsulé dans `src/lib/platform.ts` (ou import dynamique dédié) et respecter le contrat `app://boot-step`.
5. **Preuve obligatoire** : chaque étape doit être validée par commande réelle (build, tests, vérifications).

---

## Étape 0 — Préparer le poste Windows & récupérer le dépôt

1. Vérifier les prérequis :
   - **Node.js 22 LTS** + **npm 10+**
   - **Git**
   - **Rustup + MSVC** (`rustup target add x86_64-pc-windows-msvc`)
   - **Visual Studio Build Tools 2022** (*Développement Desktop en C++* + Windows 10/11 SDK)
   - **WebView2 Runtime**
2. Synchroniser le dépôt :
   ```powershell
   git fetch origin
   git checkout arena/15501bb3-azsellpro
   git pull origin arena/15501bb3-azsellpro
   npm ci
   npx prisma generate
   ```
3. Lire avant toute modification :
   - `AGENTS.md`
   - `docs/AUDIT-2026-12-04.md`
   - `docs/TAURI-WINDOWS-GUIDE.md`
   - `.env.example`

---

## Étape 1 — Déployer & vérifier l'API centrale Hostinger (Lot 1 déjà dans le dépôt)

1. Copier `.env.example` vers `.env` sur l'environnement serveur Hostinger et générer des secrets aléatoires `>= 64` caractères hexadécimaux :
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Variables critiques :
   - `DATABASE_URL="mysql://USER:PASSWORD@127.0.0.1:3306/azsellpro_prod"`
   - `SESSION_SECRET`, `CRON_SECRET`, `JWT_SECRET`, `JWT_REFRESH_SECRET`
   - `CORS_ORIGINS="tauri://localhost,http://tauri.localhost,https://votre-domaine.exemple"`
2. Appliquer le schéma Prisma (crée `devices`, `sync_operations`, `number_ranges`) :
   ```powershell
   npx prisma db push
   ```
3. Builder et vérifier le serveur API :
   ```powershell
   npm run build
   npm run start
   ```
4. Contrôler le bon fonctionnement des endpoints Lot 1 déjà présents :
   - `POST /api/auth/token`
   - `POST /api/auth/refresh`
   - `GET /api/sync/pull?since=...&limit=200`
   - `POST /api/sync/push`
   - `POST /api/sync/ranges`
   - `GET /api/devices` & `POST /api/devices/[id]/revoke` (interface `/administration/securite`).

---

## Étape 2 — Découpler le frontend pour l'export statique Tauri (`output: "export"`)

Le dépôt contient actuellement **21** fichiers `"use server"`, **14** `route.ts` et **59** `page.tsx` App Router liés à Prisma.

1. Exposer sous `src/app/api/erp/**` les opérations et lectures métier nécessaires à l'interface client, en utilisant `getApiContext(req)` (`src/lib/api-auth.ts`) pour supporter indifféremment cookies web et `Authorization: Bearer <jwt>`.
2. Créer `src/lib/api-client.ts` :
   - Mode Web : appels HTTP relatifs `/api/...` avec cookies.
   - Mode Desktop (`isTauri()`) : lecture URL serveur + `accessToken` via Rust (`invoke("get_tokens")`), appels HTTPS vers le serveur Hostinger, rafraîchissement automatique sur `401` via `POST /api/auth/refresh`, et repli sur SQLite local (`invoke("sqlite_...")`) hors ligne (POS, encaissements, catalogue/stock/clients).
3. Configurer le build dual dans `next.config.ts` (`output: "export"` activé uniquement lorsque `process.env.BUILD_TARGET === "tauri"`) et ajouter `scripts/build-tauri-ui.mjs` afin de générer `out/` sans embarquer `src/app/api/**`, `mysql2` ni `DATABASE_URL`.

---

## Étape 3 — Initialiser et implémenter `src-tauri/` (Tauri 2 + Rust)

1. Initialiser Tauri 2 :
   ```powershell
   npx @tauri-apps/cli@2 init
   ```
2. Appliquer les configurations exactes de `docs/TAURI-WINDOWS-GUIDE.md` (§ 6.2 & § 6.3) dans `src-tauri/tauri.conf.json` et `src-tauri/Cargo.toml`.
3. Implémenter dans `src-tauri/src/` :
   - **Coffre Windows (`keyring`)** : stocker `server_url`, `access_token`, `refresh_token`, `device_id`, `sqlite_key` dans Windows Credential Manager.
   - **SQLite chiffré (`rusqlite` + `bundled-sqlcipher`)** : créer les 7 tables du DDL défini dans `docs/TAURI-WINDOWS-GUIDE.md` (§ 6.4).
   - **Splash & Boot (`app://boot-step`)** : émettre `kernel` → `sqlite` → `migrations` → `session` → `api` → `sync` → `plan` → `ready` selon `docs/TAURI-WINDOWS-GUIDE.md` (§ 6.5) et `src/lib/platform.ts`.
     - Coupure réseau : `status: "warning"` sur `api` (`api-unreachable`) et `sync` (`offline-queue`) → démarrage hors ligne non bloquant.
     - Révocation serveur (`403 DEVICE_REVOKED` / `TOKEN_REUSE_REVOKED`) : effacement immédiat de SQLite local + `keyring`, retour à l'écran de connexion.
   - **Commandes Tauri** : `set_server_url`, `test_server_connection`, `save_tokens`, `get_tokens`, `clear_tokens`, `sqlite_sync_pull`, `sqlite_queue_op`, `sqlite_pending_count`, `sqlite_list_conflicts`, `sqlite_wipe_on_revoke`, `print_pos_receipt`, `open_cash_drawer`, `save_exported_file`, `network_status`.
   - **Worker de synchro** : vidage de `sync_queue` via `POST /api/sync/push`, pull incrémental via `GET /api/sync/pull`, renouvellement de plage via `POST /api/sync/ranges` dès qu'il reste `< 20` numéros.

---

## Étape 4 — Compiler & signer l'installateur Windows

1. Générer les installateurs NSIS (`.exe`) et WiX (`.msi`) :
   ```powershell
   npm run tauri -- build --bundles nsis,msi
   ```
   Sorties attendues :
   - `src-tauri/target/release/bundle/nsis/*.exe`
   - `src-tauri/target/release/bundle/msi/*.msi`
2. (Production) Configurer la signature Authenticode (EV Code Signing / Azure Trusted Signing) et la clé publique `tauri-plugin-updater` via secrets CI uniquement.
3. Optionnel : ajouter `.github/workflows/desktop-windows.yml` (`windows-latest`).

---

## Étape 5 — Recette de validation obligatoire

1. **Boot online & offline** : splash complet fluide, puis démarrage sans réseau sans blocage.
2. **Zéro fuite MySQL** : aucune chaîne `mysql://`, `3306` ou `DATABASE_URL` dans `out/` ni dans `src-tauri/`.
3. **Vente POS hors ligne + Idempotence** : vente effectuée hors ligne, push rejoué 2 fois → 1 seule facture et 1 seul encaissement en base serveur.
4. **Anti-collision multi-postes** : 2 postes Windows hors ligne génèrent des numéros strictement distincts via `NumberRange`.
5. **Révocation à distance** : bouton **Révoquer** dans `/administration/securite` → blocage `403 DEVICE_REVOKED` + purge SQLite locale côté poste.
6. **Sécurité Hostinger** : aucun accès MySQL distant `%`, secrets de production renouvelés.
