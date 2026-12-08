// Identifiant de connexion : une adresse e-mail OU un simple nom
// (« Jean Mbemba », « jean.mbemba », « caisse1 »). Stocké en minuscules dans
// `users.email`.

export const normalizeLogin = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

const SIMPLE = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{2,59}$/u;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Message d'erreur, ou null si l'identifiant est acceptable. */
export function loginError(value: string): string | null {
  const v = normalizeLogin(value);
  if (!v) return "L'identifiant de connexion est obligatoire.";
  if (v.includes("@") ? EMAIL.test(v) : SIMPLE.test(v)) return null;
  return v.includes("@") ? "Adresse email invalide." : "Identifiant invalide : 3 à 60 lettres, chiffres, espaces, points ou tirets.";
}
