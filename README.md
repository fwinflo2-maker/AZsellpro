# AZsellpro+ — ERP de gestion intégré multi-agences

ERP web de gestion commerciale, financière et comptable conforme au **SYSCOHADA révisé**, pour entreprises multi-agences (agences, dépôts, points de vente).

## Stack

- **Next.js 16** (App Router, Turbopack) + React 19 + TypeScript
- **Tailwind CSS v4** + design system maison (`src/app/globals.css`)
- **Prisma 6** + **MySQL**
- lucide-react (icônes)

## Démarrage

```bash
npm install
cp .env.example .env   # renseigner DATABASE_URL (MySQL)
npm run db:push        # créer les tables
npm run db:seed        # données de démonstration
npm run dev            # http://localhost:3000
```

## Modules (cahier des charges v1.1)

Tableau de bord · Ventes & facturation · Point de vente · Achats · Stocks · Caisses & précaisse · Banque & trésorerie · Clients & fournisseurs · Comptabilité SYSCOHADA · Immobilisations · Fiscalité · Rapports · Administration

Le modèle Prisma complet des 15 modules est dans `prisma/schema.prisma`. Les écrans sont livrés progressivement par lots (Lot 1 : exploitation commerciale).

## Scripts

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur de développement |
| `npm run build` | Build de production |
| `npm run lint` | ESLint |
| `npm run db:push` | Synchronise le schéma Prisma vers MySQL |
| `npm run db:seed` | Charge les données de démonstration |
