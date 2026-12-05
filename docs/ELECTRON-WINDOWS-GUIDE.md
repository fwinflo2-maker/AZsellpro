# Guide d'architecture & packaging Windows Electron — AZsellpro+ (Données sur Hostinger)

Ce guide définit l'architecture complète et les spécifications exactes pour empaqueter **AZsellpro+** en application Windows installable (`.exe` NSIS / `.msi`) avec **Electron**, en gardant **100 % des données métier hébergées sur Hostinger**.

---

## 1. Principes d'architecture (Hostinger + Electron)

```
┌─────────────────────────────────────────────────────────────┐
│  Poste Windows (Electron)                                   │
│  ┌──────────────────────┐   IPC    ┌─────────────────────┐  │
│  │ Renderer (UI)        │◄────────►│ Main Process (Node) │  │
│  │ contextIsolation=true│ preload  │ - safeStorage DPAPI │  │
│  │ nodeIntegration=false│          │ - Impression POS    │  │
│  └──────────────────────┘          │ - SQLite cache (opt)│  │
└────────────────────────────────────┴──────────┬──────────┴──┘
                                                │ HTTPS uniquement
                                                │ (jamais port 3306)
                                                ▼
┌─────────────────────────────────────────────────────────────┐
│  Serveur Hostinger (Node.js Next.js + API)                  │
│  - Pages ERP + `/api/auth/token`, `/api/sync/*`, PDF        │
│  - Prisma Client ──► 127.0.0.1:3306 (MariaDB / MySQL)       │
└─────────────────────────────────────────────────────────────┘
```

### Règles strictes
1. **Données hébergées sur Hostinger** : la base MySQL/MariaDB tourne sur Hostinger et est jointe uniquement par le serveur Next.js Hostinger via `127.0.0.1:3306`.
2. **Zéro accès MySQL depuis Windows** : le poste Electron ne contient ni `DATABASE_URL`, ni `mysql2`, ni identifiant MySQL.
3. **Secrets protégés par Windows DPAPI** : utiliser `electron.safeStorage` dans le processus principal (`electron/main.ts`) — aucun jeton ni mot de passe dans `localStorage` ou en clair sur disque.
4. **Pont unique côté UI** : `src/lib/platform.ts` (`isElectron()`, `onBootStep()`, `window.azElectron`). Aucun composant React ne doit importer `electron`.

---

## 2. Deux niveaux de déploiement possibles (progressifs)

### Option 1 — Electron connecté à Hostinger (livraison rapide, 100 % des 59 modules sans réécriture)
Idéal si les agences disposent d'une connexion Internet stable :
- Le processus principal Electron charge l'URL HTTPS de votre serveur Hostinger (`https://votre-domaine.exemple`).
- Le splash local (`electron/splash.html` ou page locale) émet les étapes `app://boot-step` via `preload.ts` → `window.azElectron.onBootStep(...)` (vérification réseau + santé `/api/auth/login` ou `/api/auth/token`).
- L'application bénéficie immédiatement des capacités natives Windows :
  - **Installateur `.exe` (NSIS) / `.msi`** + raccourci Bureau & Menu Démarrer ;
  - **Impression silencieuse tickets 80 mm / A4** (`webContents.print({ silent: true })` ou ESC/POS) ;
  - **Ouverture tiroir-caisse**, **verrouillage instance unique** (`app.requestSingleInstanceLock()`), **mises à jour automatiques** (`electron-updater`).
- **Avantage majeur** : tous les **59 écrans**, **21 Server Actions** et **PDF vectoriels** fonctionnent immédiatement sur Hostinger sans réécrire le frontend en `output: "export"`.

### Option 2 — Electron + Cache SQLite hors ligne POS (résilient aux coupures Internet)
À activer lorsque les caisses/agences doivent pouvoir vendre même sans Internet :
- Le serveur Hostinger expose déjà le **Lot 1** présent sur `arena/15501bb3-azsellpro` :
  - `POST /api/auth/token` & `POST /api/auth/refresh` (JWT rotatif + détection de rejeu)
  - `GET /api/sync/pull` (catalogue, niveaux de stock, clients, fournisseurs, TVA, documents)
  - `POST /api/sync/push` (file idempotente `pos_sale`, `customer_payment`, `cash_movement`, `stock_adjustment`)
  - `POST /api/sync/ranges` (plages exclusives `NumberRange` anti-collision multi-postes)
  - `GET /api/devices` & `POST /api/devices/[id]/revoke` (écran `/administration/securite` « Postes Desktop »)
- Le processus principal Electron embarque **`better-sqlite3`** (stockage local du catalogue, clients, plages et file `sync_queue`) avec clé/jetons chiffrés via `electron.safeStorage`.
- En cas de coupure réseau, le POS enregistre la vente en SQLite local et l'envoie automatiquement vers Hostinger dès le retour de la connexion.

---

## 3. Structure cible à créer dans `electron/` (Option 1 puis Option 2)

```text
electron/
  main.ts          # Cycle de vie app, fenêtre splash + fenêtre main, safeStorage, impression, IPC
  preload.ts       # contextBridge.exposeInMainWorld("azElectron", { onBootStep, printReceipt, ... })
  sync-worker.ts   # (Option 2) Client HTTPS Hostinger + file SQLite better-sqlite3 + worker 30s
  sqlite-db.ts     # (Option 2) DDL 7 tables locales + requêtes préparées
  splash.html      # Écran de démarrage local affiché pendant la vérification Hostinger
electron-builder.yml
```

### 3.1 Dépendances à installer sous Windows
```powershell
npm install -D electron electron-builder tsx typescript @types/node
npm install electron-updater
# Pour l'Option 2 (mode hors ligne SQLite) :
npm install better-sqlite3
npm install -D @types/better-sqlite3
```

### 3.2 Configuration sécurité obligatoire dans `BrowserWindow`
```ts
webPreferences: {
  preload: path.join(__dirname, "preload.js"),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
}
```
- Bloquer toute navigation vers un domaine tiers (`will-navigate` et `setWindowOpenHandler` limités au domaine Hostinger configuré).
- Refuser tout certificat TLS auto-signé en production.

### 3.3 Contrat `preload.ts` compatible avec `src/lib/platform.ts`
`src/lib/platform.ts` attend `window.azElectron.onBootStep(callback)` :
```ts
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("azElectron", {
  onBootStep: (callback: (event: unknown) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on("app://boot-step", handler);
    return () => ipcRenderer.removeListener("app://boot-step", handler);
  },
  getBootInfo: () => ipcRenderer.invoke("az:boot-info"),
  printSilent: (options?: { deviceName?: string }) => ipcRenderer.invoke("az:print-silent", options),
  getNetworkStatus: () => ipcRenderer.invoke("az:network-status"),
  // Option 2 (hors ligne) :
  syncNow: () => ipcRenderer.invoke("az:sync-now"),
  queueOfflineOp: (op: unknown) => ipcRenderer.invoke("az:queue-op", op),
  getOfflineStats: () => ipcRenderer.invoke("az:offline-stats"),
});
```

### 3.4 Modèle `electron-builder.yml` (Installateur Windows `.exe` NSIS + `.msi`)
```yaml
appId: com.azsellpro.erp
productName: AZsellpro+
copyright: Copyright © 2026 AZsellpro+
directories:
  output: dist-desktop
  buildResources: build-resources
files:
  - electron/dist/**/*
  - package.json
