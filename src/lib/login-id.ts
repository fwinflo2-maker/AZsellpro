// Les anciens comptes peuvent encore utiliser une adresse e-mail, mais tout
// nouveau compte utilise un pseudo de connexion stocké dans `users.email`.

export const normalizeLogin = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

const SIMPLE = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{2,59}$/u;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Message d'erreur, ou null si le pseudo de connexion est acceptable. */
export function usernameError(value: string): string | null {
  const v = normalizeLogin(value);
  if (!v) return "Le pseudo de connexion est obligatoire.";
  if (v.includes("@")) return "Utilisez un pseudo sans adresse e-mail.";
  if (SIMPLE.test(v)) return null;
  return "Pseudo invalide : 3 à 60 caractères (lettres, chiffres, espaces, points, tirets, apostrophes ou _).";
}

/** Message d'erreur, ou null si l'identifiant est acceptable. */
export function loginError(value: string): string | null {
  const v = normalizeLogin(value);
  if (!v) return "L'identifiant de connexion est obligatoire.";
  if (v.includes("@") ? EMAIL.test(v) : SIMPLE.test(v)) return null;
  return v.includes("@") ? "Adresse email invalide." : "Identifiant invalide : 3 à 60 lettres, chiffres, espaces, points ou tirets.";
}
