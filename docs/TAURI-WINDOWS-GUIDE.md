# Guide d'architecture & conversion Windows Tauri 2 — AZsellpro+

Ce document rassemble l'état vérifié du dépôt et toutes les instructions nécessaires aux agents / développeurs travaillant sur **Windows** et **Hostinger** pour convertir `AZsellpro+` en application Windows installable (`.msi` / `.exe`) avec **Tauri 2**, **Rust**, **SQLite local hors ligne** et **API HTTPS Hostinger**.

> Pour l'ordre d'exécution pas à pas destiné à l'agent local Windows, voir également **`docs/AGENT-WINDOWS-RUNBOOK.md`**.

---

## 1. État réel du dépôt (vérifié sur `arena/15501bb3-azsellpro`)

| Élément | État vérifié | Référence |
|---|---|---|
| Stack Web | Next.js `16.4.6` (Turbopack, `cacheComponents: true`), React `19.3.0`, Prisma `6.19.3` (MySQL), `pdfkit` `0.21.0` | `package.json`, `next.config.ts` |
| Dépendance Tauri JS | `"@tauri-apps/api": "^2.13.0"` déjà installée | `package.json` |
| Couche d'abstraction front | `isTauri()` et `onBootStep()` isolés dans un seul fichier | `src/lib/platform.ts`, `src/lib/tauri-api.d.ts` |
| Contrat boot splash | Événement `app://boot-step` avec IDs : `kernel`, `sqlite`, `migrations`, `session`, `api`, `sync`, `plan`, `ready` | `AGENTS.md` l. 54, `src/lib/platform.ts` |
| Modèle d'environnement | `.env.example` documenté sans secret (`.env*` ignoré dans `.gitignore`) | `.env.example`, `.gitignore` |
| Dossier `src-tauri/` | **À créer sous Windows / CI** (Rust + Cargo absents du sandbox cloud Linux) | — |
| Compatibilité `output: 'export'` | **Non compatible en l'état** : **21** fichiers `"use server"`, **14** `route.ts`, **59** `page.tsx` App Router | `AGENTS.md` l. 51 |

---

## 2. Prérequis poste de build Windows (Étape 0)

Sur la machine Windows de compilation (ou runner GitHub Actions `windows-latest`) :
1. **Node.js 22 LTS** + **npm 10+** + **Git**.
2. **Rustup + Toolchain MSVC** : `rustup target add x86_64-pc-windows-msvc` + **Visual Studio Build Tools 2022** (charge de travail *Développement Desktop en C++* + Windows 10/11 SDK).
3. **WebView2 Runtime** (préinstallé sur Windows 11 ; bootstrapper embarqué via NSIS/WiX pour Windows 10).
4. **CLI Hostinger** (`hostinger`, remplace `hapi`) depuis `github.com/hostinger/api-cli` si déploiement piloté en CLI.

---

## 3. Architecture cible (Web Hostinger + Desktop Tauri 2)

