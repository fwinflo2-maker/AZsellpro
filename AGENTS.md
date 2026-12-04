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
- `src/lib/nav.ts` — définition des modules et de la navigation
- `src/lib/module-content.ts` — fonctionnalités affichées par module
- `src/lib/demo-data.ts` — données de démo (en attendant la connexion MySQL)
- `src/lib/format.ts` — formatage FCFA, dates, pourcentages
- `prisma/schema.prisma` — modèle complet des 15 modules

## Conventions

- UI en français, montants en FCFA (XOF), formatage via `src/lib/format.ts`
- Design system dans `src/app/globals.css` (classes sémantiques : `.card`, `.kpi`, `.tbl`, `.pill`…)
- Ne pas utiliser `new Date()` dans des composants prerendered sans `connection()`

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
