"use client";

import { LoginForm } from "@/components/login-form";

/**
 * Accès à la plateforme : connexion uniquement. La création d'entreprise est
 * réservée au superadmin (plus d'onglet « Créer une entreprise »).
 */
export function LoginTabs() {
  return <LoginForm />;
}