```
┌───────────────────────────────────────────────────────────┐
│  Poste Windows (Tauri 2)                                  │
│  ┌─────────────────────┐   invoke()   ┌────────────────┐  │
│  │ Frontend Next.js    │◄────────────►│ Noyau Rust     │  │
│  │ (export statique)   │              │ - SQLite local │  │
│  │                     │              │ - Keyring Win  │  │
│  └─────────────────────┘              │ - Print / POS  │  │
│                                       │ - Sync Worker  │  │
└───────────────────────────────────────┴────────┬──────────┘
                                                 │ HTTPS uniquement
                                                 │ (JWT + CORS strict)
                                                 ▼
┌───────────────────────────────────────────────────────────┐
│  Serveur Hostinger (Node.js API Next.js)                  │
│  - Route Handlers `/api/**`                               │
│  - `/api/sync/pull`, `/api/sync/push`, `/api/sync/ranges` │
│  - Prisma Client ──► 127.0.0.1:3306 (MariaDB / MySQL)     │
└───────────────────────────────────────────────────────────┘
```

**Règle absolue** : le poste client Tauri ne se connecte **jamais** directement à MySQL (`srv1862.hstgr.io:3306` ou autre). Seule l'API Next.js déployée sur Hostinger parle à MySQL via `127.0.0.1:3306`.

---

## 4. Plan d'implémentation par étapes dans le dépôt

### Lot 1 — API Centrale & Modèles Prisma de synchronisation (**IMPLÉMENTÉ dans le dépôt**)

Les éléments suivants sont désormais présents et vérifiés sur `arena/15501bb3-azsellpro` :
- **Modèles Prisma** ajoutés dans `prisma/schema.prisma` : `Device`, `SyncOperation`, `NumberRange` (nettoyés lors d'une suppression d'entreprise dans `superadmin/actions.ts` et inclus dans `backups.ts` sans fuite de `refreshTokenHash`).
- **Authentification JWT & CORS strict** :
  - `src/lib/jwt.ts` (HS256 sans dépendance externe : `accessToken` 15 min + `refreshToken` 30 jours avec rotation et détection de rejeu révoquant automatiquement l'appareil) ;
  - `src/lib/cors.ts` (origines contrôlées via `CORS_ORIGINS`, aucun wildcard `*`) ;
  - `src/lib/api-auth.ts` (`getApiContext(req)` unifié Bearer JWT + cookie web, rejet `DEVICE_REVOKED` HTTP `403`).
- **Endpoints exposés** :
  - `POST /api/auth/token`, `POST /api/auth/refresh`
  - `GET|POST /api/devices`, `POST /api/devices/[id]/revoke`
  - `GET /api/sync/pull`, `POST /api/sync/push`, `POST /api/sync/ranges`
- **Interface Admin** : `/administration/securite` affiche la liste des postes Desktop/Tauri enregistrés et permet leur révocation/réactivation immédiate (`revokeDeviceAction` / `reactivateDeviceAction`).
- **Avant déploiement Hostinger** : appliquer le schéma sur MariaDB/MySQL via `npx prisma db push` (ou migration Prisma) avec `DATABASE_URL` pointant sur `127.0.0.1:3306`.

### Lot 2 — Découplage pour `output: 'export'` (Frontend complet)

Aujourd'hui, les 59 pages `src/app/(app)/**/page.tsx` et les 21 fichiers `actions.ts` utilisent Prisma côté serveur. Pour embarquer **tout l'ERP** en export statique Tauri sans perdre la version web Hostinger :
1. **Conserver `src/lib/*.ts`** côté serveur et exposer chaque action métier via des Route Handlers JSON sous `src/app/api/erp/...` (protégés par session cookie web **OU** Bearer JWT desktop via un helper unifié `getApiContext(req)`).
2. **Introduire un client HTTP unifié** (`src/lib/api-client.ts`) qui :
   - en mode Web : appelle `/api/...` avec cookies ;
   - en mode Tauri (`isTauri()`) : lit l'URL serveur + token depuis le coffre Rust (`invoke("get_auth_token")`), appelle `https://<host>/api/...`, et bascule vers SQLite local (`invoke("sqlite_...")`) pour le périmètre hors ligne (POS, caisse, consultation stock/clients/articles).
3. **Build dual dans `next.config.ts`** :
   ```ts
   const isDesktopExport = process.env.BUILD_TARGET === "tauri";
   // Si isDesktopExport === true : output: "export", images: { unoptimized: true }
   // (Les routes src/app/api/** restent actives uniquement sur le build serveur Hostinger.)
   ```
   > **Astuce pratique pour build dual Next.js** : lors du build `BUILD_TARGET=tauri npm run build`, déplacer temporairement `src/app/api` et les pages SSR dynamiques ou utiliser un script `scripts/build-tauri-ui.mjs` qui génère le bundle statique `out/` puis restaure l'arbre, afin de garder un seul dépôt propre pour le serveur Hostinger ET l'app Tauri.

### Lot 3 — Squelette Rust `src-tauri/` (Tauri 2)

Initialiser dans le dépôt sous Windows :
```powershell
npx @tauri-apps/cli@2 init
```
Paramètres attendus (`AGENTS.md` l. 50-55) :
- **Fenêtre splash** dans `src-tauri/tauri.conf.json` : `decorations: false`, `width: 960`, `height: 540`, `center: true`, `transparent: true`, `resizable: false`, `alwaysOnTop: true`, URL `/dev/splash` (ou route statique dédiée) ; fenêtre principale `visible: false` jusqu'à réception de `ready`.
- **Séquence Rust `app://boot-step`** : émettre `{ id, label, status }` sur `kernel` → `sqlite` → `migrations` → `session` → `api` → `sync` → `plan` → `ready`. Si `api` ou `sync` échoue (coupure réseau), émettre `status: "warning"` pour démarrer en mode hors ligne sans bloquer.
- **Crates recommandés (`src-tauri/Cargo.toml`)** :
  - `tauri = "2"`
  - `rusqlite` avec feature `bundled-sqlcipher` (SQLite chiffré AES-256, clé dérivée et stockée dans le coffre Windows via `keyring`)
  - `keyring = "3"` (Windows Credential Manager — jamais `localStorage` pour les jetons)
  - `reqwest` (client HTTPS vers Hostinger)
  - `tauri-plugin-updater` + `tauri-plugin-process` + `tauri-plugin-dialog` + `tauri-plugin-fs`
- **Commandes Rust minimales à exposer** :
  - `set_server_url` / `test_server_connection`
  - `save_tokens` / `get_tokens` / `clear_tokens` (dans `keyring`)
  - `sqlite_sync_pull` / `sqlite_queue_op` / `sqlite_pending_count` / `sqlite_list_conflicts` / `sqlite_wipe_on_revoke`
  - `print_pos_receipt` / `open_cash_drawer` (ESC/POS port série ou imprimante Windows)
  - `save_exported_file` (PDF/CSV natifs)
  - `network_status`

### Lot 4 — Packaging Windows & CI GitHub Actions

Pour générer automatiquement l'installateur `.msi` / `.exe` depuis GitHub sur `windows-latest`, ajouter `.github/workflows/desktop-windows.yml` une fois `src-tauri/` créé :

```yaml
name: Build Windows Installer (Tauri 2)
on:
  workflow_dispatch:
  push:
    tags: ["v*"]
jobs:
  build-windows:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "22"
          cache: npm
      - uses: dtolnay/rust-toolchain@stable
        with:
          targets: x86_64-pc-windows-msvc
      - run: npm ci
      - run: npx prisma generate
      - run: npm run tauri -- build --bundles nsis,msi
      - uses: actions/upload-artifact@v4
        with:
          name: azsellpro-windows-installer
          path: src-tauri/target/release/bundle/**/*.{exe,msi}
