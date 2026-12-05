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
AZP_SUPERADMIN_NAME="Superadmin" AZP_SUPERADMIN_EMAIL="admin@exemple.cg" AZP_SUPERADMIN_PASSWORD="..." npm run db:seed  # initialiser le superadmin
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
| `npm run db:seed` | Crée le premier compte Superadmin depuis des variables d’environnement (aucun compte métier de démonstration) |
| `npm run db:remove-demo-accounts` | Affiche les anciens comptes de démonstration ciblés ; suppression seulement avec sauvegarde, `--execute` et `CONFIRM_DEMO_ACCOUNT_REMOVAL=seed-company` |

Les inscriptions d’entreprise sont créées en état **PENDING** et restent bloquées jusqu’à leur approbation par le Superadmin. Après une sauvegarde, appliquer le nouveau champ d’état avec `npm run db:push`. Les rôles métier initiaux sont « Utilisateur d’agence », « Directeur d’agence » et « Coordinateur d’entreprise » ; le compte créé lors de l’inscription est le coordinateur initial. Le Superadmin est séparé des comptes entreprise.
