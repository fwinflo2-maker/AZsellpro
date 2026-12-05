/** Termine la session avant de quitter l'espace protégé et son cache de navigation. */
export async function logoutAndRedirect(endpoint: "/api/auth/logout" | "/api/auth/superadmin/logout") {
  const response = await fetch(endpoint, { method: "POST", signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("La déconnexion a échoué.");
  // Une navigation complète évite de rafraîchir la route protégée après
  // suppression du cookie et ne réutilise pas le cache du routeur client.
  window.location.replace("/connexion?deconnexion=1");
}
