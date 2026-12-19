// Profil caissière : liste blanche des pages accessibles (même par saisie directe
// d'une adresse). Ne concerne QUE ce profil (voir `isCashier`, classic-home.ts).

const ALLOWED = [
  "/espace", "/recherche", "/pos", "/caisse", "/caisses", "/clients",
  "/ventes/factures", "/ventes/avoirs", "/ventes/reglements",
  "/documents", "/releves", "/mon-compte", "/securite", "/notifications",
  "/messagerie", "/documentation",
];

/** Pages de /caisses qu'elle ne doit pas ouvrir (réservées à la comptabilité). */
const DENIED = ["/caisses/interrogation"];

export function cashierMayOpen(pathname: string): boolean {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (DENIED.some((d) => p === d || p.startsWith(d + "/"))) return false;
  if (p === "/ventes") return true; // liste des documents (liens ?facture=)
  return ALLOWED.some((a) => p === a || p.startsWith(a + "/"));
}