```

### Signature de code Windows (requis pour éviter SmartScreen)
- Certificat **EV Code Signing** (ou **Trusted Signing** Microsoft Azure) configuré via variables secrètes CI (`TAURI_SIGNING_PRIVATE_KEY`, certificat Authenticode `.pfx` ou token HSM) — ne jamais stocker les clés privées dans Git.
- Activer l'installateur NSIS avec `installMode: "perMachine"` et téléchargement/vérification WebView2 (`webviewInstallMode: { type: "embedBootstrapper" }`).

---

## 5. Checklist de recette avant mise en production Windows

1. **Aucune connexion MySQL directe** depuis le poste (vérifier absence de `mysql2` / `DATABASE_URL` dans `out/` et `src-tauri/`).
2. **Coupure réseau pendant une vente POS** : encaissement stocké dans SQLite, resynchronisé **une seule fois** au retour réseau même si rejoué deux fois (`idempotencyKey`).
3. **Deux postes hors ligne** : aucune collision de numéros grâce aux plages `NumberRange`.
4. **Révocation d'appareil** : le poste révoqué reçoit `401/403` et efface son cache SQLite local.
5. **Migration SYSCOHADA révisé** : vérifier sur Hostinger que `443` (TVA collectée), `445` (TVA déductible), `444` (TVA nette), `511` (effets), `121/129`, `131/139` sont bien présents dans la table `accounts` de chaque société.
6. **Sécurité secrets** : renouveler le mot de passe MariaDB et supprimer l'accès distant `%` avant mise en production.

---

## 6. Spécifications exactes pour l'agent de codage Windows (Tauri 2)

### 6.1 Contrat des endpoints API déjà implémentés (Lot 1)

| Endpoint | Méthode | Entrée JSON / Query | Réponse & codes importants |
|---|---|---|---|
| `/api/auth/token` | `POST` | `{ email, password, code?, deviceName, platform, fingerprint, agencyId? }` | `200`: `{ ok, accessToken, refreshToken, expiresIn, device, user, company, agencies }` · `202`: `{ twoFactorRequired: true }` · `429`: rate limit |
| `/api/auth/refresh` | `POST` | `{ refreshToken }` | `200`: `{ ok, accessToken, refreshToken, expiresIn, deviceId }` · `403 DEVICE_REVOKED` / `TOKEN_REUSE_REVOKED` ⇒ **purger SQLite local** |
| `/api/devices` | `GET` / `POST` | `GET` admin · `POST`: `{ name, platform, fingerprint, agencyId? }` | Liste des postes ou enregistrement du poste |
| `/api/devices/[id]/revoke` | `POST` | `{ reactivate?: boolean }` | Révoque ou réactive un poste (admin `administration:edit`) |
| `/api/sync/pull` | `GET` | `?since=<ISO-8601>&limit=200` (`Authorization: Bearer <accessToken>`) | `{ ok, serverTime, hasMore, agencies, items, stockLevels, customers, suppliers, taxRates, recentDocuments }` |
| `/api/sync/push` | `POST` | `{ operations: [{ idempotencyKey, entity, opType, agencyId?, clientCreatedAt?, payload }] }` | `{ ok, results: [{ idempotencyKey, status: "APPLIED"\|"REJECTED"\|"CONFLICT", deduplicated?, serverId?, serverRef?, warnings?, error? }] }` |
| `/api/sync/ranges` | `POST` | `{ docType, agencyId?, fiscalYear?, blockSize? }` | `{ ok, range: { id, prefix, startNum, endNum, nextNum, sampleFirst, sampleLast } }` |

### 6.2 Modèle `src-tauri/tauri.conf.json` (Tauri 2)

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "AZsellpro+",
  "version": "1.0.0",
  "identifier": "com.azsellpro.erp",
  "build": {
    "beforeDevCommand": "npm run dev",
    "beforeBuildCommand": "node scripts/build-tauri-ui.mjs",
    "devUrl": "http://localhost:3000",
    "frontendDist": "../out"
  },
  "app": {
    "security": {
      "csp": "default-src 'self'; connect-src 'self' https://*; img-src 'self' data: blob: https://*; style-src 'self' 'unsafe-inline'; script-src 'self'"
    },
    "windows": [
      {
        "label": "main",
        "title": "AZsellpro+ — ERP Multi-Agences",
        "width": 1366,
        "height": 840,
        "minWidth": 1024,
        "minHeight": 700,
        "center": true,
        "visible": false
      },
      {
        "label": "splash",
        "url": "/dev/splash",
        "width": 960,
        "height": 540,
        "center": true,
        "decorations": false,
        "transparent": true,
        "resizable": false,
        "alwaysOnTop": true
      }
    ]
  },
  "bundle": {
    "active": true,
    "targets": ["nsis", "msi"],
    "icon": [
      "icons/32x32.png",
      "icons/128x128.png",
      "icons/icon.ico"
    ],
    "windows": {
      "webviewInstallMode": { "type": "embedBootstrapper" },
      "nsis": {
        "installMode": "perMachine",
        "languages": ["French", "English"]
      }
    }
  }
}
```

