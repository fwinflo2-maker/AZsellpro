// Mode God en diagnostic : sans la modification activée à la connexion, la
// session ne peut rien écrire. Le verrou est posé sur Prisma (lib/prisma.ts),
// il couvre donc les actions serveur, les routes API et l'affichage des pages.

import { COOKIE_SESSION, verifySessionPayload } from "@/lib/auth";

export const READ_ONLY_DIGEST = "AZP_LECTURE_SEULE";
export const READ_ONLY_MESSAGE =
  "Mode diagnostic (lecture seule) : aucune donnée ne peut être modifiée. Quittez, puis rouvrez le mode God en activant la modification.";

/** Le `digest` est conservé par Next jusqu'à l'écran d'erreur, même en production. */
export function readOnlyError(): Error {
  return Object.assign(new Error(READ_ONLY_MESSAGE), { digest: READ_ONLY_DIGEST });
}

/** Espaces à session propre : le superadministrateur, la connexion et le portail client. */
const OWN_SESSION_PATHS = ["/superadmin", "/api/auth", "/portail", "/api/portail"];

/** La requête en cours vient-elle d'une session mode God sans modification ? */
export async function isGodReadOnly(): Promise<boolean> {
  try {
    const { cookies, headers } = await import("next/headers");
    const session = verifySessionPayload((await cookies()).get(COOKIE_SESSION)?.value);
    if (!session?.god || session.write === true) return false;
    const path = (await headers()).get("x-pathname") ?? "";
    return !OWN_SESSION_PATHS.some((p) => path.startsWith(p));
  } catch {
    return false; // hors requête : démarrage du serveur, scripts
  }
}

const WRITES = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany", "$executeRaw", "$executeRawUnsafe"]);
/** Toujours écrits : la session elle-même et la trace au journal d'audit. */
const ALWAYS_ALLOWED = new Set(["UserSession", "SuperAdminSession", "AuditLog"]);

/** Cette opération Prisma doit-elle être refusée en lecture seule ? */
export function isBlockedWrite(model: string | undefined, operation: string, args: unknown): boolean {
  if (!WRITES.has(operation) || (model && ALWAYS_ALLOWED.has(model))) return false;
  // Création des tables au premier usage : aucune donnée n'est touchée.
  if (operation === "$executeRawUnsafe" && Array.isArray(args) && /^\s*CREATE TABLE IF NOT EXISTS/i.test(String(args[0]))) return false;
  return true;
}
