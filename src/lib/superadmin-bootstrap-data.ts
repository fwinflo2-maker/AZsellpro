// Données d'initialisation ponctuelle du Superadmin. Reste à `null` dans le
// dépôt : on ne la renseigne (hash bcrypt uniquement, jamais de mot de passe
// en clair) que dans l'archive d'un déploiement précis.
import type { SuperAdminBootstrap } from "@/lib/superadmin-bootstrap";

export const SUPERADMIN_BOOTSTRAP: SuperAdminBootstrap | null = null;