### 6.3 Dépendances Rust recommandées (`src-tauri/Cargo.toml`)

```toml
[dependencies]
tauri = { version = "2", features = [] }
tauri-plugin-dialog = "2"
tauri-plugin-fs = "2"
tauri-plugin-process = "2"
tauri-plugin-updater = "2"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tokio = { version = "1", features = ["rt-multi-thread", "macros", "time"] }
reqwest = { version = "0.12", features = ["json", "rustls-tls"] }
rusqlite = { version = "0.32", features = ["bundled-sqlcipher"] }
keyring = "3"
uuid = { version = "1", features = ["v4"] }
sha2 = "0.10"
hex = "0.4"
```

### 6.4 Schéma SQLite local minimal (cache hors ligne & file de synchro)

```sql
CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_items (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL,
  barcode TEXT,
  name TEXT NOT NULL,
  sale_price REAL NOT NULL,
  purchase_price REAL NOT NULL,
  min_stock REAL NOT NULL DEFAULT 0,
  category_name TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_stock_levels (
  agency_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (agency_id, item_id)
);

CREATE TABLE IF NOT EXISTS local_customers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  credit_limit REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS local_tax_rates (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  rate REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS local_number_ranges (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL,
  doc_type TEXT NOT NULL,
  fiscal_year INTEGER NOT NULL,
  prefix TEXT NOT NULL,
  start_num INTEGER NOT NULL,
  end_num INTEGER NOT NULL,
  next_num INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_queue (
  idempotency_key TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  op_type TEXT NOT NULL DEFAULT 'CREATE',
  agency_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | APPLIED | CONFLICT | REJECTED
  server_ref TEXT,
  warnings_json TEXT,
  error TEXT,
  client_created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
```

### 6.5 Contrat événementiel splash Rust (`app://boot-step`)

Émettre vers la fenêtre `splash` via `app.emit("app://boot-step", payload)` dans cet ordre exact (voir `src/lib/platform.ts`) :
1. `kernel` (`status: "running"` → `"ok"`, `detail: "kernel-ok"`)
2. `sqlite` (ouverture + `PRAGMA key` depuis `keyring`, `detail: "sqlite-ok:<ms>"`)
3. `migrations` (création tables SQLite ci-dessus, `detail: "migrations-ok:7"`)
4. `session` (lecture `refreshToken` dans `keyring`, `detail: "session-ok:..."`)
5. `api` (`POST /api/auth/refresh` vers le serveur Hostinger ; si réseau absent → `status: "warning"`, `detail: "api-unreachable"` ; si `403 DEVICE_REVOKED` → `wipe_local_sqlite()` + redirection écran connexion)
6. `sync` (`POST /api/sync/push` + `GET /api/sync/pull` ; si hors ligne → `status: "warning"`, `detail: "offline-queue"`)
7. `plan` (chargement cache plan/référentiels locaux)
8. `ready` (`status: "ok"`, puis fermer `splash` et afficher `main`)