win:
  target:
    - target: nsis
      arch:
        - x64
    - target: msi
      arch:
        - x64
  icon: build-resources/icon.ico
nsis:
  oneClick: false
  perMachine: true
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: true
  createStartMenuShortcut: true
  installerLanguages:
    - fr_FR
    - en_US
```

### 3.5 Schéma SQLite local (Option 2 — identique au contrat serveur Hostinger)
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
  status TEXT NOT NULL DEFAULT 'PENDING',
  server_ref TEXT,
  warnings_json TEXT,
  error TEXT,
  client_created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
```

---

## 4. Déploiement Hostinger requis (côté serveur)

Avant de lancer l'application Electron :
1. Copier `.env.example` vers `.env` sur Hostinger :
   - `DATABASE_URL="mysql://USER:STRONG_PASSWORD@127.0.0.1:3306/azsellpro_prod"`
   - `SESSION_SECRET`, `CRON_SECRET`, `JWT_SECRET`, `JWT_REFRESH_SECRET` (>= 64 caractères aléatoires)
   - `CORS_ORIGINS="app://azsellpro,https://votre-domaine.exemple"`
2. Appliquer le schéma Prisma sur MySQL Hostinger :
   ```bash
   npx prisma db push
   ```
3. Démarrer l'application Next.js Hostinger (`npm run build && npm run start`).
4. Vérifier que les routes `/api/auth/token`, `/api/auth/refresh`, `/api/sync/pull`, `/api/sync/push`, `/api/sync/ranges`, `/api/devices` répondent en HTTPS.
5. Vérifier que **l'accès MySQL distant (`%`) est désactivé** (Hostinger MySQL uniquement sur `127.0.0.1`).
